import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { auditDirectSkyQueryInitialization, skyQueryClear, skyBodyPhaseOne,
  guardedSkyBodyPhaseOne, skySolarStore, optimizeDirectSkyQueryInitialization }
  from '../shaders/webgpu/direct-sky-query-initialization.mjs';

const h = await loadRayTransport('direct');
const base = h.manifest.buildDirectTransportWGSL(h.ray, {maxSpheres:32,
  worldGeometry:true, orbitalGeometry:false, primaryWater:false,
  cloudTransport:false, globalRelief:true, lineLighting:true, proPrimarySkyMiss:true});
const graph = h.window.EngineDirectQueryComposer.composeOptimizedClearDirectTransport(base);
const options = {canonicalGraph:graph, functionRange:h.builder.functionRange};

test('current optimized source retains the required clear; audit is nonmutating', () => {
  const before = JSON.stringify(graph);
  assert.equal(auditDirectSkyQueryInitialization(graph).safeToRemoveWholeClear, false);
  assert.equal(JSON.stringify(graph), before);
  const prepare = graph.files['direct-sky-sun-prepare.wgsl'];
  assert.ok(prepare.indexOf('skyExpected = 0u;') < prepare.indexOf(skyQueryClear));
  assert.ok(prepare.indexOf(skyQueryClear) < prepare.indexOf('if (u.atmosphereParams.z > 0.5)'));
});

const candidateConsume = new Function('lane', 'directStageRecords', 'recordIndex',
  `let origin; ${guardedSkyBodyPhaseOne.slice(guardedSkyBodyPhaseOne.indexOf('    if ('),
    guardedSkyBodyPhaseOne.indexOf('    direction =')).replace(/\b(\d+)u\b/g, '$1')} return origin;`);

test('OFF transform changes only reset and identical body aliases, leaves defaults unchanged', () => {
  const before = JSON.stringify(graph);
  const result = optimizeDirectSkyQueryInitialization(graph, options);
  assert.equal(JSON.stringify(graph), before);
  assert.equal(JSON.stringify(h.window.EngineDirectQueryComposer.composeOptimizedClearDirectTransport(base)), before);
  for (const [file, source] of Object.entries(graph.files)) {
    const expected = file === 'direct-sky-sun-prepare.wgsl' ? source.replace(skyQueryClear, '')
      : source.includes(skyBodyPhaseOne) ? source.replace(skyBodyPhaseOne, guardedSkyBodyPhaseOne) : source;
    assert.equal(result.files[file], expected, file);
  }
  assert.deepEqual(result.manifest.executionStageIds, graph.manifest.executionStageIds);
  assert.equal(result.manifest.bytesPerPixel, 464);
  assert.throws(() => optimizeDirectSkyQueryInitialization(result, options));
});

test('candidate source reads no inactive query for masks/states including stale pending poison', () => {
  for (const mask of [0, 1, 8190, 8191]) for (const state of [0, 1, 2]) {
    for (let lane = 0; lane < 14; lane++) {
      let reads = 0;
      const counted = lane < 13 && (mask & (1 << lane)) !== 0;
      const query = {state, origin:[lane, 2, 3]};
      const queries = new Proxy([], {get(_, key) {
        reads++;
        assert.ok(counted, `inactive query read: mask=${mask} lane=${lane}`);
        return query;
      }});
      assert.deepEqual(candidateConsume(lane, [{skyExpected:mask, skyQueries:queries}], 0),
        counted && state === 1 ? query.origin : undefined);
      assert.equal(reads, counted ? (state === 1 ? 2 : 1) : 0);
    }
  }
});

test('counted lanes execute the unchanged full-record source store before body reads', () => {
  const storeSource = skySolarStore.slice(skySolarStore.indexOf('  directStageRecords'), -1)
    .replace('pos + up * SURFACE_RAY_BIAS', 'biasedOrigin').replace('1u', '1');
  const store = new Function('directStageRecords', 'index', 'lane', 'pos', 'biasedOrigin',
    'DirectSkyQuery', storeSource);
  for (const mask of [0, 1, 8190, 8191]) {
    const records = [{skyExpected:mask, skyQueries:Array.from({length:13}, () => new Proxy({}, {
      get() { assert.fail('poison old record read'); }
    }))}];
    for (let lane = 0; lane < 13; lane++) if (mask & (1 << lane)) {
      store(records, 0, lane, [lane, 1, 2], [lane, 3, 4],
        (origin, root, position, state) => ({origin, root, position, state}));
      assert.deepEqual(records[0].skyQueries[lane], {
        origin:[lane, 3, 4], root:0, position:[lane, 1, 2], state:1});
      assert.deepEqual(candidateConsume(lane, records, 0), [lane, 3, 4]);
    }
  }
});

test('exact canonical reference rejects arbitrary source/manifest drift before edits', () => {
  for (const file of Object.keys(graph.files)) {
    const copy = JSON.parse(JSON.stringify(graph));
    copy.files[file] += '\n// drift';
    assert.throws(() => optimizeDirectSkyQueryInitialization(copy, options), /drift/);
  }
  assert.throws(() => optimizeDirectSkyQueryInitialization(graph), /drift/);
});

test('source-executed scatter publishes bits only after all twelve full stores', () => {
  const source = h.builder.functionRange(graph.files['direct-sky-sun-prepare.wgsl'],
    'directSkyPrepareScatter').text;
  const js = source.slice(source.indexOf('{') + 1, -1)
    .replace(/\blet\b/g, 'const').replace(/\bvar\b/g, 'let')
    .replace(/\b(\d+)u\b/g, '$1');
  const run = new Function('index', 'rd', 'maxDist', 'u', 'directStageRecords',
    'directSkyStoreSolar', 'uCamPos', 'uBodyCenter', 'uGravityBodyRadius',
    'normalize', 'intersectGravityBodyShellRange', 'max', 'min', 'f32', 'u32',
    'BODY_ATMOSPHERE_THICKNESS', 'BODY_ATMOSPHERE_SCALE_HEIGHT', js);
  for (const z of [0, .5, 1, NaN]) for (const range of [
    {x:0,y:0}, {x:0,y:.00001}, {x:0,y:10}, {x:20,y:10},
  ]) for (const maxDist of [-1, .00001, 5]) {
    for (const cameraBit of [0, 1]) {
      const written = new Set();
      const record = {skyExpected:cameraBit};
      run(0, 1, maxDist, {atmosphereParams:{z}, atmosphereColor:{x:1}, sunDirIntensity:{xyz:1}}, [record],
        (_, lane) => { assert.equal(record.skyExpected, cameraBit); written.add(lane); },
        () => 0, () => 0, () => 1, x => x, () => range,
        Math.max, Math.min, Number, Number, 1, 1);
      assert.ok(written.size === 0 || written.size === 12);
      assert.equal(record.skyExpected, cameraBit | (written.size ? 8190 : 0));
      for (let lane = 1; lane < 13; lane++)
        assert.equal((record.skyExpected & (1 << lane)) !== 0, written.has(lane));
    }
  }
});

// Execute the exact source predicate and origin load, not a mask-aware model.
const branch = skyBodyPhaseOne.slice(skyBodyPhaseOne.indexOf('    if ('),
  skyBodyPhaseOne.indexOf('    direction ='))
  .replaceAll('13u', '13').replaceAll('1u', '1');
const consume = new Function('lane', 'directStageRecords', 'recordIndex',
  `let origin; ${branch} return origin;`);

test('uncounted stale pending lanes read poison: executable source counterexample', () => {
  for (let lane = 0; lane < 13; lane++) {
    let reads = 0;
    const queries = Array.from({length:13}, () => ({state:0}));
    queries[lane] = {state:1, get origin() { reads++; return [NaN, Infinity, -Infinity]; }};
    const records = [{skyExpected:0, skyQueries:queries}];
    assert.deepEqual(consume(lane, records, 0), [NaN, Infinity, -Infinity]);
    assert.equal(reads, 1, `lane ${lane} is not protected by empty expected mask`);
    queries[lane].state = 0; // Original clear's state store prevents the read.
    assert.equal(consume(lane, records, 0), undefined);
    assert.equal(reads, 1);
  }
});

test('audit rejects missing clear, changed consumer and prerequisite drift', () => {
  for (const mutate of [
    g => { g.files['direct-sky-sun-prepare.wgsl'] = g.files['direct-sky-sun-prepare.wgsl'].replace(skyQueryClear, ''); },
    g => { g.files['direct-sky-sun-body.wgsl'] = g.files['direct-sky-sun-body.wgsl'].replace('lane >= 13u', 'lane >= 12u'); },
    g => { g.manifest.queryStorageInitialization.version = 2; },
  ]) {
    const copy = JSON.parse(JSON.stringify(graph));
    mutate(copy);
    assert.throws(() => auditDirectSkyQueryInitialization(copy), /source drift/);
  }
});
