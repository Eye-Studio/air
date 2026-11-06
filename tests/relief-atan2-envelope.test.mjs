import test from 'node:test';
import assert from 'node:assert/strict';
import { reliefRealAtan2PositiveX as real, reliefF32Atan2PositiveX as f32 } from '../tools/relief-atan2-envelope.mjs';

const scalar = x => [x, x], scale = 10n ** 70n;
function dyadic(x) {
  const bytes = new DataView(new ArrayBuffer(8)); bytes.setFloat64(0, x);
  const bits = bytes.getBigUint64(0), exponent = Number(bits >> 52n & 2047n);
  return { n: ((bits & ((1n << 52n) - 1n)) + (exponent ? 1n << 52n : 0n)) * (bits >> 63n ? -1n : 1n),
    e: exponent ? exponent - 1075 : -1074 };
}
function compareScaled(x, numerator, denominator = scale) {
  const a = dyadic(x);
  const left = a.e >= 0 ? (a.n << BigInt(a.e)) * denominator : a.n * denominator;
  const right = a.e >= 0 ? numerator : numerator << BigInt(-a.e);
  return left < right ? -1 : left > right ? 1 : 0;
}
function encloses(interval, exactBounds, denominator = scale) {
  assert.ok(interval.length === 2 && interval.every(Number.isFinite) && interval[0] <= interval[1]);
  assert.ok(compareScaled(interval[0], exactBounds[0], denominator) <= 0, 'lower encloses independently bounded angle');
  assert.ok(compareScaled(interval[1], exactBounds[1], denominator) >= 0, 'upper encloses independently bounded angle');
}
function compareSumScaled(x, y, target) {
  const a = dyadic(x), b = dyadic(y), e = Math.min(a.e, b.e);
  const numerator = (a.n << BigInt(a.e - e)) + (b.n << BigInt(b.e - e));
  const left = e >= 0 ? (numerator << BigInt(e)) * scale : numerator * scale;
  const right = e >= 0 ? target : target << BigInt(-e);
  return left < right ? -1 : left > right ? 1 : 0;
}
const addBounds = (a, b) => [a[0] + b[0], a[1] + b[1]];
const negate = a => [-a[1], -a[0]];
// Independent fixed-point 64-term oracle: integer floor/ceiling per term and
// an exact rational alternating remainder, rather than host transcendental math.
function atanOracle(p, q) {
  assert.ok(p >= 0n && q > 0n && 2n * p <= q);
  let lo = 0n, hi = 0n, powerP = p, powerQ = q;
  for (let k = 0; k < 64; k++) {
    const denominator = BigInt(2 * k + 1) * powerQ, numerator = scale * powerP;
    const floor = numerator / denominator, ceil = (numerator + denominator - 1n) / denominator;
    if (k % 2) { lo -= ceil; hi -= floor; } else { lo += floor; hi += ceil; }
    powerP *= p * p; powerQ *= q * q;
  }
  const denominator = 129n * powerQ;
  const remainder = (scale * powerP + denominator - 1n) / denominator;
  return [lo - remainder, hi + remainder];
}
const atanHalf = atanOracle(1n, 2n), atanThird = atanOracle(1n, 3n);
const quarterPi = addBounds(atanHalf, atanThird), halfPi = quarterPi.map(x => x * 2n);
function decimalBounds(text) {
  const digits = text.replace('.', '');
  return { interval: [BigInt(digits), BigInt(digits) + 1n], denominator: 10n ** BigInt(text.split('.')[1].length) };
}

test('fixed independent high-precision angle constants are enclosed, including the pi identity', () => {
  // Last printed decimal digit is a lower truncation; the next digit bounds it.
  const fixtures = [
    [1, 2, '0.4636476090008061162142562314612144020285'],
    [1, 3, '0.3217505543966421934014046143586613197552'],
    [1, 1, '0.7853981633974483096156608458198757210492'],
    [2, 1, '1.1071487177940905030170654601785370400700'],
    [3, 1, '1.2490457723982544258299170772810901230778'],
  ];
  for (const [y, x, decimal] of fixtures) {
    const bound = decimalBounds(decimal);
    encloses(real(scalar(y), scalar(x)), bound.interval, bound.denominator);
    encloses(real(scalar(-y), scalar(x)), negate(bound.interval), bound.denominator);
  }
  const pi4 = decimalBounds(fixtures[2][2]);
  assert.ok(quarterPi[0] * pi4.denominator <= pi4.interval[1] * scale);
  assert.ok(quarterPi[1] * pi4.denominator >= pi4.interval[0] * scale);
  encloses(real(scalar(1), scalar(1)), quarterPi);
});

test('alternating series/remainder validated by an exact 64-term rational oracle through the reduction boundary', () => {
  for (const [p, q] of [[0n, 1n], [1n, 64n], [1n, 8n], [1n, 4n], [1n, 3n], [1n, 2n]]) {
    const bound = atanOracle(p, q);
    encloses(real(scalar(Number(p)), scalar(Number(q))), bound);
    encloses(real(scalar(-Number(p)), scalar(Number(q))), negate(bound));
  }
  // atan(3/4) = atan(1/2) + atan(2/11), both oracle arguments <=1/2.
  encloses(real(scalar(3), scalar(4)), addBounds(atanHalf, atanOracle(2n, 11n)));
  // atan(2) = pi/2 - atan(1/2).
  encloses(real(scalar(2), scalar(1)), addBounds(halfPi, negate(atanHalf)));
});

test('odd symmetry, positive scaling and reciprocal-complement identities hold without Math.atan2', () => {
  for (const [y, x] of [[1, 2], [1, 3], [3, 4], [1, 1], [3, 1], [1024, 1]]) {
    const positive = real(scalar(y), scalar(x)), negative = real(scalar(-y), scalar(x));
    assert.deepEqual(negative, [-positive[1], -positive[0]]);
    for (const factor of [2 ** -30, 2 ** 20]) {
      const scaled = real(scalar(y * factor), scalar(x * factor));
      assert.ok(scaled[0] <= positive[1] && positive[0] <= scaled[1], 'scaled enclosures overlap');
    }
    const reciprocal = real(scalar(x), scalar(y));
    assert.ok(compareSumScaled(positive[0], reciprocal[0], halfPi[0]) <= 0);
    assert.ok(compareSumScaled(positive[1], reciprocal[1], halfPi[1]) >= 0);
  }
});

test('wide positive-x rectangles include analytic extrema for positive, negative and crossing-zero y', () => {
  const positive = real([1, 3], [1, 3]);
  encloses(positive, atanThird); encloses(positive, addBounds(halfPi, negate(atanThird)));
  const negative = real([-3, -1], [1, 3]);
  assert.deepEqual(negative, [-positive[1], -positive[0]]);
  const crossing = real([-3, 3], [1, 3]);
  encloses(crossing, negate(addBounds(halfPi, negate(atanThird))));
  encloses(crossing, addBounds(halfPi, negate(atanThird)));
  encloses(crossing, [0n, 0n]);
  const broad = real([-1e20, 1e20], [1e-20, 1e20]);
  encloses(broad, quarterPi); encloses(broad, negate(quarterPi));
});

test('F32 wrapper applies a conservative 4096ULP allowance and supports both normal y signs', () => {
  for (const [y, x] of [[1, 2], [1, 1], [3, 1], [2 ** -126, 2 ** 126], [2 ** 126, 2 ** -126]]) {
    const interval = f32(scalar(y), scalar(x)), mathematical = real(scalar(y), scalar(x));
    assert.ok(interval.every(value => Number.isFinite(value) && Math.fround(value) === value));
    assert.ok(interval[0] <= mathematical[0] && interval[1] >= mathematical[1]);
    const negative = f32(scalar(-y), scalar(x));
    assert.equal(negative[0], -interval[1]); assert.equal(negative[1], -interval[0]);
  }
  const interval = f32([1, 3], [1, 3]); encloses(interval, atanThird);
  encloses(interval, addBounds(halfPi, negate(atanThird)));
  const atOne = f32([1, 1], [1, 1]), step = 2 ** -24;
  assert.ok(atOne[0] <= Math.fround(Math.PI / 4 - 4096 * step));
  assert.ok(atOne[1] >= Math.fround(Math.PI / 4 + 4096 * step));
});

test('axis, subnormal and unsupported accuracy domains reject rather than grant an enclosure', () => {
  const normal = 2 ** -126, subnormal = 2 ** -149;
  for (const x of [[0, 1], [-1, 1], [-2, -1], [subnormal, normal], [normal, 2 ** 127]]) {
    assert.throws(() => f32([1, 1], x), /x accuracy domain/);
  }
  for (const y of [[0, 0], [-0, 0], [0, 1], [-1, 0], [-1, 1], [subnormal, normal], [-normal, -subnormal]]) {
    assert.throws(() => f32(y, [1, 1]), /y normal\/one-sign/);
  }
  assert.doesNotThrow(() => f32([normal, normal], [normal, normal]));
  assert.doesNotThrow(() => f32([-normal, -normal], [normal, normal]));
  encloses(real([0, 0], [1, 1]), [0n, 0n]);
  for (const x of [[0, 0], [-1, 1], [-2, -1]]) assert.throws(() => real([1, 1], x), /positive x/);
});

test('malformed intervals reject and caller arguments remain unchanged and detached', () => {
  for (const bad of [null, {}, [], [0], [0, 1, 2], [2, 1], [NaN, 1], [0, Infinity], Array(2), new Float32Array([1, 2])]) {
    for (const operation of [real, f32]) {
      assert.throws(() => operation(bad, [1, 1])); assert.throws(() => operation([1, 1], bad));
    }
  }
  const y = [1, 3], x = [1, 3], before = [y.slice(), x.slice()];
  const output = real(y, x); output[0] = 99;
  assert.deepEqual([y, x], before); assert.notEqual(real(y, x)[0], 99);
  f32(y, x); assert.deepEqual([y, x], before);
});

test('host atan functions are not dependencies; dense Math.atan2 comparisons are supplemental only', () => {
  const atan = Math.atan, atan2 = Math.atan2;
  try {
    Math.atan = Math.atan2 = () => { throw Error('host transcendental forbidden'); };
    encloses(real([1, 1], [2, 2]), atanHalf); encloses(f32([1, 1], [2, 2]), atanHalf);
  } finally { Math.atan = atan; Math.atan2 = atan2; }
  for (const x of [2 ** -126, 1e-20, .25, 1, 2, 1e20, 2 ** 126]) {
    for (const magnitude of [2 ** -126, .125, .5, 1, 3, 1e20, 2 ** 126]) for (const sign of [-1, 1]) {
      const y = magnitude * sign, interval = real(scalar(y), scalar(x)), observed = Math.atan2(y, x);
      assert.ok(interval[0] <= observed && observed <= interval[1]);
    }
  }
});
