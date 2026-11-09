import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildPointSkyQueryGraph } from '../shaders/webgpu/point-sky-query-graph.mjs';
import { buildDiagnosticPointSkyRayGraph } from '../shaders/webgpu/point-sky-ray-query-graph.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';

const archivedPaths = ['point-sky-query-graph.mjs', 'phase-factored-sky-field.mjs', 'diffuse-sky-field.mjs'];
const archive = await Promise.all(archivedPaths.map(p => readFile(new URL('../shaders/webgpu/' + p, import.meta.url))));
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
const baseline = buildPointSkyQueryGraph(options);
const graph = buildDiagnosticPointSkyRayGraph(options);
const ids = ['firstGather', 'volumeGather', 'resolve'];
const stage = (g, id) => g.stages.find(s => s.id === id);
const fn = (s, name) => selector.functionRange(s, name).text;
const entry = s => fn(s.code, s.entryPoint);

test('diagnostic wrapper preserves the actual five-stage graph and byte-identical root modules', () => {
  assert.deepEqual(graph.manifest.order, baseline.manifest.order);
  for (const key of ['dependencies', 'slotsPerNode', 'workgroupSize', 'maxNodes', 'dispatch', 'rootPipelineReuse'])
    assert.deepEqual(graph.manifest[key], baseline.manifest[key], key);
  const root = buildBodyQueryStage(canonical, selector, [sceneLayout, { entries: [] }, { entries: [] }], { readiness: true });
  for (const id of ['firstRoot', 'volumeRoot']) {
    assert.deepEqual(stage(graph, id), stage(baseline, id));
    assert.equal(stage(graph, id).code, root.code);
    assert.deepEqual(stage(graph, id).bindGroups, root.bindGroups);
    assert.equal(fn(stage(graph, id).code, 'intersectGravityBody'), fn(canonical, 'intersectGravityBody'));
  }
  assert.equal(graph.manifest.maxNodes, 65536);
  assert.deepEqual(graph.manifest.resources.output, baseline.manifest.resources.output);
  assert.equal(stage(graph, 'resolve').bindGroups[1].entries.find(e => e.binding === 12).storageTexture.format, 'rgba32float');
});

test('all three actual entry points use per-node origin and the same shader-normalized direction', () => {
  let sharedRead;
  for (const id of ids) {
    const s = stage(graph, id), code = entry(s);
    assert.match(s.code, /struct DiagnosticPointSkyRay \{ origin: vec4f, direction: vec4f, \}/);
    assert.match(s.code, /@group\(1\) @binding\(14\) var<storage, read> inputRays: array<DiagnosticPointSkyRay>;/);
    assert.equal(code.split('let inputRay = inputRays[node];').length, 2);
    assert.match(code, /let origin = inputRay.origin.xyz;/);
    assert.match(code, /let inputDirection = inputRay.direction.xyz;/);
    assert.match(code, /let rd = normalize\(inputDirection \/ directionScale\);/);
    assert.doesNotMatch(code, /diffuseSkyFieldDirection\(|let origin = pointSkyConfig.origin.xyz/);
    const read = code.slice(code.indexOf('  if (node >= arrayLength(&inputRays))'),
      code.indexOf('  let rd = normalize(inputDirection / directionScale);') + '  let rd = normalize(inputDirection / directionScale);'.length);
    sharedRead ??= read;
    assert.equal(read, sharedRead);
    assert.doesNotMatch(s.code, /\bintersectGravityBody\s*\(/);
    assert.equal(fn(s.code, 'pointSkyFrameValid'), fn(stage(baseline, id).code, 'pointSkyFrameValid'));
  }
  assert.match(entry(stage(graph, 'firstGather')), /origin \+ localUp \* SURFACE_RAY_BIAS/);
  for (const id of ['volumeGather', 'resolve'])
    assert.match(entry(stage(graph, id)), /pointSkyPath\(origin, rd, -1.0, true, firstRoot\)/);
  assert.match(entry(stage(graph, 'volumeGather')), /let samplePos = origin \+ rd \* \(pathStart \+ path \* fi\);/);
  assert.match(entry(stage(graph, 'resolve')), /pointSkyIntegral\(origin, rd, -1.0, true, node\)/);
  for (const [id, names] of [['volumeGather', ['pointSkyPath']],
    ['resolve', ['pointSkyPath', 'pointSkyIntegral', 'pointSkyOpticalDepth', 'atmosphereDensity']]])
    for (const name of names) assert.equal(fn(stage(graph, id).code, name), fn(stage(baseline, id).code, name));
});

test('missing/out-of-bounds, zero and nonfinite ray source guards precede reads and writes', () => {
  for (const id of ids) {
    const s = stage(graph, id), code = entry(s);
    const read = code.indexOf('inputRays[node]');
    const bound = code.indexOf('if (node >= arrayLength(&inputRays)) { return; }');
    assert.ok(bound >= 0 && bound < read, id);
    const write = code.indexOf(id === 'firstGather' ? 'bodyQueries[node].origin ='
      : id === 'volumeGather' ? 'bodyQueries[slot].origin =' : 'textureStore(');
    for (const guard of ['!pointSkyFinite(origin) || !pointSkyFinite(inputDirection)',
      'if (!(directionScale > 0.0)) { return; }', 'pointSkyFrameValid()', 'pointSkyDimensions(size)'])
      assert.ok(code.indexOf(guard) >= 0 && code.indexOf(guard) < write, `${id}: ${guard}`);
    assert.match(s.code, /size.x <= 65536u \/ max\(size.y, 1u\)/);
    const oldEntry = entry(stage(baseline, id));
    for (const line of oldEntry.split('\n').filter(line => /return;|= 0u;|Ready\[|abs\(firstRoot\)|abs\(pointSkyVolumeResults/.test(line)))
      assert.ok(code.includes(line), `${id} preserves ${line}`);
    if (id !== 'resolve') {
      const clear = code.indexOf(id === 'firstGather' ? 'bodyQueryReady[node] = 0u;' : 'bodyQueryReady[node * 12u + j] = 0u;');
      assert.ok(clear >= 0 && clear < bound, 'rejected input still clears request tags');
    }
  }
  assert.match(entry(stage(graph, 'resolve')), /vec4f\(value, 1.0\)/);
});

test('cloned ABI and manifest map binding 14 only to immutable diagnosticRays', () => {
  const rays = graph.manifest.resources.diagnosticRays;
  assert.equal(rays.immutable, true);
  assert.equal(rays.stride, 32);
  assert.equal(rays.originOffset, 0);
  assert.equal(rays.directionOffset, 16);
  assert.deepEqual(rays.fields, { origin: 'vec4f', direction: 'vec4f' });
  assert.equal(graph.manifest.diagnosticOnly, true);
  assert.equal(graph.manifest.productionReuseCompatible, false);
  assert.match(graph.manifest.hostRequirements.join('\n'), /do not use the production point-sky reuse owner/);
  assert.deepEqual(graph.manifest.resources.config, baseline.manifest.resources.config);
  for (const s of graph.stages) {
    const bindings = s.bindGroups.flatMap((g, i) => g.entries.map(e => `${i}:${e.binding}`));
    assert.deepEqual(Object.keys(s.resources).sort(), bindings.sort());
    assert.deepEqual(graph.manifest.stageBindings[s.id].map(e => `${e.group}:${e.binding}`).sort(), bindings);
    for (const role of Object.values(s.resources)) assert.ok(graph.manifest.resources[role], role);
    if (ids.includes(s.id)) {
      assert.deepEqual(s.bindGroups[1].entries.find(e => e.binding === 14), {
        binding: 14, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 },
      });
      assert.equal(s.resources['1:14'], 'diagnosticRays');
      assert.deepEqual(graph.manifest.stageBindings[s.id].find(e => e.binding === 14),
        { group: 1, binding: 14, resource: 'diagnosticRays' });
    } else assert.equal(s.resources['1:14'], undefined);
  }
  const saved = structuredClone(baseline);
  const layout = structuredClone(sceneLayout);
  const fresh = buildDiagnosticPointSkyRayGraph({ ...options, sceneLayout: sceneLayout.entries });
  assert.deepEqual(fresh, graph);
  fresh.stages[0].bindGroups[0].entries[0].buffer.minBindingSize = 1;
  fresh.manifest.resources.config.fields.origin = 99;
  assert.deepEqual(buildPointSkyQueryGraph(options), saved);
  assert.deepEqual(sceneLayout, layout);
});

test('namespace/binding collisions, malformed inputs and generated-source drift fail closed', () => {
  for (const bad of [undefined, {}, { ...options, selector: {} }, { ...options, sceneLayout: {} }])
    assert.throws(() => buildDiagnosticPointSkyRayGraph(bad), TypeError);
  for (const extra of ['\nstruct DiagnosticPointSkyRay { x: f32 }', '\nfn inputRays() {}',
    '\nfn inputRay() {}', '\nfn inputDirection() {}', '\nfn directionScale() {}',
    '\n@group(1) @binding(14) var<storage, read> alien: array<f32>;',
    '\n@binding ( 14 ) @group ( 1 ) var<storage, read> alien: array<f32>;',
    '\n@group ( 1 ) /* gap */ @binding ( 14 ) var<storage, read> alien: array<f32>;'])
    assert.throws(() => buildDiagnosticPointSkyRayGraph({ ...options, canonical: canonical + extra }), /Diagnostic point sky namespace\/binding collision/);
  assert.doesNotThrow(() => buildDiagnosticPointSkyRayGraph({ ...options,
    canonical: canonical + '\n// inputRays DiagnosticPointSkyRay inputDirection directionScale\n' }));
  // The archived bake builder scans raw binding text, even in comments.
  const bindingComment = { ...options, canonical: canonical + '\n// @group(1) @binding(14)\n' };
  assert.throws(() => buildPointSkyQueryGraph(bindingComment), /Unexpected bake group1 binding: 14/);
  assert.throws(() => buildDiagnosticPointSkyRayGraph(bindingComment), /Unexpected bake group1 binding: 14/);
  for (const id of ids) {
    const driftSelector = { ...selector, selectStageModuleSource(...args) {
      const code = selector.selectStageModuleSource(...args);
      return args[1] === stage(graph, id).entryPoint
        ? code.replace('let origin = pointSkyConfig.origin.xyz;', 'let origin = pointSkyConfig.origin.xyz + vec3f(0.0);') : code;
    } };
    assert.throws(() => buildDiagnosticPointSkyRayGraph({ ...options, selector: driftSelector }), /Diagnostic point sky source drift/);
  }
});

test('full-relief diagnostic keeps actual canonical roots and archive/default sources unchanged', async () => {
  const full = h.manifest.buildRayPassWGSL(h.ray, 'indirect', { ...params, globalRelief: true });
  const result = buildDiagnosticPointSkyRayGraph({ ...options, canonical: full });
  for (const id of ['firstRoot', 'volumeRoot'])
    assert.equal(fn(stage(result, id).code, 'intersectGravityBody'), fn(full, 'intersectGravityBody'));
  assert.deepEqual(buildPointSkyQueryGraph(options), baseline);
  for (let i = 0; i < archivedPaths.length; i++)
    assert.deepEqual(await readFile(new URL('../shaders/webgpu/' + archivedPaths[i], import.meta.url)), archive[i]);
});
