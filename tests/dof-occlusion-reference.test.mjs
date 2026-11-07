import test from 'node:test';
import assert from 'node:assert/strict';
import { scene, cameraRay, traceRay, renderReference } from '../tools/dof-occlusion-reference.mjs';

test('geometric oracle rays meet at the spherical focus surface', () => {
  for (const [x, y] of [[0, 0], [96, 64], [191, 127]]) {
    const center = cameraRay(x, y, [0, 0]);
    const target = center.direction.map(v => v * scene.focusDistance);
    for (const lens of [[1, 0], [0, 1], [-.3, .6]]) {
      const ray = cameraRay(x, y, lens), t = Math.hypot(...target.map((v, i) => v - ray.origin[i]));
      ray.direction.forEach((v, i) => assert.ok(Math.abs(ray.origin[i] + v * t - target[i]) < 1e-12));
    }
  }
});

test('nearest positive sphere hit hides the sphere behind it', () => {
  const config = { spheres: [
    { center: [0, 0, 2], radius: .5, color: [1, 0, 0] },
    { center: [0, 0, 4], radius: 1, color: [0, 1, 0] },
  ] };
  const hit = traceRay([0, 0, 0], [0, 0, 1], config);
  assert.equal(hit.object, 0); assert.equal(hit.distance, 1.5);
});

test('zero-aperture reference is sharp, while real aperture changes visibility', () => {
  const config = { ...scene, width: 24, height: 16, apertureDiameter: 0 };
  const off = renderReference({ config, samples: 16 });
  off.sharp.forEach((v, i) => assert.ok(Math.abs(v - off.reference[i]) < 2e-7));
  const on = renderReference({ config: { ...config, apertureDiameter: .5 }, samples: 32 });
  assert.ok(on.reference.some((v, i) => Math.abs(v - on.sharp[i]) > .05));
  assert.ok(on.reference.every(Number.isFinite));
  assert.equal(new Set(on.objects).size, scene.spheres.length + 2);
});
