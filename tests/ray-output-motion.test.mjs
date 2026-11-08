import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withRayPrimaryGBuffer } from '../shaders/webgpu/ray-primary-gbuffer.mjs';
import { createRayOutputMotionWGSL } from '../shaders/webgpu/ray-output-motion.mjs';

const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: true };
test('ray final/focus passes borrow actual motion and preserve canonical radiance/history bodies', async () => {
  const h = withRayPrimaryGBuffer(await loadRayTransport('glass'));
  for (const pass of ['focusMetadata', 'outputResolved', 'outputResolvedReactive']) {
    const original = h.manifest.buildRayPassWGSL(h.ray, pass, params), source = createRayOutputMotionWGSL({ h, params, pass });
    const oldFocus = h.builder.functionRange(original, 'proStoreFocus').text;
    assert.equal(h.builder.functionRange(source, 'proStoreFocus').text,
      oldFocus.replace('textureLoad(gbufHit2, pixel).xy', 'textureLoad(rayOutputMotion, pixel, 0).xy'));
    for (const name of (pass === 'focusMetadata' ? ['thinLensCocRadius', 'proCocPixels'] : ['proOutputRadiance', 'proHistoryEligibility', 'finishOptics']))
      assert.equal(h.builder.functionRange(source, name).text, h.builder.functionRange(original, name).text);
    assert.match(source, /@group\(2\) @binding\(0\) var rayOutputMotion/);
  }
});
test('unsupported output, world, water or unowned bindings fail closed', async () => {
  const h = await loadRayTransport('glass');
  for (const pass of ['outputDof', 'output', '', undefined, 'constructor']) assert.throws(() => createRayOutputMotionWGSL({ h, params, pass }));
  for (const key of ['worldGeometry', 'primaryWater', 'cloudTransport', 'primarySkyDeferred'])
    assert.throws(() => createRayOutputMotionWGSL({ h, params: { ...params, [key]: true }, pass: 'focusMetadata' }));
  const occupied = { ...h, manifest: { ...h.manifest,
    buildRayPassWGSL: (...args) => '@group(2) @binding(0) var otherMotion:texture_2d<f32>;\n' + h.manifest.buildRayPassWGSL(...args) } };
  assert.throws(() => createRayOutputMotionWGSL({ h: occupied, params, pass: 'focusMetadata' }), /binding collision/);
});
