import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCharacterShadowGpuFiniteTransform as validate } from '../engine/character/shadow-gpu-input.mjs';

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

test('owned affine snapshot admits local positions and arbitrary finite tiled UVs', () => {
  const pose = new Float32Array([0.1, 1.76, -0.4, -1e30, 1e30]);
  const model = identity(); model[12] = 512; model[13] = 3; model[14] = -256;
  assert.equal(validate(pose, model, 1), true);
  assert.deepEqual(pose, new Float32Array([0.1, 1.76, -0.4, -1e30, 1e30]));
});

test('finite preflight refuses overflow even when exact final result cancels', () => {
  const pose = new Float32Array([1e30, 1e30, 0, 0, 1]);
  const model = identity(); model[0] = 1e30; model[4] = -1e30;
  assert.throws(() => validate(pose, model, 1), /finite arithmetic budget/);
  for (const slot of [3, 7, 11, 15]) {
    const projective = identity(); projective[slot] = slot === 15 ? 0 : 1;
    assert.throws(() => validate(new Float32Array(5), projective, 1), /affine/);
  }
});

test('preflight rejects malformed and nonfinite snapshot data without mutation', () => {
  assert.throws(() => validate(new Float32Array(4), identity(), 1), /shape/);
  for (let slot = 0; slot < 5; slot++) {
    const pose = new Float32Array(5); pose[slot] = NaN;
    assert.throws(() => validate(pose, identity(), 1), /nonfinite/);
  }
  for (let slot = 0; slot < 16; slot++) {
    const model = identity(); model[slot] = Infinity;
    assert.throws(() => validate(new Float32Array(5), model, 1), /nonfinite/);
  }
});
