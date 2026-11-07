import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createPixelApertureDirect, createPixelApertureVisibility } from '../shaders/webgpu/aperture-pixel-transport.mjs';

const base = await loadRayTransport('glass'), h = withApertureLensState(base);
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: false,
  cloudTransport: false, primarySkyDeferred: false };
const range = base.window.EngineDirectTransportBuilder.functionRange;

test('lens-state factories are scoped and leave ordinary visibility/lighting untouched', () => {
  assert.notEqual(h.window, base.window); assert.equal(h.window.EngineRayPassManifest, h.manifest);
  assert.notEqual(h.window.EngineDirectTransportBuilder, base.window.EngineDirectTransportBuilder);
  for (const id of ['trace', 'direct', 'indirect', 'specular'])
    assert.equal(h.manifest.buildRayPassWGSL(h.ray, id, params), base.manifest.buildRayPassWGSL(base.ray, id, params));
  assert.equal(h.opticalLensStateABI.additionalTextureBytes, 0); assert.equal(h.opticalLensStateABI.quantizedBeforeTrace, true);
  assert.deepEqual(h.opticalLensStateABI.channels, [2, 3]);
});

test('primary quantizes before tracing and publishes the exact traced lens while retaining UV', () => {
  const source = createPixelApertureVisibility({ h, params });
  const entry = range(source, 'apertureVisibilityMain').text;
  assert.ok(entry.indexOf('let stateLens = apertureQuantizedStateLens') < entry.indexOf('traceScene(origin, direction)'));
  assert.match(entry, /proCameraPos\(baseUv, stateLens, opticalOn\)/);
  assert.match(entry, /proCameraRay\(baseUv, stateLens, opticalOn\)/);
  assert.match(entry, /textureStore\(gbufHit3, pixel, vec4f\(stateHit.uv, stateLens\)\)/);
  assert.match(source, /quantizeToF16\(lens\)/); assert.match(source, /quantizeToF16\(lens \* 0.9990234375\)/);
  assert.doesNotMatch(range(source, 'storePrimaryHit').text, /textureStore\(gbufHit3/);
  assert.ok(entry.indexOf('aperturePrimaryOrigin = origin') < entry.indexOf('traceScene(origin, direction)'));
  const differential = range(source, 'labSurfaceDifferentials').text;
  assert.match(differential, /pos - aperturePrimaryOrigin/);
  assert.equal(differential.replace('pos - aperturePrimaryOrigin', 'pos - uCamPos()'),
    range(h.ray.createRayBoxMaterialsWGSL(), 'labSurfaceDifferentials').text);
});

test('every Direct stage loads authoritative state after bounds and uses it for both ray and origin', () => {
  const graph = createPixelApertureDirect({ h, graph: h.manifest.buildDirectTransportWGSL(h.ray, params) });
  for (const source of Object.values(graph.files)) {
    const entry = range(source, 'directMain').text, load = entry.indexOf('let stateLens = textureLoad(gbufHit3, pixel).zw');
    assert.ok(load > entry.indexOf('u32(pixel.x) >= dims.x'));
    assert.ok(load < entry.indexOf('let camPos = apertureDirectCameraPos()'));
    assert.match(entry, /proCameraRay\(baseUv, apertureStateLens, apertureDirectOpticalOn\(\)\)/);
    assert.match(range(source, 'apertureDirectOpticalOn').text, /apertureStateLens/);
    assert.match(range(source, 'apertureDirectCameraPos').text, /apertureStateLens/);
    assert.equal(range(source, 'uCamPos').text, 'fn uCamPos() -> vec3f { return u.camPosFov.xyz; }');
    assert.match(entry, /!all\(stateLens >= vec2f\(-1.0\)\)/);
  }
});
