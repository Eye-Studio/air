import test from 'node:test';
import assert from 'node:assert/strict';
import { opticalFrameScene as scene, referenceLensPoints, cpuLensDirections, geometricHit, imageError } from '../tools/aperture-frame-reference.mjs';

test('independent optical reference exposes each sphere, finite floor and sky', () => {
  const seen = new Set();
  for (let y = 0; y < scene.height; y++) for (let x = 0; x < scene.width; x++) {
    const hit = geometricHit(x, y, [0, 0]); seen.add(hit.object);
    assert.ok(hit.object < 0 ? hit.distance === -1 : hit.distance > 0);
  }
  assert.deepEqual([...seen].sort(), [-1, 0, 1, 2, 3]);
});

test('reference lens points are independent F32 disc samples and rays are unit vectors', () => {
  const samples = referenceLensPoints(256); assert.deepEqual(samples, referenceLensPoints(256));
  for (const lens of samples) assert.ok(Math.hypot(...lens) < 1);
  const rays = cpuLensDirections(samples[17]);
  for (let i = 0; i < rays.length; i += 4) {
    assert.ok(Math.abs(Math.hypot(...rays.slice(i, i + 3)) - 1) < 1e-7);
    assert.equal(rays[i + 3], 0);
  }
  for (const count of [0, -1, 4097, 1.5]) assert.throws(() => referenceLensPoints(count), RangeError);
});

test('HDR image error ignores alpha but rejects nonfinite radiance and shape mismatch', () => {
  assert.deepEqual(imageError([1, 2, 3, NaN], [1, 2, 3, 7]), { mean: 0, p99: 0, maximum: 0 });
  assert.equal(imageError([2, 3, 4, 1], [1, 2, 3, 1]).mean, 1);
  assert.throws(() => imageError([NaN, 0, 0, 1], [0, 0, 0, 1]), /Nonfinite/);
  assert.throws(() => imageError([1], [1]), /shape/);
});
