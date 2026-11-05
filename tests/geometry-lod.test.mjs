import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeometryLodPolicy } from '../engine/render/geometry-lod.mjs';

const levels = [{ id: 'full', errorMeters: 0, triangleCount: 10000 },
  { id: 'middle', errorMeters: .01, triangleCount: 2000 },
  { id: 'coarse', errorMeters: .1, triangleCount: 200 }];
const view = (z = 0, outputHeight = 1000) => ({ position: { x: 0, y: 0, z },
  forward: { x: 0, y: 0, z: 1 }, verticalFovDeg: 90, outputHeight, near: .1 });
const bounds = (z, x = 0, radius = 1) => ({ center: { x, y: 0, z }, radius });

test('LOD reduces complete mesh by projected error, respects all eyes and output resolution', () => {
  const policy = createGeometryLodPolicy(levels);
  assert.equal(policy.select({ bounds: bounds(2), views: [view()] }).id, 'full');
  assert.equal(policy.select({ bounds: bounds(20), views: [view()] }).id, 'middle');
  assert.equal(policy.select({ bounds: bounds(200), views: [view()] }).id, 'coarse');
  assert.equal(policy.select({ bounds: bounds(200), views: [view(), view(180)] }).id, 'middle');
  assert.equal(policy.select({ bounds: bounds(200), views: [view(0, 4000)] }).id, 'middle');
  assert.equal(policy.select({ bounds: bounds(20, 1000), views: [view()] }).id, 'full');
  for (const z of [-100, 0, 1.11]) assert.equal(policy.select({ bounds: bounds(z), views: [view()] }).id, 'full');
  assert.equal(policy.select({ bounds: bounds(1e6), views: [view()], maxErrorPixels: 0 }).id, 'full');
});

test('hysteresis coarsens conservatively and refines immediately, input descriptors are owned', () => {
  const input = structuredClone(levels), policy = createGeometryLodPolicy(input);
  input[2].errorMeters = 0; input[2].triangleCount = 1;
  const base = { bounds: bounds(110), views: [view()] };
  assert.equal(policy.select(base).id, 'coarse');
  assert.equal(policy.select({ ...base, previousId: 'middle' }).id, 'middle');
  assert.equal(policy.select({ ...base, previousId: 'coarse' }).id, 'coarse');
  assert.equal(policy.select({ bounds: bounds(20), views: [view()], previousId: 'coarse' }).id, 'middle');
  assert.ok(Object.isFrozen(policy.levels)); assert.ok(Object.isFrozen(policy.levels[0]));
  assert.ok(Object.isFrozen(policy.select(base)));
});

test('translation does not change projected error after world-double subtraction', () => {
  const policy = createGeometryLodPolicy(levels), a = policy.select({ bounds: bounds(200), views: [view()] });
  const offset = { x: 150e9, y: -6.3e6, z: 400e6 }, v = view();
  v.position = offset;
  const b = policy.select({ bounds: { center: { ...offset, z: offset.z + 200 }, radius: 1 }, views: [v] });
  assert.deepEqual(a, b);
});

test('reported projection bound encloses displaced points, including off-axis and depth motion', () => {
  const error = .1, policy = createGeometryLodPolicy([
    levels[0], { id: 'probe', errorMeters: error, triangleCount: 1 }]);
  let seed = 9123, witnessedNonzero = false;
  const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32);
  for (let i = 0; i < 3000; i++) {
    const center = { x: (rnd() - .5) * 100, y: (rnd() - .5) * 100, z: 15 + rnd() * 200 };
    const radius = 1 + rnd() * 3;
    const r = policy.select({ bounds: { center, radius }, views: [view()], maxErrorPixels: 64 });
    if (r.id !== 'probe') continue;
    const direction = [rnd() - .5, rnd() - .5, rnd() - .5], len = Math.hypot(...direction);
    const displacement = [rnd() - .5, rnd() - .5, rnd() - .5], dl = Math.hypot(...displacement);
    const p = [center.x, center.y, center.z].map((x, k) => x + direction[k] / len * radius);
    const q = p.map((x, k) => x + displacement[k] / dl * error);
    const actual = 500 * Math.hypot(p[0] / p[2] - q[0] / q[2], p[1] / p[2] - q[1] / q[2]);
    assert.ok(actual <= r.projectedErrorPixels, `${actual} > ${r.projectedErrorPixels}`);
    witnessedNonzero ||= actual > r.projectedErrorPixels * .5;
  }
  assert.ok(witnessedNonzero, 'an incorrectly halved bound must be distinguishable');
});

test('missing certificates, malformed levels/views and unsupported projection fail closed', () => {
  for (const bad of [[], [{ ...levels[0], errorMeters: .1 }], [levels[0], levels[0]],
    [levels[0], { ...levels[1], errorMeters: NaN }], [levels[0], { ...levels[1], triangleCount: 20000 }]])
    assert.throws(() => createGeometryLodPolicy(bad));
  const policy = createGeometryLodPolicy(levels), base = { bounds: bounds(200), views: [view()] };
  for (const patch of [{ views: [] }, { bounds: bounds(200, 0, -1) }, { maxErrorPixels: NaN },
    { coarsenMargin: 1 }, { previousId: 'absent' }, { views: [{ ...view(), verticalFovDeg: 180 }] },
    { views: [{ ...view(), forward: { x: 0, y: 0, z: 2 } }] }, { views: [{ ...view(), near: 0 }] }])
    assert.throws(() => policy.select({ ...base, ...patch }));
  assert.throws(() => createGeometryLodPolicy(new Array(3)), /dense/);
  assert.throws(() => createGeometryLodPolicy([levels[0], , levels[2]]), /dense/);
  assert.throws(() => policy.select({ ...base, views: new Array(2) }), /dense/);
});

test('positive subnormal projection cannot authorize zero-error simplification', () => {
  const policy = createGeometryLodPolicy([levels[0],
    { id: 'tiny', errorMeters: Number.MIN_VALUE, triangleCount: 1 }]);
  for (const z of [200, 1e100, 1e300]) {
    assert.equal(policy.select({ bounds: bounds(z), views: [view()], maxErrorPixels: 0 }).id, 'full');
    assert.equal(policy.select({ bounds: bounds(z), views: [view()] }).id, 'full');
  }
  const subnormalResult = createGeometryLodPolicy([levels[0],
    { id: 'tiny', errorMeters: 1e-300, triangleCount: 1 }]);
  assert.equal(subnormalResult.select({ bounds: bounds(4e7, 0, 0),
    views: [{ ...view(), outputHeight: 1, verticalFovDeg: 178 }] }).id, 'full');
});
