import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h = await loadRayTransport('direct');
const params = { maxSpheres:32, worldGeometry:true, orbitalGeometry:false,
  primaryWater:false, cloudTransport:false, globalRelief:true,
  lineLighting:true, proPrimarySkyMiss:true };
const build = overrides => h.manifest.buildDirectTransportWGSL(h.ray, {...params, ...overrides});
const base = build();
const skyFactory = h.window.EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport;
const solarFactory = h.window.EngineDirectSolarQueryBuilder.createSolarQueryDirectTransport;
const sky = skyFactory(base), solar = solarFactory(base);
const before = JSON.stringify({base, sky, solar});
const compose = h.window.EngineDirectQueryComposer.composeSkySolarTransport;
const graph = compose(base);
const range = (source, name) => h.builder.functionRange(source, name).text;
const fn = (file, name = 'directMain') => range(graph.files[file], name);
const prepare = 'direct-solar-air-prepare.wgsl';
const resolve = 'direct-solar-lighting.wgsl';
const names = ['direct-prepare', 'direct-sky-view-body', 'direct-sky-sun-prepare',
  'direct-sky-sun-body', 'direct-sky-resolve', 'direct-lighting',
  'direct-solar-visibility', 'direct-solar-air-prepare', 'direct-solar-air-body',
  'direct-solar-lighting', 'direct-compose'];
const plain = value => JSON.parse(JSON.stringify(value));

test('composition leaves base and existing factories unchanged and reuses the complete 464B ABI', () => {
  assert.equal(JSON.stringify({base, sky, solar}), before);
  assert.deepEqual(plain(build()), plain(base));
  assert.deepEqual(plain(skyFactory(base)), plain(sky));
  assert.deepEqual(plain(solarFactory(base)), plain(solar));
  assert.equal(base.manifest.bytesPerPixel, 16);
  assert.equal(solar.manifest.bytesPerPixel, 48);
  assert.equal(graph.manifest.bytesPerPixel, 464);
  assert.deepEqual(plain(graph.manifest.layouts), plain(sky.manifest.layouts));
  assert.deepEqual(plain(graph.manifest.tileABI), plain(base.manifest.tileABI));
  assert.deepEqual(plain(graph.manifest.memoryExamples), plain(sky.manifest.memoryExamples));
  assert.deepEqual(plain(graph.manifest.solarAirQueries), {
    version:2, reusedSkySlot:0, originOffset:48, rootOffset:60, stateOffset:76,
  });
  for (const [file, source] of Object.entries(graph.files)) {
    for (const type of ['DirectSkyQuery', 'DirectCompactPixel']) {
      const declaration = new RegExp(`struct ${type}\\s*\\{[^}]*\\}`);
      assert.equal(source.match(declaration)?.[0], sky.files['direct-prepare.wgsl'].match(declaration)?.[0], file);
    }
    assert.doesNotMatch(source, /\bsolar(?:Origin|State|Root)\b/, file);
    assert.match(source, /skyQueries:\s*array<DirectSkyQuery,\s*13>/, file);
  }
});

test('eleven files, catalog, execution IDs and stage order agree exactly', () => {
  const catalog = names.map(name => ({
    id:name.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), file:name + '.wgsl',
    readonly:name === 'direct-compose', workgroupsZ:name === 'direct-sky-sun-body' ? 13 : 1,
  }));
  assert.deepEqual(plain(graph.manifest.stageCatalog), catalog);
  assert.deepEqual(Object.keys(graph.files), catalog.map(stage => stage.file));
  assert.deepEqual(plain(graph.manifest.stages), catalog.map(stage => stage.file));
  assert.deepEqual(plain(graph.manifest.executionStageIds), catalog.map(stage => stage.id));
  assert.deepEqual(plain(graph.manifest.stageOrder), catalog.map(stage =>
    stage.id.slice(6).replace(/^./, c => c.toLowerCase())));
});

test('all three body stages are identical canonical modules, not copied optical integration', () => {
  const body = graph.files['direct-sky-view-body.wgsl'];
  assert.equal(body, graph.files['direct-sky-sun-body.wgsl']);
  assert.equal(body, graph.files['direct-solar-air-body.wgsl']);
  assert.equal(body, sky.files['direct-sky-sun-body.wgsl']);
  assert.equal(range(body, 'intersectGravityBody'), range(base.files[resolve], 'intersectGravityBody'));
  assert.equal([...body.matchAll(/\bfn intersectGravityBody\s*\(/g)].length, 1);
  assert.doesNotMatch(body, /\bfn (?:opticalDepthToSun|shadeSolarInternal)\s*\(/);
  const main = range(body, 'directMain');
  assert.match(main, /let lane = gid.z/);
  assert.match(main, /phase == 1u/);
  assert.match(main, /skyQueries\[lane\].state != 1u/);
  assert.match(main, /skyQueries\[lane\].state = ready/);
});

test('surface preparation excludes sky and ring before any reused-field writes', () => {
  const main = fn(prepare);
  const gate = main.indexOf('if (hit.t < 0.0 || hit.isRing > 0.5) { return; }');
  assert.ok(gate >= 0);
  assert.doesNotMatch(main.slice(0, gate), /directStageRecords\[recordIndex\]\.\w+(?:\[\d+\])?(?:\.\w+)?\s*=/);
  for (const assignment of ['skyActive = 0u', 'skyPhase = 0u', 'skyExpected = 0u',
    'skyQueries[0] = DirectSkyQuery()', 'skyViewReady = 1u'])
    assert.ok(main.indexOf(assignment) > gate, assignment);
  const producer = fn(prepare, 'directPrepareSolarAir');
  assert.match(producer, /skyQueries\[0\].origin = pos \+ up \* SURFACE_RAY_BIAS/);
  for (const assignment of ['skyViewReady = 2u', 'skyPhase = 1u', 'skyActive = 1u',
    'skyExpected = 1u', 'skyQueries[0].state = 1u']) assert.ok(producer.includes(assignment), assignment);
  assert.doesNotMatch(graph.files[prepare], /skyQueries\[(?:[1-9]|1[0-2])\]\s*=/);
});

test('surface resolve discriminates sky first and rejects unfinished queries before original solar shading', () => {
  const main = fn(resolve);
  const gate = main.indexOf('if (hit.t < 0.0 || hit.isRing > 0.5) { return; }');
  assert.ok(gate >= 0);
  assert.ok(gate < main.indexOf('let prepared ='));
  assert.match(main, /select\(prepared, 3u, prepared == 2u && directStageRecords\[recordIndex\].skyQueries\[0\].state == 2u\)/);
  assert.match(main, /state != 1u && state != 3u/);
  assert.match(main, /skyError = 1u/);
  assert.match(main, /color = vec3f\(0.0\); return/);
  assert.match(main, /directSolarConsumed != select\(0u, 1u, state == 3u\)/);
  assert.match(main, /if \(directSolarConsumed == 1u\) \{\s*directStageRecords\[recordIndex\].skyQueries\[0\].state = 3u;\s*directStageRecords\[recordIndex\].skyPhase = 2u;/);
  const optical = fn(resolve, 'opticalDepthToSun');
  assert.match(optical, /skyViewReady != 3u/);
  assert.match(optical, /skyQueries\[0\].root/);
  assert.match(optical, /skyViewReady = 4u/);
  assert.match(optical, /directSolarConsumed = 1u/);
  assert.equal(fn(resolve, 'shadeSolarInternal'), range(base.files[resolve], 'shadeSolarInternal'));
  const tail = '  if (blocked > 0.0)';
  const original = range(base.files[resolve], 'opticalDepthToSun');
  assert.equal(optical.slice(optical.indexOf(tail)), original.slice(original.indexOf(tail)));
});

test('all inherited stages remain exact sky-factory outputs and guard namespaces remain valid', () => {
  for (const [file, source] of Object.entries(sky.files))
    if (file !== resolve) assert.equal(graph.files[file], source, file);
  for (const file of [prepare, resolve, 'direct-solar-air-body.wgsl']) {
    const main = fn(file);
    assert.match(main, /arrayLength\(&directStageRecords\)/, file);
    assert.match(main, /recordIndex/, file);
    assert.doesNotMatch(graph.files[file], /\b(?:directSolarStageRecords|solarStageRecords)\b/, file);
  }
  for (const file of [prepare, resolve]) {
    const closure = h.window.EngineWgslModuleSelector.selectStageModuleSource(graph.files[file], 'directMain');
    assert.doesNotMatch(h.window.EngineWgslModuleSelector.maskStageComments(closure), /\bintersectGravityBody\s*\(/, file);
  }
});

test('unsupported wet, cloudy, deferred, altered ABI and already-transformed graphs fail closed', () => {
  for (const overrides of [{primaryWater:true}, {cloudTransport:true}, {primarySkyDeferred:true}])
    assert.throws(() => compose(build(overrides)), undefined, JSON.stringify(overrides));
  for (const manifest of [{bytesPerPixel:48}, {recordType:'Other'}, {apertureSampleABI:{}}, {tileABI:{bytes:32}}])
    assert.throws(() => compose({...base, manifest:{...base.manifest, ...manifest}}));
  for (const prior of [sky, solar, graph]) assert.throws(() => compose(prior));
  for (const [file, from, to] of [
    [resolve, 'sunDiff > 0.0001', 'sunDiff > 0.001'],
    ['direct-prepare.wgsl', 'let fi = (f32(i) + 0.5) / 12.0;', 'let fi = (f32(i) + 0.25) / 12.0;'],
  ]) {
    const changed = structuredClone(base);
    assert.ok(changed.files[file].includes(from));
    changed.files[file] = changed.files[file].replace(from, to);
    assert.throws(() => compose(changed), /policy|boundary|gates|sample|scatter/i);
  }
});

test('actual emitted WGSL modules pass Naga when the existing executable is available', t => {
  const validator = new URL('../native/target/debug/wgsl-validate.exe', import.meta.url);
  if (!existsSync(validator)) return t.skip('Existing Naga executable unavailable; no Cargo build requested');
  for (const [file, source] of Object.entries(graph.files)) {
    const result = spawnSync(fileURLToPath(validator), [], {input:source, encoding:'utf8', timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${file}: ${result.stderr || result.stdout}`);
  }
});
