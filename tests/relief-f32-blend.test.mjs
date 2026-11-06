import test from 'node:test';
import assert from 'node:assert/strict';
import { f32Mix, f32Smoothstep } from '../tools/relief-f32-blend.mjs';

const tiny = 2 ** -149, normal = 2 ** -126, scalar = x => [x, x];
function bits(x) { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, x); return b.getUint32(0); }
function fromBits(raw) { const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, raw); return b.getFloat32(0); }
function next(x, up) { return x === 0 ? (up ? tiny : -tiny) : fromBits(bits(x) + ((x > 0) === up ? 1 : -1)); }
function dyadic(x) {
  const raw = bits(x), exponent = raw >>> 23 & 255;
  return { n: BigInt((raw & 0x7fffff) + (exponent ? 0x800000 : 0)) * (raw >>> 31 ? -1n : 1n), e: exponent ? exponent - 150 : -149 };
}
function add(a, b) { const e = Math.min(a.e, b.e); return { n: (a.n << BigInt(a.e - e)) + (b.n << BigInt(b.e - e)), e }; }
const neg = a => ({ ...a, n: -a.n });
const mul = (a, b) => ({ n: a.n * b.n, e: a.e + b.e });
function compare(a, b) {
  const e = Math.min(a.e, b.e), x = a.n << BigInt(a.e - e), y = b.n << BigInt(b.e - e);
  return x < y ? -1 : x > y ? 1 : 0;
}
function bracket(exact, approximate) {
  let lo = Math.fround(approximate), hi = lo;
  for (let i = 0; compare(dyadic(lo), exact) > 0; i++) { assert.ok(i < 8); lo = next(lo, false); }
  for (let i = 0; compare(dyadic(hi), exact) < 0; i++) { assert.ok(i < 8); hi = next(hi, true); }
  return [...new Set([lo, hi])];
}
const flush = x => x !== 0 && Math.abs(x) < normal ? [x, 0] : [x];
const choices = values => [...new Set(values.flatMap(flush))];
const qadd = (a, b) => choices(bracket(add(dyadic(a), dyadic(b)), a + b));
const qsub = (a, b) => choices(bracket(add(dyadic(a), neg(dyadic(b))), a - b));
const qmul = (a, b) => choices(bracket(mul(dyadic(a), dyadic(b)), a * b));
function contains(interval, value) {
  assert.ok(Number.isFinite(value) && interval[0] <= value && value <= interval[1], `${value} outside ${interval}`);
}
function mixExact(a, b, t) { return add(mul(dyadic(a), add(dyadic(1), neg(dyadic(t)))), mul(dyadic(b), dyadic(t))); }

test('mix bounds exact dyadic multiaffine corners, including extrapolation in [-2,2]', () => {
  for (const [a, b, t] of [[[1, 2], [3, 4], [0, 1]], [[-8, -2], [4, 16], [-2, 2]],
    [[1, 1], [1, 1], [0, 1]], [[-2, 2], [-8, 8], [-1, .5]]]) {
    const result = f32Mix(a, b, t);
    for (const av of a) for (const bv of b) for (const tv of t) {
      for (const value of bracket(mixExact(av, bv, tv), av * (1 - tv) + bv * tv)) contains(result, value);
    }
  }
  contains(f32Mix(scalar(2), scalar(4), scalar(2)), 6);
  contains(f32Mix(scalar(2), scalar(4), scalar(-2)), -2);
  const equal = f32Mix([1, 1], [1, 1], [0, 1]);
  assert.ok(equal[1] - equal[0] < 1e-5, 'correlated weight does not produce a [0,2] dependency hull');
});

test('mix contains directed separate operations and either final multiply-add contraction', () => {
  const fixtures = [[1, 1, Math.fround(.3)], [2 ** 24, -(2 ** 24), .5], [1, -normal, 1 - 2 ** -24],
    [tiny, -tiny, .5], [normal, normal * 2, tiny], [Math.fround(1e20), Math.fround(-1e20), Math.fround(.50001)],
    [Math.fround(.1), Math.fround(17.3), -2]];
  for (const [a, b, t] of fixtures) {
    const result = f32Mix(scalar(a), scalar(b), scalar(t));
    for (const av of flush(a)) for (const bv of flush(b)) for (const tv of flush(t)) {
      bracket(mixExact(av, bv, tv), av * (1 - tv) + bv * tv).forEach(v => contains(result, v));
      for (const complement of qsub(1, tv)) {
        for (const pa of qmul(av, complement)) for (const pb of qmul(bv, tv)) {
          qadd(pa, pb).forEach(v => contains(result, v));
          bracket(add(mul(dyadic(av), dyadic(complement)), dyadic(pb)), av * complement + pb).forEach(v => contains(result, v));
          bracket(add(dyadic(pa), mul(dyadic(bv), dyadic(tv))), pa + bv * tv).forEach(v => contains(result, v));
        }
      }
    }
  }
});

test('mix cancellation/exponent gaps and optional input/output flush never rely on nearest-only error', () => {
  const largeGap = f32Mix(scalar(1), scalar(-normal), scalar(1 - 2 ** -24));
  contains(largeGap, next(2 ** -24, false));
  for (const t of [0, .25, .5, 1, 2]) {
    const result = f32Mix(scalar(tiny), scalar(-tiny), scalar(t));
    contains(result, 0); contains(result, Math.fround(tiny * (1 - t) - tiny * t));
  }
  const nonzero = f32Mix(scalar(0), scalar(1e9), scalar(tiny));
  contains(nonzero, 0); contains(nonzero, Math.fround(1e9 * tiny));
});

function polynomial(t) { const d = dyadic(t); return mul(mul(d, d), add(dyadic(3), neg(mul(dyadic(2), d)))); }
test('smoothstep encloses exact rational landmarks and monotone range endpoints', () => {
  for (const [t, expected] of [[0, 0], [.25, 5 / 32], [.5, .5], [.75, 27 / 32], [1, 1]]) {
    const result = f32Smoothstep([0, 0], [1, 1], scalar(t)); contains(result, expected);
    bracket(polynomial(t), t * t * (3 - 2 * t)).forEach(v => contains(result, v));
  }
  const full = f32Smoothstep([0, 0], [1, 1], [-4, 8]);
  contains(full, 0); contains(full, 1);
  assert.ok(full[1] - full[0] < 1.0001, 'monotone real polynomial avoids independent T-product explosion');
  const middle = f32Smoothstep([0, 0], [1, 1], [.25, .75]);
  contains(middle, 5 / 32); contains(middle, 27 / 32);
});

test('smoothstep contains all directed polynomial operations and selected partial/full contractions', () => {
  for (const t of [.125, .25, .5, .75, 1 - 2 ** -24, 1]) {
    const result = f32Smoothstep([0, 0], [1, 1], scalar(t));
    for (const square of qmul(t, t)) for (const twice of qmul(2, t)) for (const complement of qsub(3, twice)) {
      qmul(square, complement).forEach(v => contains(result, v));
      // Contract the subtraction's 2*t without assuming a host F64 FMA exact.
      const exactComplement = add(dyadic(3), neg(mul(dyadic(2), dyadic(t))));
      bracket(exactComplement, 3 - 2 * t).forEach(c => qmul(square, c).forEach(v => contains(result, v)));
      bracket(mul(dyadic(square), exactComplement), square * (3 - 2 * t)).forEach(v => contains(result, v));
    }
    bracket(polynomial(t), t * t * (3 - 2 * t)).forEach(v => contains(result, v));
  }
  const high = f32Smoothstep([0, 0], [1, 1], [2, 2]);
  assert.ok(high[1] > 1, 'no output clipping to one');
  const low = f32Smoothstep([0, 0], [1, 1], [-2, -2]);
  assert.ok(low[0] < 0, 'no output clipping to zero');
});

test('smoothstep normalized-domain division, negative edges and small normal separations are supported', () => {
  contains(f32Smoothstep([-2, -2], [2, 2], [0, 0]), .5);
  contains(f32Smoothstep([normal * 2, normal * 2], [normal * 4, normal * 4], [normal * 2, normal * 2]), 0);
  contains(f32Smoothstep([normal * 2, normal * 2], [normal * 4, normal * 4], [normal * 4, normal * 4]), 1);
  // The generic subtraction hull straddles the normal/subnormal boundary here;
  // refusing division is the supported conservative fallback, not a clamp.
  assert.throws(() => f32Smoothstep([normal, normal], [normal * 2, normal * 2], [normal, normal]), /denominator/);
  const result = f32Smoothstep([0, 0], [1, 1], [tiny, tiny]);
  contains(result, 0); contains(result, Math.fround(tiny * tiny * (3 - 2 * tiny)));
});

test('dense finite nearest-evaluation regressions supplement the exact directed oracles', () => {
  const r = Math.fround;
  for (const a of [-32, 0, Math.fround(.1), 1024]) for (const b of [-16, 1, Math.fround(8.3)]) {
    const interval = f32Mix(scalar(a), scalar(b), [-2, 2]);
    for (let i = 0; i <= 32; i++) {
      const t = r(-2 + i / 8); contains(interval, r(r(a * r(1 - t)) + r(b * t)));
    }
  }
  const result = f32Smoothstep([-2, -2], [3, 3], [-4, 6]);
  for (let i = 0; i <= 128; i++) {
    const x = r(-4 + i * 10 / 128), t = Math.max(0, Math.min(1, r(r(x + 2) / r(3 + 2))));
    contains(result, r(r(t * t) * r(3 - r(2 * t))));
  }
});

test('frozen copied results and invalid/domain/overflow rejection preserve caller inputs', () => {
  const a = [1, 2], b = [3, 4], t = [0, 1], before = [a.slice(), b.slice(), t.slice()];
  const mix = f32Mix(a, b, t), step = f32Smoothstep([0, 0], [1, 1], t);
  assert.ok(Object.isFrozen(mix) && Object.isFrozen(step)); assert.deepEqual([a, b, t], before);
  a[0] = 100; assert.ok(mix[0] < 10);
  for (const bad of [null, {}, [], [1], [2, 1], [NaN, 1], [1, Infinity], [.1, 1], Array(2), new Float32Array([0, 1])]) {
    assert.throws(() => f32Mix(bad, [1, 1], [0, 1])); assert.throws(() => f32Smoothstep([0, 0], [1, 1], bad));
  }
  assert.throws(() => f32Mix([1, 1], [2, 2], [-3, 1]), /weight/);
  for (const [edge0, edge1] of [[[1, 1], [1, 1]], [[2, 2], [1, 1]], [[0, 2], [1, 3]], [[0, 0], [tiny, tiny]]]) {
    assert.throws(() => f32Smoothstep(edge0, edge1, [0, 1]));
  }
  assert.throws(() => f32Mix(scalar(Math.fround(9e29)), scalar(Math.fround(9e29)), [2, 2]));
  assert.throws(() => f32Smoothstep(scalar(-Math.fround(9e29)), scalar(Math.fround(9e29)), [0, 1]));
});
