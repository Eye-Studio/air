import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { compactDryGlossy } from '../shaders/webgpu/glossy-dry-compact.mjs';
import { createLensStateGlossy } from '../shaders/webgpu/aperture-lens-glossy.mjs';
import { adaptOpticalCameraStage } from '../shaders/webgpu/optical-stage-camera.mjs';

const h = await loadRayTransport('glossy'), range = h.builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
  cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
const build = p => h.manifest.buildGlossyTransportWGSL(h.ray, p);
for (const [name, extra] of [['Lab', {}], ['world', { worldGeometry: true }],
  ['overview', { worldGeometry: true, globalRelief: true, reliefSourceCapability: 'overview-v1' }]])
  test(`${name} stored-lens Glossy preserves five-stage lane ownership and nominal precision anchors`, () => {
    const p = { ...params, ...extra }, graph = build(p), before = JSON.stringify(graph);
    const compact = compactDryGlossy({ h, graph, params: p });
    const result = createLensStateGlossy({ h, graph, params: p });
    assert.equal(JSON.stringify(graph), before);
    assert.equal(result.manifest.bytesPerPixel, 1120);
    assert.equal(result.manifest.ordinaryAccepted, false);
    assert.deepEqual(result.manifest.dispatchWorkgroupsZ, { prepare: 1, center: 1, rays: 5, lighting: 6, compose: 1 });
    for (const [i, file] of result.manifest.stages.entries()) {
      const code = result.files[file], entry = range(code, 'glossyMain').text;
      const count = result.manifest.dispatchWorkgroupsZ[result.manifest.stageOrder[i]];
      assert.ok(entry.includes(`gid.z >= ${count}u`));
      const load = entry.indexOf('apertureStateLens = opticalStoredLens;');
      assert.ok(load > entry.indexOf('let opticalStoredLens'));
      assert.ok(load < entry.indexOf('let recordIndex'));
      assert.match(entry, /textureLoad\(gbufHit3, pixel\).zw/);
      assert.match(entry, /\.r & 1u\) == 0u/);
      assert.doesNotMatch(code, /aperturePixelLensAt|workgroupBarrier/);
      assert.match(code, /@group\(3\) @binding\(0\) var<uniform>/);
      for (const anchor of ['uCamPos', 'proCameraRay', 'intersectGlobalReliefDistance', 'globalReliefDirection'])
        if (new RegExp(`\\bfn\\s+${anchor}\\s*\\(`).test(compact.files[file]))
          assert.equal(range(code, anchor).text, range(compact.files[file], anchor).text);
      if (code.includes('fn labSurfaceDifferentials(')) assert.equal(
        range(code, 'labSurfaceDifferentials').text.replace('pos - apertureStateCameraPos()', 'pos - uCamPos()'),
        range(h.ray.createRayBoxMaterialsWGSL(), 'labSurfaceDifferentials').text);
    }
    result.manifest.tileABI.fields[0] = 'changed';
    assert.notEqual(graph.manifest.tileABI.fields[0], 'changed');
  });

test('wet, deferred, cloud and canonical-source drift fail closed', () => {
  const graph = build(params);
  for (const p of [undefined, { ...params, primaryWater: true }, { ...params, primarySkyDeferred: true }])
    assert.throws(() => createLensStateGlossy({ h, graph, params: p }));
  const cloudy = { ...params, cloudTransport: true };
  assert.throws(() => createLensStateGlossy({ h, graph: build(cloudy), params: cloudy }), /Unaudited camera-origin/);
  const bad = structuredClone(graph); bad.files['glossy-prepare.wgsl'] += '\n// drift';
  assert.throws(() => createLensStateGlossy({ h, graph: bad, params }));
});

test('common stage helper rejects invalid lanes, foreign entries and repeated specialization', () => {
  const source = build(params).files['glossy-prepare.wgsl'];
  for (const laneCount of [0, 13, 1.5]) assert.throws(() => adaptOpticalCameraStage({ h, source, params,
    entryPoint: 'glossyMain', laneCount }));
  assert.throws(() => adaptOpticalCameraStage({ h, source, params, entryPoint: 'main', laneCount: 1 }));
  const code = adaptOpticalCameraStage({ h, source, params, entryPoint: 'glossyMain', laneCount: 1 });
  assert.throws(() => adaptOpticalCameraStage({ h, source: code, params, entryPoint: 'glossyMain', laneCount: 1 }));
});
