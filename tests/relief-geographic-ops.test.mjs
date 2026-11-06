import test from 'node:test';
import assert from 'node:assert/strict';
import { f32Normalize3, f32AsinInterior } from '../tools/relief-geographic-ops.mjs';

const scalar = x => [x, x], vector = values => values.map(scalar);
const contains = (range, value) => assert.ok(Number.isFinite(value) && range[0] <= value && value <= range[1], `${value} outside ${range}`);
function compareRational(value, numerator, denominator) {
  const bytes = new DataView(new ArrayBuffer(8)); bytes.setFloat64(0, value);
  const raw = bytes.getBigUint64(0), exponent = Number(raw >> 52n & 2047n);
  const n = ((raw & ((1n << 52n) - 1n)) + (exponent ? 1n << 52n : 0n)) * (raw >> 63n ? -1n : 1n);
  const e = exponent ? exponent - 1075 : -1074;
  const lhs = e >= 0 ? (n << BigInt(e)) * denominator : n * denominator;
  const rhs = e >= 0 ? numerator : numerator << BigInt(-e);
  return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
}
function includesRational(range, numerator, denominator) {
  assert.ok(compareRational(range[0], numerator, denominator) <= 0);
  assert.ok(compareRational(range[1], numerator, denominator) >= 0);
}

test('normalization accepts axes with zero components and encloses exact signed unit vectors', () => {
  for (let axis = 0; axis < 3; axis++) for (const magnitude of [1, -1, 8, -16, 2 ** -40]) {
    const v = [0, 0, 0]; v[axis] = magnitude;
    const result = f32Normalize3(vector(v));
    result.forEach((range, lane) => contains(range, lane === axis ? Math.sign(magnitude) : 0));
    assert.ok(Object.isFrozen(result)); assert.ok(result.every(Object.isFrozen));
  }
});

test('oblique Pythagorean vectors enclose exact rational normalized components', () => {
  const a = f32Normalize3(vector([3, 4, 0]));
  includesRational(a[0], 3n, 5n); includesRational(a[1], 4n, 5n); contains(a[2], 0);
  const b = f32Normalize3(vector([-1, 2, 2]));
  includesRational(b[0], -1n, 3n); includesRational(b[1], 2n, 3n); includesRational(b[2], 2n, 3n);
  const c = f32Normalize3(vector([1, 1, 1]));
  // Independent lower-truncated decimal for 1/sqrt(3).
  const lo = 5773502691896257645091487805019574556476n, den = 10n ** 40n;
  for (const range of c) {
    assert.ok(compareRational(range[0], lo, den) <= 0);
    assert.ok(compareRational(range[1], lo + 1n, den) >= 0);
  }
});

test('interval normalization contains selected corner samples and preserves input ownership', () => {
  const input = [[3, 4], [4, 5], [0, 0]], before = structuredClone(input);
  const result = f32Normalize3(input);
  for (const x of [3, 4]) for (const y of [4, 5]) {
    const length = Math.hypot(x, y); contains(result[0], Math.fround(x / length)); contains(result[1], Math.fround(y / length));
  }
  assert.deepEqual(input, before); input[0][0] = 100; assert.ok(result[0][0] < 1);
  assert.throws(() => { result[0][0] = 100; }, TypeError);
});

test('asin(1/2) contains independent pi/6 bounds plus the exact decimal absolute allowance', () => {
  const range = f32AsinInterior([.5, .5]);
  const pi6 = 5235987755982988730771072305465838140328n, denominator = 10n ** 40n;
  const allowance = 681n * 10n ** 33n; // 6.81e-5 = 681/10^7.
  assert.ok(compareRational(range[0], pi6 - allowance, denominator) <= 0);
  assert.ok(compareRational(range[1], pi6 + 1n + allowance, denominator) >= 0);
  const negative = f32AsinInterior([-.5, -.5]);
  assert.deepEqual(negative, [-range[1], -range[0]]);
  assert.ok(Object.isFrozen(range));
});

test('asin ranges preserve negative symmetry and contain selected interior regression samples', () => {
  for (const [lo, hi] of [[.125, .25], [.25, .75], [.5, .875], [2 ** -126, 2 ** -120]]) {
    const input = [lo, hi], before = [...input], result = f32AsinInterior(input);
    assert.deepEqual(f32AsinInterior([-hi, -lo]), [-result[1], -result[0]]);
    for (const y of [lo, Math.fround((lo + hi) / 2), hi]) contains(result, Math.asin(y));
    assert.deepEqual(input, before);
  }
  const tiny = f32AsinInterior([2 ** -126, 2 ** -126]);
  assert.ok(tiny[0] < 0, 'the permitted absolute allowance is not clipped to the mathematical sign');
});

test('axis/pole/non-normal asin and unprovable norm domains fail closed', () => {
  for (const a of [[0, 0], [-0, 0], [-.5, .5], [0, .5], [-.5, 0], [2 ** -149, 2 ** -126],
    [-(2 ** -126), -(2 ** -149)], [1, 1], [-1, -1], [.5, 1], [-1, -.5], [1, 2]]) {
    assert.throws(() => f32AsinInterior(a), /unsupported/);
  }
  for (const a of [vector([0, 0, 0]), [[-1, 1], [0, 0], [0, 0]], vector([2 ** -100, 0, 0]),
    vector([Math.fround(1e20), 0, 0])]) assert.throws(() => f32Normalize3(a));
  // The closest representable interior endpoint may be accepted only when all
  // inherited sqrt/atan domains remain supported; no artificial pole margin.
  const edge = 1 - 2 ** -24;
  contains(f32AsinInterior([edge, edge]), Math.asin(edge));
});

test('malformed/F64/nonfinite intervals reject without using host transcendental oracles', () => {
  for (const a of [null, {}, [], [.5], [.75, .25], [NaN, .5], [.5, Infinity], [.1, .5], Array(2), new Float32Array([.25, .5])]) {
    assert.throws(() => f32AsinInterior(a)); assert.throws(() => f32Normalize3([a, [0, 0], [1, 1]]));
  }
  for (const a of [null, {}, [], [[1, 1]], Array(3)]) assert.throws(() => f32Normalize3(a));
  const saved = [Math.asin, Math.atan, Math.atan2, Math.sqrt];
  try {
    Math.asin = Math.atan = Math.atan2 = Math.sqrt = () => { throw Error('unvalidated host oracle'); };
    // sqrt's exact BigInt fallback validates its bracket without a good seed.
    // A throwing seed is not required to be supported, so keep Math.sqrt finite.
    Math.sqrt = () => 1e20;
    includesRational(f32Normalize3(vector([3, 4, 0]))[0], 3n, 5n);
    const range = f32AsinInterior([.5, .5]); contains(range, .5235987755982988);
  } finally { [Math.asin, Math.atan, Math.atan2, Math.sqrt] = saved; }
});
