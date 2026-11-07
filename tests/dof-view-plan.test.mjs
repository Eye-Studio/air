import test from 'node:test';
import assert from 'node:assert/strict';
import { planDofView } from '../engine/render/dof-view-plan.mjs';
import { packDofPrefilterFrame } from '../engine/render/dof-prefilter-frame.mjs';
import { packDofGatherFrame } from '../engine/render/dof-gather-frame.mjs';

const input = () => ({ sourceSize: [258, 81], inputRect: [129, 0, 129, 81], mode: 2,
  seed: 123, apertureDiameter: 0.06, focusDistance: 6, fovScale: Math.tan(Math.PI / 3) });

test('odd stereo view has independent zero-origin targets and exact shared packet bytes', () => {
  const value = input(), p = planDofView(value);
  assert.deepEqual(p.size, [65, 41]);
  assert.deepEqual(p.mipSizes, [[65, 41], [32, 20], [16, 10], [8, 5], [4, 2], [2, 1]]);
  assert.equal(p.frameBytes.byteLength, 48); assert.equal(p.gatherBytes.byteLength, 16);
  assert.deepEqual(p.frameBytes, packDofPrefilterFrame({ ...value, targetSize: [65, 41],
    outputRect: [0, 0, 65, 41], renderHeight: 81 }));
  assert.deepEqual(p.gatherBytes, packDofGatherFrame({ size: [65, 41], mode: 2, seed: 123 }));
  assert.deepEqual([...new Uint32Array(p.frameBytes.buffer, 0, 8)], [129, 0, 129, 81, 0, 0, 65, 41]);
  assert.equal(new Float32Array(p.frameBytes.buffer, 32, 4)[3], 81);
  assert.equal(p.textureBytes, 8 * (4 * (2665 + 640 + 160 + 40 + 8 + 2) + 2 * 2665));
  assert.equal(p.uniformBytes, 64);
  assert.deepEqual(planDofView({ ...value, inputRect: [0, 0, 129, 81] }).size, p.size);
});

test('small, degenerate and large mip chains stop at 1x1 or six total levels', () => {
  for (const [sourceSize, mipSizes] of [
    [[1, 1], [[1, 1]]], [[1, 9], [[1, 5], [1, 2], [1, 1]]],
    [[9, 1], [[5, 1], [2, 1], [1, 1]]], [[5, 3], [[3, 2], [1, 1]]],
  ]) {
    const p = planDofView({ ...input(), sourceSize, inputRect: [0, 0, ...sourceSize] });
    assert.deepEqual(p.mipSizes, mipSizes);
    assert.equal(p.textureBytes, 32 * mipSizes.reduce((s, [w, h]) => s + w * h, 0) + 16 * p.size[0] * p.size[1]);
  }
  const p = planDofView({ ...input(), sourceSize: [65535, 65535], inputRect: [0, 0, 65535, 65535] });
  assert.equal(p.mipSizes.length, 6); assert.deepEqual(p.mipSizes.at(-1), [1024, 1024]);
  assert.ok(Number.isSafeInteger(p.textureBytes));
});

test('plans snapshot mutable inputs and return fresh nonaliased uniform packets', () => {
  const value = input(), a = planDofView(value), b = planDofView(value);
  value.sourceSize.fill(1); value.inputRect.fill(0);
  assert.deepEqual(a.size, [65, 41]);
  assert.equal(new Uint32Array(a.frameBytes.buffer)[0], 129);
  assert.notEqual(a.frameBytes.buffer, a.gatherBytes.buffer);
  assert.notEqual(a.frameBytes.buffer, b.frameBytes.buffer);
  assert.notEqual(a.gatherBytes.buffer, b.gatherBytes.buffer);
  a.frameBytes.fill(0); a.gatherBytes.fill(0);
  assert.equal(new Uint32Array(b.frameBytes.buffer)[0], 129);
  assert.equal(new Uint32Array(b.gatherBytes.buffer)[0], 65);
  assert.ok(Object.isFrozen(a)); assert.ok(Object.isFrozen(a.size)); assert.ok(Object.isFrozen(a.mipSizes));
  assert.ok(a.mipSizes.every(Object.isFrozen));
});

test('invalid source bounds, optics, modes, seeds and sparse inputs fail before resource creation', () => {
  for (const more of [{ sourceSize: [65536, 81] }, { sourceSize: [0, 81] }, { sourceSize: [2.5, 81] },
    { sourceSize: Array(2) }, { inputRect: Array(4) }, { inputRect: [129, 0, 130, 81] },
    { inputRect: [-1, 0, 129, 81] }, { inputRect: [0, 0, 0, 81] }, { inputRect: [0, 0, 1.5, 81] },
    { mode: 0 }, { mode: 4 }, { mode: '2' }, { seed: -1 }, { seed: 0x100000000 },
    { apertureDiameter: -1 }, { focusDistance: 0 }, { focusDistance: Number.MIN_VALUE },
    { fovScale: NaN }, { fovScale: Infinity }, { fovScale: Number.MIN_VALUE }])
    assert.throws(() => planDofView({ ...input(), ...more }), RangeError);
  const { seed, ...withoutSeed } = input();
  assert.equal(new Uint32Array(planDofView(withoutSeed).gatherBytes.buffer)[3], 0);
});
