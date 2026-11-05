import test from 'node:test';
import assert from 'node:assert/strict';
import { pointAtan2IntrinsicAllowance as allowance } from '../tools/wgsl-point-angle-allowance.mjs';

test('normal small-angle arguments use f32 rather than f64 ULP allowances', () => {
  const result = allowance([1, 1], [1024, 1024], 206264.8125);
  assert.equal(result.ulpUpper, 2 ** -33);
  assert.ok(result.intrinsicRadians >= 4096 * 2 ** -33);
  assert.ok(result.intrinsicCells > .09 && result.intrinsicCells < .1);
  assert.ok(result.intrinsicRadians > 8 * 2 ** -62 * 1e11);
  assert.ok(Object.isFrozen(result));
});

test('binade endpoints and signs have conservative symmetric bounds', () => {
  for (let exponent = -120; exponent <= 120; exponent += 3) {
    const value = 2 ** exponent;
    const a = allowance([value, value], [1, 1], 1);
    const b = allowance([-value, -value], [1, 1], 1);
    assert.deepEqual(a, b);
    const trueAngle = Math.atan2(value, 1);
    assert.ok(a.angleMagnitudeUpper >= trueAngle);
    assert.ok(a.intrinsicRadians >= 4096 * 2 ** Math.max(-149, Math.floor(Math.log2(trueAngle)) - 23));
  }
});

test('subnormal results retain flush-to-zero allowance even with normal arguments', () => {
  const result = allowance([2 ** -126, 2 ** -126], [2 ** 126, 2 ** 126], 1);
  assert.equal(result.ulpUpper, 2 ** -149);
  assert.ok(result.intrinsicRadians >= 2 ** -126);
});

test('undefined intrinsic accuracy domains return unsupported rather than a certificate', () => {
  for (const [y, x] of [[[0, 0], [1, 1]], [[-1, 1], [1, 1]], [[2 ** -127, 1], [1, 1]],
    [[1, 1], [0, 1]], [[1, 1], [-2, -1]], [[1, 1], [1, 2 ** 127]]]) {
    assert.equal(allowance(y, x, 1), null);
  }
  for (const y of [[], [NaN, 1], [2, 1]]) assert.throws(() => allowance(y, [1, 1], 1));
  for (const scale of [0, -1, Number.MIN_VALUE, Infinity, NaN, 1e10]) assert.throws(() => allowance([1, 1], [1, 1], scale));
});
