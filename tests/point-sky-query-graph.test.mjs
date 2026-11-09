import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildPointSkyQueryGraph } from '../shaders/webgpu/point-sky-query-graph.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { createPhaseFactoredSkyBakeWGSL } from '../shaders/webgpu/phase-factored-sky-field.mjs';
import { createDiffuseSkyFieldWGSL } from '../shaders/webgpu/diffuse-sky-field.mjs';

const h = await loadRayTransport('glass');
const selector = h.window.EngineWgslModuleSelector;
const params = { maxSpheres: 1, worldGeometry: true, orbitalGeometry: false,
  primaryWater: false, globalRelief: false, cloudTransport: false, pruneStageFunctions: false };
const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', params);
const sceneLayout = { entries: [
  { binding: 0, visibility: 4, buffer: { type: 'uniform', minBindingSize: 512 } },
  { binding: 16, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 512 } },
  { binding: 18, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 4 } },
] };
const options = { canonical, selector, sceneLayout };
const graph = buildPointSkyQueryGraph(options);
const stage = id => graph.stages.find(s => s.id === id);
const fn = (source, name) => selector.functionRange(source, name).text;

test('pure graph has five ordered stages and reuses the exact readiness root pipeline', () => {
  assert.deepEqual(graph.manifest.order, ['firstGather', 'firstRoot', 'volumeGather', 'volumeRoot', 'resolve']);
  assert.deepEqual(graph.manifest.slotsPerNode, { first: 1, volume: 12 });
  assert.deepEqual(graph.manifest.workgroupSize, [64, 1, 1]);
  assert.equal(graph.manifest.maxNodes, 65536);
  const root = buildBodyQueryStage(canonical, selector, [sceneLayout, { entries: [] }, { entries: [] }], { readiness: true });
  for (const id of ['firstRoot', 'volumeRoot']) {
    assert.equal(stage(id).code, root.code);
    assert.deepEqual(stage(id).bindGroups, root.bindGroups);
    assert.equal(stage(id).entryPoint, 'bodyQueryMain');
    assert.equal(fn(stage(id).code, 'intersectGravityBody'), fn(canonical, 'intersectGravityBody'));
    assert.doesNotMatch(stage(id).code, /\bfn\s+integrate\w*Atmosphere\w*\s*\(/);
  }
  assert.equal(stage('firstRoot').code, stage('volumeRoot').code);
  assert.deepEqual(graph.manifest.dependencies.resolve, ['volumeRoot', 'firstRoot']);
  const before = structuredClone(sceneLayout);
  assert.deepEqual(buildPointSkyQueryGraph(options), graph);
  assert.deepEqual(buildPointSkyQueryGraph({ ...options, sceneLayout: sceneLayout.entries }), graph);
  assert.deepEqual(sceneLayout, before);
});

test('host binding maps cover every live binding with exact resource roles and ABI', () => {
  for (const s of graph.stages) {
    const bindings = s.bindGroups.flatMap((g, i) => g.entries.map(e => `${i}:${e.binding}`));
    assert.deepEqual(Object.keys(s.resources), bindings);
    for (const role of Object.values(s.resources)) assert.ok(graph.manifest.resources[role], role);
    assert.equal(s.resources['0:0'], 'scene');
  }
  assert.deepEqual(stage('firstGather').resources, {
    '0:0': 'scene', '1:13': 'config', '3:0': 'firstQueries', '3:2': 'firstReady', '3:3': 'firstAdmission',
  });
  for (const [id, prefix] of [['firstRoot', 'first'], ['volumeRoot', 'volume']]) {
    for (const [binding, suffix] of [[0, 'Queries'], [1, 'Results'], [2, 'Ready'], [3, 'Admission']])
      assert.equal(stage(id).resources[`3:${binding}`], prefix + suffix);
  }
  assert.deepEqual(stage('volumeGather').bindGroups[2].entries.map(e => e.binding), [0, 1, 2]);
  assert.deepEqual(stage('resolve').bindGroups[2].entries.map(e => e.binding), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(stage('resolve').bindGroups[3].entries, []);
  assert.equal(stage('resolve').resources['1:12'], 'output');
  assert.equal(stage('resolve').resources['2:3'], 'volumeResults');
  assert.deepEqual(graph.manifest.resources.config.fields, { origin: 0, east: 16, up: 32, north: 48 });
  assert.equal(graph.manifest.resources.config.bytes, 64);
  assert.equal(stage('resolve').bindGroups[1].entries.find(e => e.binding === 12).storageTexture.format, 'rgba32float');
  assert.equal(stage('firstGather').bindGroups[1].entries[0].buffer.minBindingSize, 64);
  assert.equal(graph.manifest.resources.firstQueries.stride, 32);
  assert.equal(graph.manifest.resources.volumeResults.stride, 4);
});

test('gathers and resolve have no reachable body traversal and share canonical node mapping', () => {
  const direction = fn(createDiffuseSkyFieldWGSL(), 'diffuseSkyFieldDirection');
  for (const id of ['firstGather', 'volumeGather', 'resolve']) {
    const s = stage(id);
    assert.doesNotMatch(s.code, /\bintersectGravityBody\s*\(/);
    assert.equal(fn(s.code, 'diffuseSkyFieldDirection'), direction);
    assert.doesNotMatch(s.code, /\bfn\s+(?:indirectMain|bakeHouseSkyField|bodyQueryMain)\s*\(/);
    assert.match(s.code, /@workgroup_size\(64, 1, 1\)/);
  }
  assert.doesNotMatch(stage('volumeGather').code, /\bfn\s+(?:pointSkyIntegral|integrateAtmosphereSegmentAt)\s*\(/);
  assert.match(stage('firstGather').code, /origin \+ localUp \* SURFACE_RAY_BIAS/);
});

test('point path is the canonical POINT prefix, not the camera-origin path or copied model', () => {
  const integral = fn(canonical, 'integrateAtmosphereSegmentAt');
  const expected = integral.slice(0, integral.indexOf('  let betaR = '))
    .replace('fn integrateAtmosphereSegmentAt(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool) -> vec4f {',
      'fn pointSkyPath(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool, firstRoot: f32) -> vec2f {')
    .replace('intersectGravityBody(origin + localUp * SURFACE_RAY_BIAS, rd)', 'firstRoot')
    .replaceAll('return vec4f(0.0);', 'return vec2f(0.0);') + '  return vec2f(pathStart, path);\n}';
  for (const id of ['volumeGather', 'resolve']) assert.equal(fn(stage(id).code, 'pointSkyPath'), expected);
  const gather = fn(stage('volumeGather').code, 'pointSkyVolumeGatherMain');
  for (const arithmetic of ['let fi = (f32(i) + 0.5) / 12.0;',
    'let samplePos = origin + rd * (pathStart + path * fi);',
    'let up = normalize(samplePos - uBodyCenter());',
    'let queryOrigin = samplePos + up * SURFACE_RAY_BIAS;']) assert.ok(gather.includes(arithmetic), arithmetic);
  assert.match(gather, /pointSkyPath\(origin, rd, -1\.0, true, firstRoot\)/);
});

test('resolve preserves shared phase-free integral and optical-depth F32 arithmetic', () => {
  const bake = createPhaseFactoredSkyBakeWGSL({ canonical, functionRange: selector.functionRange,
    selectStageModuleSource: selector.selectStageModuleSource });
  const expected = fn(bake, 'integratePhaseFreeAtmosphereSegmentAt')
    .replace('fn integratePhaseFreeAtmosphereSegmentAt(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool)',
      'fn pointSkyIntegral(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool, node: u32)')
    .replace('intersectGravityBody(origin + localUp * SURFACE_RAY_BIAS, rd)', 'pointSkyFirstResults[node]')
    .replace('opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)',
      'pointSkyOpticalDepth(samplePos, sunDir, atmosphereRadius, scaleHeight, pointSkyVolumeResults[node * 12u + u32(i)])');
  assert.equal(fn(stage('resolve').code, 'pointSkyIntegral'), expected);
  const optical = fn(canonical, 'opticalDepthToSun')
    .replace('fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32)',
      'fn pointSkyOpticalDepth(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32, blocked: f32)')
    .replace('  let up = normalize(pos - uBodyCenter());\n', '')
    .replace('  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);\n', '');
  assert.equal(fn(stage('resolve').code, 'pointSkyOpticalDepth'), optical);
  for (const name of ['atmosphereDensity', 'heightAboveGravityBody', 'intersectGravityBodyShellRange'])
    assert.equal(fn(stage('resolve').code, name), fn(canonical, name), name);
});

test('bounded count, tags, dimension and finite-poison guards precede output reads/writes', () => {
  const first = fn(stage('firstGather').code, stage('firstGather').entryPoint);
  assert.ok(first.indexOf('bodyQueryReady[node] = 0u;') < first.indexOf('bodyQueryAdmission.tag == 0u'));
  const volume = fn(stage('volumeGather').code, stage('volumeGather').entryPoint);
  const resolve = fn(stage('resolve').code, stage('resolve').entryPoint);
  for (const [entry, write] of [[volume, 'bodyQueries[slot].origin ='], [resolve, 'textureStore(']]) {
    for (const guard of ['pointSkyDimensions(size)', 'pointSkyFirstReady[node] != pointSkyFirstAdmission.tag',
      'abs(firstRoot) <= 3.402823466e38', 'arrayLength(&pointSkyFirstResults)', 'pointSkyFrameValid()']) {
      assert.ok(entry.indexOf(guard) >= 0 && entry.indexOf(guard) < entry.indexOf(write), guard);
    }
  }
  for (const guard of ['node >= count / 12u', 'bodyQueryAdmission.tag != pointSkyFirstAdmission.tag',
    'any(size != pointSkyFirstAdmission.viewport)', '!(pathInfo.y > 0.0001)']) assert.ok(volume.includes(guard), guard);
  for (const guard of ['node >= volumeCount / 12u', 'pointSkyVolumeReady[slot] != pointSkyVolumeAdmission.tag',
    'abs(pointSkyVolumeResults[slot]) <= 3.402823466e38', 'any(size != pointSkyVolumeAdmission.viewport)',
    'pointSkyVolumeAdmission.tag != pointSkyFirstAdmission.tag']) assert.ok(resolve.includes(guard), guard);
  assert.ok(resolve.indexOf('if (pathInfo.y > 0.0001)') < resolve.indexOf('pointSkyVolumeResults[slot]'));
  assert.match(resolve, /vec4f\(value, 1\.0\)/);
  assert.match(stage('resolve').code, /size\.x <= 65536u \/ max\(size\.y, 1u\)/);
});

test('full-relief source remains in shared root/scene helpers, never in non-root body traversal', () => {
  // Source assembly only: intentionally no monolithic compilation or GPU run.
  const full = h.manifest.buildRayPassWGSL(h.ray, 'indirect', { ...params, globalRelief: true });
  const result = buildPointSkyQueryGraph({ ...options, canonical: full });
  for (const s of result.stages) {
    if (s.resources['0:18']) assert.equal(s.resources['0:18'], 'relief');
    if (s.id.endsWith('Root')) assert.equal(fn(s.code, 'intersectGravityBody'), fn(full, 'intersectGravityBody'));
    else assert.doesNotMatch(s.code, /\bintersectGravityBody\s*\(/);
  }
  assert.ok(result.stages.some(s => s.resources['0:18'] === 'relief'));
});

test('unsupported inputs, namespace collisions and source-contract drift fail closed', () => {
  for (const bad of [undefined, {}, { ...options, sceneLayout: {} }, { ...options, selector: {} }])
    assert.throws(() => buildPointSkyQueryGraph(bad), TypeError);
  for (const extra of ['\nfn pointSkyAlien() {}', '\nstruct PointSkyConfig { x: f32 }',
    '\n@group(3) @binding(0) var<storage, read> q: array<f32>;',
    '\n@group(1) @binding(13) var<uniform> q: vec4f;'])
    assert.throws(() => buildPointSkyQueryGraph({ ...options, canonical: canonical + extra }), /collision/);
  const original = fn(canonical, 'integrateAtmosphereSegmentAt');
  for (const [before, after] of [
    ['let fi = (f32(i) + 0.5) / 12.0;', 'let fi = f32(i) / 12.0;'],
    ['let samplePos = origin + rd * (pathStart + path * fi);', 'let samplePos = uCamPos();'],
    ['let stepLen = path / 12.0;', 'let stepLen = path / 13.0;'],
    ['let scatterCoeff = betaR * phaseR + betaM * phaseM;', 'let scatterCoeff = betaR;'],
    ['intersectGravityBody(origin + localUp * SURFACE_RAY_BIAS, rd)', 'intersectGravityBody(origin, rd)'],
  ]) {
    assert.ok(original.includes(before));
    assert.throws(() => buildPointSkyQueryGraph({ ...options,
      canonical: canonical.replace(original, original.replace(before, after)) }));
  }
  assert.throws(() => buildPointSkyQueryGraph({ ...options,
    canonical: canonical.replace('let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);',
      'let blocked = intersectGravityBody(pos, sunDir);') }), /drift/);
  assert.throws(() => buildPointSkyQueryGraph({ ...options,
    sceneLayout: { entries: sceneLayout.entries.filter(e => e.binding !== 0) } }), /layout/);
});
