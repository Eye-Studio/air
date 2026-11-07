import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createPixelApertureDirect, createPixelApertureVisibility, specializeAperturePixelSource } from '../shaders/webgpu/aperture-pixel-transport.mjs';

const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: false,
  cloudTransport: false, primarySkyDeferred: false };
const h = await loadRayTransport('glass');

test('pixel aperture specialization preserves the canonical graph and initializes private lens before camera reads', () => {
  const graph = h.manifest.buildDirectTransportWGSL(h.ray, params), before = JSON.stringify(graph);
  const sampled = createPixelApertureDirect({ h, graph });
  assert.equal(JSON.stringify(graph), before); assert.equal(Object.keys(sampled.files).length, 5);
  assert.equal(sampled.manifest.apertureSampleABI.type, 'vec4u');
  for (const code of Object.values(sampled.files)) {
    assert.match(code, /@group\(3\) @binding\(0\) var<uniform> apertureSequence: vec4u;/);
    assert.match(code, /var<private> apertureSample: vec4f;/);
    assert.doesNotMatch(code, /var<uniform> apertureSample:/);
    const entry = h.window.EngineDirectTransportBuilder.functionRange(code, 'directMain').text;
    const set = entry.indexOf('apertureSample = vec4f(aperturePixelLensAt(glassTile.origin + gid.xy, apertureSequence)');
    assert.ok(set >= 0); assert.ok(entry.indexOf('aperturePixelSequenceValid') < set);
    assert.ok(set < entry.indexOf('apertureDirectSelected(gid)'));
    assert.ok(set < entry.indexOf('let camPos = apertureDirectCameraPos()'));
    assert.match(entry, /proCameraRay\(baseUv, apertureSample.xy, apertureDirectOpticalOn\(\)\)/);
  }
  assert.equal(JSON.stringify(h.manifest.buildDirectTransportWGSL(h.ray, params)), before);
});

test('visibility uses identical pixel-local lens law and rejects old/wet/deferred contracts', () => {
  const code = createPixelApertureVisibility({ h, params });
  const entry = h.window.EngineDirectTransportBuilder.functionRange(code, 'apertureVisibilityMain').text;
  assert.match(code, /@group\(2\) @binding\(0\) var<uniform> apertureSequence: vec4u;/);
  assert.ok(entry.indexOf('aperturePixelLensAt(gid.xy, apertureSequence)') < entry.indexOf('traceScene(origin, direction)'));
  assert.match(entry, /proCameraPos\(baseUv, apertureSample.xy, opticalOn\)/);
  assert.match(entry, /proCameraRay\(baseUv, apertureSample.xy, opticalOn\)/);
  assert.throws(() => specializeAperturePixelSource({ source: '', entryPoint: 'missing', group: 2, localPixel: 'gid.xy', h }), /contract/);
  for (const overrides of [{ primaryWater: true }, { primarySkyDeferred: true, worldGeometry: true }]) {
    const graph = h.manifest.buildDirectTransportWGSL(h.ray, { ...params, ...overrides });
    assert.throws(() => createPixelApertureDirect({ h, graph }), /dry compact/);
  }
});
