import test from 'node:test';
import assert from 'node:assert/strict';
import { roundoffF32, dotRoundoffF32 } from '../tools/relief-rounding-budget.mjs';

const tiny = 2 ** -149, normal = 2 ** -126, scalar = x => [x, x];
function bits(x) { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, x); return b.getUint32(0); }
function fromBits(raw) { const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, raw); return b.getFloat32(0); }
function next(x, up) { return x === 0 ? (up ? tiny : -tiny) : fromBits(bits(x) + ((x > 0) === up ? 1 : -1)); }
function dyadic(x, f64 = false) {
  const view = new DataView(new ArrayBuffer(8));
  if (f64) {
    view.setFloat64(0, x); const raw = view.getBigUint64(0), e = Number(raw >> 52n & 2047n);
    return { n: ((raw & ((1n << 52n) - 1n)) + (e ? 1n << 52n : 0n)) * (raw >> 63n ? -1n : 1n), e: e ? e - 1075 : -1074 };
  }
  const raw = bits(x), e = raw >>> 23 & 255;
  return { n: BigInt((raw & 0x7fffff) + (e ? 0x800000 : 0)) * (raw >>> 31 ? -1n : 1n), e: e ? e - 150 : -149 };
}
function add(a, b) { const e = Math.min(a.e, b.e); return { n: (a.n << BigInt(a.e - e)) + (b.n << BigInt(b.e - e)), e }; }
const neg = a => ({ ...a, n: -a.n });
const mul = (a, b) => ({ n: a.n * b.n, e: a.e + b.e });
function cmp(a, b) {
  const e = Math.min(a.e, b.e), x = a.n << BigInt(a.e - e), y = b.n << BigInt(b.e - e);
  return x < y ? -1 : x > y ? 1 : 0;
}
function brackets(exact, approximate) {
  let lo = Math.fround(approximate), hi = lo;
  for (let i = 0; cmp(dyadic(lo), exact) > 0; i++) { assert.ok(i < 8); lo = next(lo, false); }
  for (let i = 0; cmp(dyadic(hi), exact) < 0; i++) { assert.ok(i < 8); hi = next(hi, true); }
  return [...new Set([lo, hi])];
}
const flush = x => x !== 0 && Math.abs(x) < normal ? [x, 0] : [x];
const qadd = (a, b) => [...new Set(brackets(add(dyadic(a), dyadic(b)), a + b).flatMap(flush))];
const qmul = (a, b) => [...new Set(brackets(mul(dyadic(a), dyadic(b)), a * b).flatMap(flush))];
function errorWithin(budget, value, exact) {
  const difference = add(dyadic(value), neg(exact)), absolute = { ...difference, n: difference.n < 0n ? -difference.n : difference.n };
  assert.ok(cmp(absolute, dyadic(budget, true)) <= 0, `${value} exceeds error budget ${budget}`);
}
const permutations = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

test('roundoff is a finite error-only NUMBER and covers both directed neighbors and binade boundaries', () => {
  for (const range of [[0, 0], [-0, 0], [1, 1], [1, 2], [-2, -1], [1 + 2 ** -24, 1 + 2 ** -24], [-.3, .7]]) {
    const before = [...range], budget = roundoffF32(range);
    assert.equal(typeof budget, 'number'); assert.ok(Number.isFinite(budget) && budget >= 0); assert.deepEqual(range, before);
    for (const x of range) brackets(dyadic(x, true), x).forEach(v => errorWithin(budget, v, dyadic(x, true)));
  }
  assert.ok(roundoffF32([1, 2]) >= 2 ** -22, 'worst above-side binade spacing');
});

test('roundoff includes possible output FTZ and subnormal ULP floor, without a fitted epsilon', () => {
  for (const x of [tiny, -tiny, normal - tiny, -(normal - tiny), tiny / 2]) {
    const budget = roundoffF32([x, x]); errorWithin(budget, 0, dyadic(x, true)); assert.ok(budget >= normal);
  }
  assert.ok(roundoffF32([0, 0]) >= tiny); assert.ok(roundoffF32([0, 0]) < normal);
});

test('dot input FTZ is budgeted against original operands even when the product becomes normal', () => {
  const a = [normal / 2, 0, 0], b = [Math.fround(1e20), 0, 0];
  const exact = mul(dyadic(a[0]), dyadic(b[0])), budget = dotRoundoffF32(a.map(scalar), b.map(scalar));
  assert.ok(Math.abs(a[0] * b[0]) >= normal);
  errorWithin(budget, 0, exact);
  assert.ok(budget > roundoffF32([a[0] * b[0], a[0] * b[0]]) * 1000, 'not output-only FTZ');
  const both = dotRoundoffF32([[tiny, tiny], [0, 0], [0, 0]], [[-tiny, -tiny], [0, 0], [0, 0]]);
  errorWithin(both, 0, mul(dyadic(tiny), dyadic(-tiny)));
});

test('all six directed orders and both parenthesizations respect exact-dyadic dot budgets', () => {
  const fixtures = [[[2 ** 24, 1, -(2 ** 24)], [1, 1, 1]],
    [[1 + 2 ** -23, -1, normal], [1 - 2 ** -23, 1, -1]],
    [[Math.fround(.1), Math.fround(17.3), -8], [3, -.5, Math.fround(.7)]],
    [[normal / 2, -tiny, 2 ** -60], [Math.fround(1e20), 1e9, 2 ** -60]]];
  for (const [a, b] of fixtures) {
    const exact = a.map((x, i) => mul(dyadic(x), dyadic(b[i]))).reduce(add);
    const budget = dotRoundoffF32(a.map(scalar), b.map(scalar));
    assert.equal(typeof budget, 'number'); assert.ok(Number.isFinite(budget));
    const choices = a.map((x, i) => [...new Set(flush(x).flatMap(av => flush(b[i]).flatMap(bv => qmul(av, bv))))]);
    for (const p0 of choices[0]) for (const p1 of choices[1]) for (const p2 of choices[2]) {
      const p = [p0, p1, p2];
      for (const [i, j, k] of permutations) {
        for (const first of qadd(p[i], p[j])) for (const result of qadd(first, p[k])) errorWithin(budget, result, exact);
        for (const first of qadd(p[j], p[k])) for (const result of qadd(p[i], first)) errorWithin(budget, result, exact);
      }
    }
  }
});

test('partial multiply-add and full contracted dyadic values remain inside the same budget', () => {
  for (const [a, b] of [[[1 + 2 ** -23, -1, 2 ** -50], [1 - 2 ** -23, 1, 1]],
    [[2 ** 24, 1, -(2 ** 24)], [1, 1, 1]], [[1, normal, -1], [1, -normal, 1]]]) {
    const products = a.map((x, i) => mul(dyadic(x), dyadic(b[i]))), exact = products.reduce(add);
    const budget = dotRoundoffF32(a.map(scalar), b.map(scalar)), rounded = a.map((x, i) => Math.fround(x * b[i]));
    brackets(exact, a.reduce((sum, x, i) => sum + x * b[i], 0)).forEach(v => errorWithin(budget, v, exact));
    for (const [i, j, k] of permutations) {
      const firstExact = add(products[i], dyadic(rounded[j]));
      for (const first of brackets(firstExact, a[i] * b[i] + rounded[j])) {
        for (const result of brackets(add(dyadic(first), products[k]), first + a[k] * b[k])) errorWithin(budget, result, exact);
      }
    }
  }
});

test('interval budgets cover selected corners and preserve caller ownership, including zero products', () => {
  const a = [[-2, 2], [1, 2], [0, 0]], b = [[1, 4], [-2, -1], [0, 0]], before = structuredClone([a, b]);
  const budget = dotRoundoffF32(a, b);
  for (const x of a[0]) for (const y of a[1]) for (const u of b[0]) for (const v of b[1]) {
    const exact = add(mul(dyadic(x), dyadic(u)), mul(dyadic(y), dyadic(v)));
    errorWithin(budget, Math.fround(Math.fround(x * u) + Math.fround(y * v)), exact);
  }
  assert.deepEqual([a, b], before);
  assert.ok(Number.isFinite(dotRoundoffF32(Array.from({ length: 3 }, () => [0, 0]), Array.from({ length: 3 }, () => [0, 0]))));
});

test('malformed, nonfinite, unsupported F32 domains and output/error overflow throw', () => {
  for (const bad of [null, {}, [], [0], [1, 0], [NaN, 1], [0, Infinity], Array(2), new Float32Array([0, 1]), [0, 1e40]]) {
    assert.throws(() => roundoffF32(bad));
  }
  for (const bad of [null, {}, [], [[1, 1]], Array(3), [[.1, .1], [1, 1], [0, 0]], [[NaN, 1], [1, 1], [0, 0]]]) {
    assert.throws(() => dotRoundoffF32(bad, [[1, 1], [1, 1], [1, 1]]));
  }
  assert.throws(() => dotRoundoffF32([[1, 1], [1, 1], [1, 1]], [[1, 1], [1, 1], [Math.fround(1e31), Math.fround(1e31)]]));
  assert.throws(() => dotRoundoffF32(Array.from({ length: 3 }, () => [Math.fround(1e20), Math.fround(1e20)]), Array.from({ length: 3 }, () => [Math.fround(1e20), Math.fround(1e20)])));
  assert.throws(() => roundoffF32([1e30, 1e30]), /range|overflow/);
});
