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
const prior = composer.composeSkySolarTransport(base);
const localFactory = h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport;
const local = localFactory(base);
const snapshot = JSON.stringify({base, prior, local});
const compose = composer.composeSkySolarLocalTransport;
const graph = compose(base);
const plain = value => JSON.parse(JSON.stringify(value));
const compact = source => source.replace(/\s+/g, '');
const range = (source, name) => h.builder.functionRange(source, name).text;
const fn = (file, name = 'directMain') => range(graph.files[file], name);
const names = ['direct-prepare', 'direct-sky-view-body', 'direct-sky-sun-prepare',
  'direct-sky-sun-body', 'direct-sky-resolve', 'direct-shadow-prepare',
  'direct-shadow-body', 'direct-shadow-character', 'direct-shadow-reduce',
  'direct-lighting', 'direct-solar-visibility', 'direct-solar-air-prepare',
  'direct-solar-air-body', 'direct-solar-lighting', 'direct-compose'];
const id = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const localStages = ['directShadowPrepare', 'directShadowBody', 'directShadowCharacter',
  'directShadowBody', 'directShadowReduce'];
const expectedSchedule = emitters => [
  ...names.slice(0, 5).map(id),
  ...Array.from({length:emitters}, () => localStages).flat(),
  ...names.slice(9).map(id),
];
const bindings = source => [...source.matchAll(/@group\([^)]*\)\s*@binding\([^)]*\)\s*var[^;]*;/g)]
  .map(match => compact(match[0])).sort();

test('packed local composition is immutable and retains the same 464B pool with no extra binding', () => {
  assert.equal(JSON.stringify({base, prior, local}), snapshot);
  assert.deepEqual(plain(build()), plain(base));
  assert.deepEqual(plain(composer.composeSkySolarTransport(base)), plain(prior));
  assert.deepEqual(plain(localFactory(base)), plain(local));
  assert.equal(base.manifest.bytesPerPixel, 16);
  assert.equal(graph.manifest.bytesPerPixel, 464);
  for (const key of ['tileABI', 'memoryExamples', 'skyQueries', 'solarAirQueries'])
    assert.deepEqual(plain(graph.manifest[key]), plain(prior.manifest[key]), key);
  for (const [name, layout] of Object.entries(prior.manifest.layouts))
    assert.deepEqual(plain(graph.manifest.layouts[name]), plain(layout), name);
  const declaration = /struct DirectCompactPixel\s*\{[^}]*\}/;
  const queryDeclaration = /struct DirectSkyQuery\s*\{[^}]*\}/;
  for (const [file, source] of Object.entries(graph.files)) {
    assert.equal(source.match(declaration)?.[0], prior.files['direct-prepare.wgsl'].match(declaration)?.[0], file);
    assert.equal(source.match(queryDeclaration)?.[0], prior.files['direct-prepare.wgsl'].match(queryDeclaration)?.[0], file);
    assert.deepEqual(bindings(source), bindings(prior.files[file] || prior.files['direct-lighting.wgsl']), file);
    assert.match(source, /skyQueries:\s*array<DirectSkyQuery,\s*13>/, file);
    assert.doesNotMatch(source, /\.(?:samples|visibility|emitter|factor|sampleCount|queryError|preparedEmitter)\b/, file);
    assert.doesNotMatch(source.match(declaration)?.[0] || '', /DirectShadowSample/, file);
  }
});

test('15 catalog IDs and exact 16/56 execution schedules preserve repeated body ordering', () => {
  const catalog = names.map(name => ({id:id(name), file:name + '.wgsl',
    readonly:name === 'direct-compose', workgroupsZ:
      name === 'direct-sky-sun-body' ? 13 : /direct-shadow-(body|character)/.test(name) ? 5 : 1}));
  assert.deepEqual(plain(composer.getLocalStageCatalog()), catalog);
  for (const [lineLighting, emitters, length] of [[false, 1, 16], [true, 9, 56]]) {
    const candidate = lineLighting ? graph : compose(build({lineLighting}));
    assert.deepEqual(plain(candidate.manifest.stageCatalog), catalog);
    assert.deepEqual(Object.keys(candidate.files), catalog.map(stage => stage.file));
    assert.deepEqual(plain(candidate.manifest.stages), catalog.map(stage => stage.file));
    assert.equal(candidate.manifest.executionStageIds.length, length);
    assert.deepEqual(plain(candidate.manifest.executionStageIds), expectedSchedule(emitters));
    assert.deepEqual(plain(candidate.manifest.stageOrder), expectedSchedule(emitters)
      .map(stage => stage.slice(6).replace(/^./, c => c.toLowerCase())));
  }
  const mutated = composer.getLocalStageCatalog();
  mutated[0].id = 'changed';
  assert.deepEqual(plain(composer.getLocalStageCatalog()), catalog);
});

test('sky-view, sky-Sun, surface-body and local-body use one identical canonical body module', () => {
  const body = graph.files['direct-shadow-body.wgsl'];
  for (const file of ['direct-sky-view-body.wgsl', 'direct-sky-sun-body.wgsl', 'direct-solar-air-body.wgsl'])
    assert.equal(graph.files[file], body, file);
  assert.equal(range(body, 'intersectGravityBody'), range(base.files['direct-lighting.wgsl'], 'intersectGravityBody'));
  assert.equal([...body.matchAll(/\bfn intersectGravityBody\s*\(/g)].length, 1);
  assert.doesNotMatch(body, /\bfn (?:opticalDepthToSun|shadeSolarInternal|characterShadowBlocked)\s*\(/);
  assert.match(fn('direct-shadow-body.wgsl'), /skyActive\s*==\s*2u/);
  assert.match(fn('direct-shadow-body.wgsl'), /skyActive\s*==\s*0u/);
  assert.match(fn('direct-shadow-body.wgsl'), /phase\s*==\s*1u/);
});

test('local sample lanes, distance roots, nine visibility values and metadata use only the shared pool', () => {
  const producer = compact(fn('direct-shadow-prepare.wgsl'));
  const store = compact(fn('direct-shadow-prepare.wgsl', 'directLocalStoreSample'));
  const load = compact(fn('direct-shadow-character.wgsl', 'directLocalLoad'));
  assert.match(store, /skyQueries\[lane\]=DirectSkyQuery\(value.origin,0.0,value.direction,value.state\)/);
  assert.match(store, /skyQueries\[(?:5u?\+lane|lane\+5u?)\]\.root=value.distance/);
  assert.match(load, /DirectShadowSample\(query.origin,query.state,query.position,directStageRecords\[index\].skyQueries\[5u\+lane\].root\)/);
  assert.ok(producer.includes('skyPhase=emitter+1u;'));
  assert.ok(producer.includes('skyViewRoot=1.0;'));
  assert.ok(producer.includes('skyExpected=0u;'));
  assert.ok(producer.includes('skyActive=2u;'));
  assert.match(producer, /directLocalStoreSample\(recordIndex,i,DirectShadowSample\(\)\)/);
  const reduce = compact(fn('direct-shadow-reduce.wgsl'));
  assert.match(reduce, /letemitter=directStageRecords\[recordIndex\]\.skyViewReady/);
  assert.match(reduce, /letcount=directStageRecords\[recordIndex\]\.skyExpected/);
  assert.match(reduce, /varvisibility=directStageRecords\[recordIndex\]\.skyViewRoot/);
  assert.match(reduce, /skyPhase!=emitter\+1u\|\|count>5u/);
  assert.match(reduce, /directLocalStoreVisibility\(recordIndex,emitter,clamp\(visibility,0.0,1.0\)\)/);
  assert.match(compact(fn('direct-shadow-reduce.wgsl', 'directLocalStoreVisibility')),
    /skyQueries\[10u\+emitter\/3u\]\.position\[emitter%3u\]=value/);
  assert.match(reduce, /skyViewReady=emitter\+1u/);
  assert.match(reduce, /skyPhase=0u/);
  assert.match(reduce, /state!=1u\).*skyError=1u/);
  const lighting = compact(fn('direct-lighting.wgsl'));
  assert.match(lighting, /skyViewReady!=9u\|\|directStageRecords\[recordIndex\]\.skyError!=0u/);
  assert.match(compact(fn('direct-lighting.wgsl', 'headlampShadow')), /directLocalVisibility\(directShadowRecord,0u\)/);
  const line = compact(fn('direct-lighting.wgsl', 'lineLightIrradiance'));
  assert.match(line, /directLocalVisibility\(directShadowRecord,directShadowLight\+1u\)/);
  assert.match(compact(fn('direct-lighting.wgsl', 'directLocalVisibility')),
    /skyQueries\[10u\+emitter\/3u\]\.position\[emitter%3u\]/);
});

test('source predicates, short distances, analytic factors and canonical local shading are preserved', () => {
  const prepareFile = 'direct-shadow-prepare.wgsl';
  assert.equal(fn(prepareFile, 'directShadowPrimitiveBlocked'), range(local.files[prepareFile], 'directShadowPrimitiveBlocked'));
  const producer = compact(fn(prepareFile));
  for (const predicate of ['u.playerLightPosIntensity.w>0.001', 'pDiff>0.0001&&headlampSpotFactor(pos)>0.0',
    'distance<0.04', 'u.flags0.z<0.5', 'u.flags0.z<2.5', 'u.flags0.z>2.5', 'u.flags0.z>1.5',
    'length(b-a)<0.0001', 'max(dot(hit.normal,delta/distance),0.0)<=0.0',
    'array<f32,5>(0.05,0.25,0.50,0.75,0.95)', 'array<f32,3>(0.18,0.50,0.82)',
    'spheres*boxes', 'visibility<=0.0']) assert.ok(producer.includes(predicate), predicate);
  const store = compact(fn(prepareFile, 'directShadowStore'));
  for (const predicate of ['kind>=2u&&distance<=0.04', 'select(2u,3u,kind<2u||kind==3u)',
    '(kind==0u||kind==2u)&&directShadowPrimitiveBlocked(origin,direction,distance)'])
    assert.ok(store.includes(predicate), predicate);
  assert.equal(fn('direct-lighting.wgsl', 'shadeLocalInternal'), range(base.files['direct-lighting.wgsl'], 'shadeLocalInternal'));
  assert.equal(fn('direct-shadow-character.wgsl', 'characterShadowBlocked'), range(base.files['direct-lighting.wgsl'], 'characterShadowBlocked'));
});

test('headlamp remains character-before-body and sampled lines remain body-before-character with original distances', () => {
  const body = compact(fn('direct-shadow-body.wgsl'));
  const character = compact(fn('direct-shadow-character.wgsl'));
  assert.match(body, /(?:\.state|state)!=2u/);
  assert.match(character, /(?:\.state|state)!=3u/);
  assert.match(body, /select\(3u,4u,directStageRecords\[recordIndex\]\.skyViewReady==0u\)/);
  assert.match(character, /select\(4u,2u,directStageRecords\[recordIndex\]\.skyViewReady==0u\)/);
  assert.match(body, /distance>0.015&&distance<[^;{}]*-0.02/);
  assert.match(character, /characterShadowBlocked\([^;{}]*-0.02\)/);
  for (const file of ['direct-shadow-body.wgsl', 'direct-shadow-character.wgsl']) {
    const source = compact(fn(file));
    assert.match(compact(fn(file, 'directLocalLoad')), /skyQueries\[(?:5u?\+lane|lane\+5u?)\]\.root/);
    assert.match(source, /lane>=directStageRecords\[recordIndex\]\.skyExpected\|\|lane>=5u/);
    assert.match(source, /skyPhase!=directStageRecords\[recordIndex\]\.skyViewReady\+1u/);
  }
});

test('sky and ring early guards precede local writes and protect sky/surface pool reuse', () => {
  for (const file of ['direct-shadow-prepare.wgsl', 'direct-lighting.wgsl',
    'direct-solar-air-prepare.wgsl', 'direct-solar-lighting.wgsl']) {
    const main = fn(file);
    const gate = main.search(/if\s*\(hit\.t < 0\.0 \|\| hit\.isRing > 0\.5[^)]*\)\s*\{\s*return;\s*\}/);
    assert.ok(gate >= 0, file);
    assert.doesNotMatch(main.slice(0, gate), /directStageRecords\[recordIndex\]\.\w+(?:\[[^\]]*\])?(?:\.\w+)?\s*=(?!=)/, file);
    assert.match(main, /arrayLength\(&directStageRecords\)/, file);
  }
  assert.match(compact(fn('direct-shadow-reduce.wgsl')), /skyActive!=2u\)\{return;\}/);
  assert.match(compact(fn('direct-shadow-character.wgsl')), /skyActive!=2u\)\{return;\}/);
  assert.match(compact(fn('direct-lighting.wgsl')), /skyActive=0u;.*skyPhase=0u;/);
  for (const file of ['direct-sky-sun-prepare.wgsl', 'direct-sky-resolve.wgsl', 'direct-solar-air-prepare.wgsl',
    'direct-solar-visibility.wgsl', 'direct-compose.wgsl'])
    if (file !== 'direct-solar-air-prepare.wgsl') assert.equal(graph.files[file], prior.files[file], file);
  assert.equal(graph.files['direct-solar-air-prepare.wgsl'].replace(
    '  if (directStageRecords[recordIndex].skyActive == 2u) { directStageRecords[recordIndex].skyError = 1u; }\n', ''),
  prior.files['direct-solar-air-prepare.wgsl']);
  assert.equal(graph.files['direct-solar-lighting.wgsl'].replace(
    '\n    directStageRecords[directSolarRecord].skyError = 1u;', ''), prior.files['direct-solar-lighting.wgsl']);
  const bodyMain = fn('direct-shadow-body.wgsl');
  const invalid = bodyMain.slice(bodyMain.indexOf('if (!(abs(root)'), bodyMain.indexOf('let sample = directLocalLoad'));
  assert.match(invalid,/skyQueries\[lane\].state = 0u/);
  assert.doesNotMatch(invalid,/skyError =/,'Only per-lane state may be written by concurrent query lanes');
});

test('unsupported inputs and inherited sky, solar and local source drift fail closed', () => {
  for (const overrides of [{primaryWater:true}, {cloudTransport:true}, {primarySkyDeferred:true}])
    assert.throws(() => compose(build(overrides)), undefined, JSON.stringify(overrides));
  for (const manifest of [{bytesPerPixel:48}, {recordType:'Other'}, {apertureSampleABI:{}}, {tileABI:{bytes:32}}])
    assert.throws(() => compose({...base, manifest:{...base.manifest, ...manifest}}));
  for (const transformed of [prior, local, graph]) assert.throws(() => compose(transformed));
  for (const [file, from, to] of [
    ['direct-solar-lighting.wgsl', 'sunDiff > 0.0001', 'sunDiff > 0.001'],
    ['direct-prepare.wgsl', 'let fi = (f32(i) + 0.5) / 12.0;', 'let fi = (f32(i) + 0.25) / 12.0;'],
    ['direct-lighting.wgsl', 'distToLight - 0.02)) { return true; }', 'distToLight - 0.03)) { return true; }'],
  ]) {
    const altered = structuredClone(base);
    assert.ok(altered.files[file].includes(from), file);
    altered.files[file] = altered.files[file].replace(from, to);
    assert.throws(() => compose(altered), /policy|boundary|gates|sample|scatter|primitive/i, file);
  }
});

test('all 15 actual emitted modules validate through the existing Naga executable', t => {
  const validator = new URL('../native/target/debug/wgsl-validate.exe', import.meta.url);
  if (!existsSync(validator)) return t.skip('Existing Naga executable unavailable; no Cargo build requested');
  assert.equal(Object.keys(graph.files).length, 15);
  for (const [file, source] of Object.entries(graph.files)) {
    const result = spawnSync(fileURLToPath(validator), [], {input:source, encoding:'utf8', timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${file}: ${result.stderr || result.stdout}`);
  }
});
