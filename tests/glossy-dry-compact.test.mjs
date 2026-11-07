import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { compactDryGlossy } from '../shaders/webgpu/glossy-dry-compact.mjs';

const h = await loadRayTransport('glossy'), range = h.builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
  cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
const build = p => h.manifest.buildGlossyTransportWGSL(h.ray, p);
const unmap = code => code.replaceAll('GlossyDryPixel', 'GlossyContinuationPixel')
  .replaceAll('GlossyDrySample', 'GlossyContinuationSample');

for (const [name, extra] of [['Lab', {}], ['overview', { worldGeometry: true, globalRelief: true, reliefSourceCapability: 'overview-v1' }]])
  test(`${name} five-stage layout derives exact 144B samples/1120B pixels without input mutation`, () => {
    const p = { ...params, ...extra }, graph = build(p), before = JSON.stringify(graph);
    const result = compactDryGlossy({ h, graph, params: p }), m = result.manifest;
    assert.equal(JSON.stringify(graph), before); assert.equal(JSON.stringify(build(p)), before);
    assert.equal(m.bytesPerPixel, 1120); assert.equal(m.recordType, 'GlossyDryPixel');
    assert.equal(m.layouts.GlossyDrySample.stride, 144);
    assert.deepEqual(m.layouts.GlossyDrySample.members.map(v => [v.name, v.offset]),
      [['hit', 0], ['sampleDir', 96], ['useApprox', 108], ['baseWeight', 112], ['color', 128]]);
    assert.deepEqual(m.layouts.GlossyStageBase, structuredClone(graph.manifest.layouts.GlossyStageBase));
    assert.equal(m.layouts.GlossyStageBase.stride, 224);
    assert.deepEqual(m.layouts.GlossyDryPixel.members.slice(-2).map(v => [v.name, v.offset]), [['base', 32], ['samples', 256]]);
    assert.deepEqual(m.dispatchWorkgroupsZ, { prepare: 1, center: 1, rays: 5, lighting: 6, compose: 1 });
    assert.deepEqual(m.stageOrder, ['prepare', 'center', 'rays', 'lighting', 'compose']);
    assert.deepEqual(m.tileABI, structuredClone(graph.manifest.tileABI)); assert.equal(m.binding.group, 2); assert.equal(m.binding.binding, 0);
    assert.equal(m.primaryWater, false); assert.equal(m.diagnosticOnly, true);
    for (const key of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(m[key], false);
    assert.equal(result.helpersWGSL, undefined); assert.equal(result.files['glossy-expand.wgsl'], undefined);
    for (const [file, code] of Object.entries(result.files)) {
      assert.doesNotMatch(code, /GlossyContinuationSample|GlossyContinuationPixel|array<GlossyContinuationLeaf/);
      assert.doesNotMatch(code, /\.leaves\[|sample\.waterMode|sample\.rayCount|sample\.fresnel/);
      assert.match(code, /@group\(2\) @binding\(0\) var<storage,/);
      if (file.endsWith('compose.wgsl')) assert.match(code, /var<storage, read> glossyStageRecords/);
    }
    result.manifest.tileABI.fields[0] = 'changed'; assert.equal(graph.manifest.tileABI.fields[0], 'localOriginX');
  });

test('prepare/center/rays/compose entries retain exact source arithmetic and guards', () => {
  const graph = build(params), compact = compactDryGlossy({ h, graph, params });
  for (const phase of ['prepare', 'center', 'rays', 'compose']) {
    const name = `glossy-${phase}.wgsl`;
    assert.equal(unmap(range(compact.files[name], 'glossyMain').text), range(graph.files[name], 'glossyMain').text);
  }
  for (const phase of ['center', 'rays']) {
    const name = `glossy-${phase}.wgsl`, trace = range(graph.files[name], 'glossyTraceSample').text;
    assert.equal(unmap(range(compact.files[name], 'glossyTraceSample').text), trace.replace('  sample.rayCount = 1.0;\n', ''));
  }
  const compose = compact.files['glossy-compose.wgsl'], oldCompose = graph.files['glossy-compose.wgsl'];
  for (const name of ['glossyStageBlurColor', 'glossyStageMix'])
    assert.equal(unmap(range(compose, name).text), range(oldCompose, name).text);
  assert.equal(range(compose, 'glossySampleReflectionColor').text,
    `fn glossySampleReflectionColor(origin: vec3f, sample: GlossyDrySample) -> vec3f {
  var color = sample.color;
  color = attenuatePrimaryWater(origin, sample.hit, color);
  return color;
}`);
});

test('dry lighting reconstructs exactly the canonical opaque leaf and keeps shade function unchanged', () => {
  const graph = build(params), compact = compactDryGlossy({ h, graph, params });
  const oldCode = graph.files['glossy-lighting.wgsl'], code = compact.files['glossy-lighting.wgsl'];
  assert.equal(range(code, 'glossyLightLeaf').text, range(oldCode, 'glossyLightLeaf').text);
  const entry = range(code, 'glossyMain').text;
  assert.match(entry, /gid.z >= 6u/); assert.doesNotMatch(entry, /gid.z \/ 2u|gid.z % 2u|terminal/);
  assert.match(entry, /gid.z >= u32\(glossyStageRecords\[recordIndex\].rayCount\)/);
  const fields = { ro: 'origin', rd: 'sample.sampleDir', hit: 'sample.hit', useShaded: 'u.flags1.z',
    useApprox: 'sample.useApprox', inWater: '0.0', waterPath: '0.0', status: 'f32(WATER_SEC_OPAQUE)', weight: '1.0' };
  for (const [key, value] of Object.entries(fields)) assert.ok(entry.includes(`leaf.${key} = ${value};`));
  assert.match(entry, /samples\[gid.z\]\.color = glossyLightLeaf\(leaf, false\)/);
  assert.ok(entry.indexOf('recordIndex >= arrayLength') < entry.indexOf('let sample ='));
  assert.ok(entry.indexOf('base.applyReflection < 0.5') < entry.indexOf('let sample ='));
  assert.equal((entry.match(/glossyStageRecords\[recordIndex\].* = /g) ?? []).length, 1);
});

test('every retained non-target reachable function is byte-identical modulo dry type names', () => {
  const graph = build(params), compact = compactDryGlossy({ h, graph, params });
  const changed = new Set(['glossyMain', 'glossyTraceSample', 'glossySampleReflectionColor']);
  for (const [file, code] of Object.entries(compact.files))
    for (const match of code.matchAll(/\bfn\s+(\w+)\s*\(/g)) if (!changed.has(match[1]))
      assert.equal(unmap(range(code, match[1]).text), range(graph.files[file], match[1]).text, `${file}:${match[1]}`);
});

test('wet/ABI/source/helper drift and already compact graphs fail closed', () => {
  const graph = build(params);
  for (const p of [undefined, { ...params, primaryWater: true }])
    assert.throws(() => compactDryGlossy({ h, graph, params: p }), /primaryWater/);
  for (const mutate of [g => { g.manifest.bytesPerPixel = 5343; }, g => { g.manifest.tileABI.binding = 2; },
    g => { g.manifest.dispatchWorkgroupsZ.rays = 1; }, g => { g.files['glossy-center.wgsl'] += '\n// drift'; },
    g => { delete g.files['glossy-expand.wgsl']; }]) {
    const bad = structuredClone(graph); mutate(bad);
    assert.throws(() => compactDryGlossy({ h, graph: bad, params }));
  }
  assert.throws(() => compactDryGlossy({ h, graph: compactDryGlossy({ h, graph, params }), params }));
});
