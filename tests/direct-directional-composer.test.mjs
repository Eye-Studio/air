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
const composer = h.window.EngineDirectQueryComposer;
const older = [composer.composeSkySolarTransport, composer.composeSkySolarLocalTransport];
const prior = older.map(compose => compose(base));
const snapshot = JSON.stringify({base, prior});
const compose = composer.composeClearDirectTransport;
assert.equal(typeof compose, 'function', 'composeClearDirectTransport API required');
assert.equal(typeof composer.getClearStageCatalog, 'function', 'getClearStageCatalog API required');
const graph = compose(base);
const plain = value => JSON.parse(JSON.stringify(value));
const compact = source => source.replace(/\s+/g, '');
const range = (source, name) => h.builder.functionRange(source, name).text;
const fn = (file, name = 'directMain') => range(graph.files[file], name);
const prep = 'direct-sun-shadow-prepare.wgsl';
const body = 'direct-sun-shadow-body.wgsl';
const character = 'direct-sun-shadow-character.wgsl';
const reduce = 'direct-solar-visibility.wgsl';
const names = ['direct-prepare', 'direct-sky-view-body', 'direct-sky-sun-prepare',
  'direct-sky-sun-body', 'direct-sky-resolve', 'direct-shadow-prepare',
  'direct-shadow-body', 'direct-shadow-character', 'direct-shadow-reduce',
  'direct-lighting', 'direct-sun-shadow-prepare', 'direct-sun-shadow-body',
  'direct-sun-shadow-character', 'direct-solar-visibility', 'direct-solar-air-prepare',
  'direct-solar-air-body', 'direct-solar-lighting', 'direct-compose'];
const id = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const bindings = source => [...source.matchAll(/@group\([^)]*\)\s*@binding\([^)]*\)\s*var[^;]*;/g)]
  .map(match => compact(match[0])).sort();
const includes = (source, snippets) => {
  for (const snippet of snippets) assert.ok(compact(source).includes(compact(snippet)), snippet);
};

test('clear composition preserves older factories, input graphs and the complete 464B ABI', () => {
  assert.equal(JSON.stringify({base, prior}), snapshot);
  assert.deepEqual(plain(build()), plain(base));
  older.forEach((factory, i) => assert.deepEqual(plain(factory(base)), plain(prior[i])));
  assert.equal(graph.manifest.bytesPerPixel, 464);
  for (const key of ['layouts', 'tileABI', 'memoryExamples', 'skyQueries', 'solarAirQueries', 'shadowQueries'])
    assert.deepEqual(plain(graph.manifest[key]), plain(prior[1].manifest[key]), key);
  for (const [file, source] of Object.entries(graph.files)) {
    for (const type of ['DirectCompactPixel', 'DirectSkyQuery']) {
      const declaration = new RegExp(`struct ${type}\\s*\\{[^}]*\\}`);
      assert.equal(source.match(declaration)?.[0], prior[1].files['direct-prepare.wgsl'].match(declaration)?.[0], `${file}: ${type}`);
    }
    assert.deepEqual(bindings(source), bindings(prior[1].files[file] || prior[1].files['direct-lighting.wgsl']), file);
    assert.match(source, /skyQueries:\s*array<DirectSkyQuery,\s*13>/, file);
    assert.doesNotMatch(source, /\bvar<storage[^>]*>\s*(?:sun|directional)\w*\s*:/i, file);
  }
});

test('18 pipeline catalog and exact 19/59 schedules insert Sun work before the existing visibility reduce', () => {
  const catalog = names.map(name => ({id:id(name), file:name + '.wgsl',
    readonly:name === 'direct-compose', workgroupsZ:
      name === 'direct-sky-sun-body' ? 13 : /direct-sun-shadow-(body|character)/.test(name) ? 10
        : /direct-shadow-(body|character)/.test(name) ? 5 : 1}));
  assert.deepEqual(plain(composer.getClearStageCatalog()), catalog);
  for (const [lineLighting, length] of [[false, 19], [true, 59]]) {
    const input = build({lineLighting});
    const local = composer.composeSkySolarLocalTransport(input);
    const candidate = lineLighting ? graph : compose(input);
    const schedule = local.manifest.executionStageIds.flatMap(stage => stage === 'directSolarVisibility'
      ? ['directSunShadowPrepare', 'directSunShadowBody', 'directSunShadowCharacter', stage] : [stage]);
    assert.equal(schedule.length, length);
    assert.deepEqual(plain(candidate.manifest.stageCatalog), catalog);
    assert.deepEqual(Object.keys(candidate.files), catalog.map(stage => stage.file));
    assert.deepEqual(plain(candidate.manifest.stages), catalog.map(stage => stage.file));
    assert.deepEqual(plain(candidate.manifest.executionStageIds), plain(schedule));
    assert.deepEqual(plain(candidate.manifest.stageOrder), plain(schedule.map(stage =>
      stage.slice(6).replace(/^./, c => c.toLowerCase()))));
  }
  const mutated = composer.getClearStageCatalog();
  mutated[0].id = 'mutated';
  assert.deepEqual(plain(composer.getClearStageCatalog()), catalog);
});

test('five body IDs share one canonical kernel and both character IDs share one module', () => {
  for (const file of ['direct-sky-view-body.wgsl', 'direct-sky-sun-body.wgsl',
    'direct-shadow-body.wgsl', 'direct-solar-air-body.wgsl'])
    assert.equal(graph.files[file], graph.files[body], file);
  assert.equal(graph.files[character], graph.files['direct-shadow-character.wgsl']);
  assert.equal(fn(body, 'intersectGravityBody'), range(base.files[reduce], 'intersectGravityBody'));
  assert.equal(fn(character, 'characterShadowBlocked'), range(base.files[reduce], 'characterShadowBlocked'));
  assert.equal([...graph.files[body].matchAll(/\bfn intersectGravityBody\s*\(/g)].length, 1);
  assert.doesNotMatch(graph.files[body], /\bfn (?:directionalShadow|opticalDepthToSun|characterShadowBlocked)\s*\(/);
});

test('directional producer uses only shared query lanes and canonical directional offsets and sampling', () => {
  const source = graph.files[prep];
  includes(source, ['skyActive = 3u', 'skyPhase = 1u', 'skyViewReady = 0u',
    'skyExpected = 0u', 'skyViewRoot = shadeSolarVisibility(camPos, rd, hit, 1.0)',
    'pos + normal * 0.025', '* 0.002',
    'u.flags0.y < 0.5', 'u.flags0.z < 0.5', 'u.flags0.z < 2.5',
    'max(u.atmosphereParams.y, 0.00001)', 'normalize(ds) * sqrt(length(ds))']);
  assert.match(compact(source), /skyExpected=1u/);
  includes(source, ['var sampleCount = 10;', 'skyExpected = u32(sampleCount)',
    'DirectSkyQuery(origin, 0.0, direction, state)']);
  assert.doesNotMatch(source, /\bintersectGravityBody\s*\(/,
    'planet roots belong to the body stage, never analytic preparation');
  const canonical = range(base.files[reduce], 'directionalShadow');
  const gathered = fn(prep, 'directionalShadow');
  const hardEnd = canonical.indexOf('    if (receiverIsGravityBody < 0.5)');
  assert.ok(hardEnd > 0);
  assert.equal(gathered.slice(0, hardEnd), canonical.slice(0, hardEnd), 'hard primitive prefix copied exactly');
  const analyticStart = canonical.lastIndexOf('  let sunRadius =');
  const analyticEnd = canonical.lastIndexOf('  if (characterShadowBlocked(');
  assert.ok(analyticStart > hardEnd && analyticEnd > analyticStart);
  assert.ok(gathered.includes(canonical.slice(analyticStart, analyticEnd)), 'complete analytic box/sphere factor copied exactly');
  includes(gathered, ['directSunStore(0u, ro, lightDir, select(3u, 2u, receiverIsGravityBody < 0.5))',
    'select(select(3u, 2u, receiverIsGravityBody < 0.5), 1u, blocked)',
    'directSunStore(u32(i), sampleRo, dir, state)',
    'directSunStore(0u, ro, lightDir, 3u)']);
  assert.ok(gathered.lastIndexOf('directSunStore(0u, ro, lightDir, 3u)') > gathered.indexOf(canonical.slice(analyticStart, analyticEnd)));
  for (const helper of ['diskSample', 'diskBasis', 'directionalSphereBlock'])
    assert.equal(fn(prep, helper), range(base.files[reduce], helper), helper);
  for (const snippet of ['receiverIsGravityBody > 0.5', 'h.t > 0.0', 'h.t > 0.015', 'tS > 0.0',
    'directionalSphereBlock(pos,', 'intersectSphere(', 'sampleIdx < 12', 'boxVisibility / 12.0',
    'dist < radius * 0.85', 'forward <= 0.0', 'radius / max(dist, radius + 0.0001)',
    'sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))))',
    'abs(blockerRadius - sunRadius)', 'blockerRadius + sunRadius',
    '1.0 - smoothstep(inner, outer, separation)', 'visibility <= 0.001']) {
    includes(canonical, [snippet]);
    includes(source, [snippet]);
  }
});

test('Sun body and character consume position as direction and guard active kind, phase, count and pending state', () => {
  const bodyMain = compact(fn(body));
  const charMain = compact(fn(character));
  for (const main of [bodyMain, charMain]) {
    assert.match(main, /skyActive\s*(?:==|!=)\s*3u/);
    assert.match(main, /lane>=directStageRecords\[recordIndex\]\.skyExpected/);
    assert.match(main, /skyQueries\[lane\]/);
    assert.match(main, /\.position/);
  }
  includes(bodyMain, ['let phase = directStageRecords[recordIndex].skyPhase', 'phase != 1u', 'lane >= 10u']);
  includes(charMain, ['let sunQuery = directStageRecords[recordIndex].skyActive == 3u',
    'skyPhase != directStageRecords[recordIndex].skyViewReady + 1u',
    'lane >= select(5u, 10u, sunQuery)']);
  assert.match(bodyMain, /\.state!=2u/);
  includes(bodyMain, ['let state = select(3u, 1u, root > 0.0)',
    'skyQueries[lane].state = select(0u, state, abs(root) <= 3.402823e38)']);
  assert.match(charMain, /\.state!=3u/);
  includes(charMain, ['DirectShadowSample(query.origin, query.state, query.position, 1.0e20)',
    'var state = select(4u, 2u, !sunQuery && directStageRecords[recordIndex].skyViewReady == 0u)',
    'characterShadowBlocked(sample.origin, sample.direction, select(sample.distance - 0.02, 1.0e20, sunQuery))',
    'state = 1u', 'skyQueries[lane].state = state']);
});

test('visibility reduce rejects unfinished lanes and consumes factor/count before releasing the shared pool', () => {
  const source = compact(fn(reduce));
  includes(source, ['skyActive', '3u', 'skyPhase', '1u', 'skyExpected', '10u',
    'skyViewRoot', 'skyViewReady', 'skyError', 'solarVisibility']);
  assert.match(source, /(?:state|\.state)==4u/);
  assert.match(source, /(?:state|\.state)!=1u/);
  assert.match(source, /skyError=1u/);
  assert.match(source, /f32\(count\)/);
  includes(source, ['visibility *= sum / f32(count)',
    'if (invalid) { directStageRecords[recordIndex].skyError = 1u; visibility = 0.0; }',
    'solarVisibility = visibility']);
  assert.match(source, /skyPhase=0u/);
  assert.match(source, /skyActive=0u/);
  assert.doesNotMatch(graph.files[reduce], /\bfn (?:directionalShadow|characterShadowBlocked|intersectGravityBody)\s*\(/);
  assert.match(compact(graph.files['direct-solar-air-prepare.wgsl']), /skyViewReady/);
  assert.equal(fn('direct-solar-lighting.wgsl', 'shadeSolarInternal'),
    range(prior[1].files['direct-solar-lighting.wgsl'], 'shadeSolarInternal'));
});

test('sky/ring guards precede writes in new producer/reduce and inherited sky stages remain unchanged', () => {
  for (const file of [prep, reduce]) {
    const main = fn(file);
    const gate = main.search(/if\s*\(hit\.t < 0\.0 \|\| hit\.isRing > 0\.5[^)]*\)\s*\{\s*return;\s*\}/);
    assert.ok(gate >= 0, file);
    assert.doesNotMatch(main.slice(0, gate), /directStageRecords\[recordIndex\]\.\w+(?:\[[^\]]*\])?(?:\.\w+)?\s*=(?!=)/, file);
    assert.match(main, /arrayLength\(&directStageRecords\)/, file);
  }
  for (const file of ['direct-prepare.wgsl', 'direct-sky-sun-prepare.wgsl',
    'direct-sky-resolve.wgsl', 'direct-shadow-prepare.wgsl', 'direct-shadow-reduce.wgsl',
    'direct-lighting.wgsl', 'direct-compose.wgsl'])
    assert.equal(graph.files[file], prior[1].files[file], file);
});

test('unsupported inputs and already transformed graphs remain fail-closed', () => {
  for (const overrides of [{primaryWater:true}, {cloudTransport:true}, {primarySkyDeferred:true}])
    assert.throws(() => compose(build(overrides)), undefined, JSON.stringify(overrides));
  for (const manifest of [{bytesPerPixel:48}, {recordType:'Other'}, {apertureSampleABI:{}}, {tileABI:{bytes:32}}])
    assert.throws(() => compose({...base, manifest:{...base.manifest, ...manifest}}));
  for (const transformed of [...prior, graph]) assert.throws(() => compose(transformed));
});

test('all 18 actual emitted modules validate with existing Naga, without Cargo or GPU work', t => {
  const validator = new URL('../native/target/debug/wgsl-validate.exe', import.meta.url);
  if (!existsSync(validator)) return t.skip('Existing Naga executable unavailable; no Cargo build requested');
  assert.equal(Object.keys(graph.files).length, 18);
  for (const [file, source] of Object.entries(graph.files)) {
    const result = spawnSync(fileURLToPath(validator), [], {input:source, encoding:'utf8', timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${file}: ${result.stderr || result.stdout}`);
  }
});
