import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';

const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false,
  primarySkyDeferred: false, lineLighting: true };
test('line profile uses all canonical optical roles and the same bounded continuation layout', () => {
  const graph = createApertureTransportGraph({ h, params, features: { reflections: true, glossy: true } });
  assert.deepEqual(graph.roles.map(r => r.id), ['direct', 'specular', 'glossy']);
  assert.deepEqual(graph.roles.map(r => r.graph.manifest.bytesPerPixel), [16, 384, 1120]);
  assert.ok(graph.primary.includes('lineLights'));
  for (const role of graph.roles) {
    assert.equal(Object.keys(role.graph.files).length, 5);
    assert.ok(Object.values(role.graph.files).some(code => code.includes('fn lineLightIrradiance(')), role.id);
    for (const code of Object.values(role.graph.files)) assert.match(code, /@group\(3\)\s*@binding\(1\)\s*var\s+\w+\s*:\s*texture_2d<u32>/);
  }
  assert.equal(graph.ordinaryAccepted, false);
});
test('unsupported world/water/deferred/media and implicit line policies still reject', () => {
  const features = { reflections: true, glossy: true };
  for (const key of ['worldGeometry', 'primaryWater', 'primarySkyDeferred', 'cloudTransport'])
    assert.throws(() => createApertureTransportGraph({ h, params: { ...params, [key]: true }, features }));
  for (const lineLighting of [undefined, null, 0, 1, 'true'])
    assert.throws(() => createApertureTransportGraph({ h, params: { ...params, lineLighting }, features }));
});
