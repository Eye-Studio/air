import test from 'node:test';
import assert from 'node:assert/strict';
import { partitionStaticSurfaceRay as partition } from '../engine/render/static-surface-ray-domain.mjs';
const domain = { center: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], halfExtents: [2, 3, 4] };
const ray = overrides => ({ origin: [-10, 0, 0], direction: [1, 0, 0], minimum: .001, maximum: 20, domain, ...overrides });

test('finite routing preserves scalar segments before and after local tile', () => {
  const result = partition(ray());
  assert.deepEqual(result.inside, [8, 12]);
  assert.deepEqual(result.outside, [[.001, 8], [12, 20]]);
  assert.equal(result.scalarReplacementCertified, false);
  assert.deepEqual(partition(ray({ origin: [0, 0, 0] })).outside, [[2, 20]]);
  assert.deepEqual(partition(ray({ maximum: 5 })).outside, [[.001, 5]]);
});

test('rotated query frame and small nonzero ray component are not treated as parallel', () => {
  const rotated = { center: [100, 200, 300], axes: [[0, 0, -1], [0, 1, 0], [1, 0, 0]], halfExtents: [2, 3, 4] };
  assert.deepEqual(partition(ray({ origin: [100, 200, 310], direction: [0, 0, -1], domain: rotated })).inside, [8, 12]);
  const tiny = partition(ray({ origin: [-3, 0, 0], direction: [1e-21, 1, 0], maximum: 1e22,
    domain: { ...domain, halfExtents: [2, 1e22, 4] } }));
  assert.ok(tiny.inside && tiny.inside[0] > 9e20);
});

test('tangent contact does not remove any fallback interval', () => {
  const d = Math.SQRT1_2;
  const result = partition(ray({ origin: [-3, 2, 0], direction: [d, d, 0] }));
  assert.equal(result.inside, null); assert.equal(result.tangent, true);
  assert.deepEqual(result.outside, [[.001, 20]]);
});

test('invalid frames and unnormalized rays fail explicitly', () => {
  for (const args of [{ direction: [0, 0, 0] }, { maximum: Infinity }, { origin: [NaN, 0, 0] },
    { domain: { ...domain, axes: [[2, 0, 0], [0, 1, 0], [0, 0, 1]] } }]) assert.throws(() => partition(ray(args)));
});
