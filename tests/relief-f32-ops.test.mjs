import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { f32Input, f32Add, f32Sub, f32Mul, f32Div, f32Sqrt, f32Dot3, f32WidenUlp } from '../tools/relief-f32-ops.mjs';

const tiny = 2 ** -149, normal = 2 ** -126, scalar = x => [x, x];
function bits(x) { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, x); return b.getUint32(0); }
function value(raw) { const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, raw); return b.getFloat32(0); }
function next(x, up) { return x === 0 ? (up ? tiny : -tiny) : value(bits(x) + ((x > 0) === up ? 1 : -1)); }
function dyadic(x) {
  const raw = bits(x), exponent = raw >>> 23 & 255;
  return { n: BigInt((raw & 0x7fffff) + (exponent ? 0x800000 : 0)) * (raw >>> 31 ? -1n : 1n), e: exponent ? exponent - 150 : -149 };
}
function plus(a, b) { const e = Math.min(a.e, b.e); return { n: (a.n << BigInt(a.e - e)) + (b.n << BigInt(b.e - e)), e }; }
const times = (a, b) => ({ n: a.n * b.n, e: a.e + b.e });
function cmp(a, b) {
  const e = Math.min(a.e, b.e), x = a.n << BigInt(a.e - e), y = b.n << BigInt(b.e - e);
  return x < y ? -1 : x > y ? 1 : 0;
}
function bracket(compare, approximate) {
  let lo = Math.fround(approximate), hi = lo;
  for (let i = 0; compare(lo) > 0; i++) { assert.ok(i < 8); lo = next(lo, false); }
  for (let i = 0; compare(hi) < 0; i++) { assert.ok(i < 8); hi = next(hi, true); }
  return [lo, hi];
}
function contains(interval, x) {
  assert.ok(Number.isFinite(x) && interval[0] <= x && x <= interval[1], `${x} outside ${interval}`);
}
const ulp = x => Math.max(tiny, 2 ** (((bits(Math.abs(x)) >>> 23 & 255) || 1) - 150));

test('correctly-rounded operations include both directed neighbors, cancellation and exponent gaps', () => {
  const pairs = [[1, 2 ** -24], [1, 2 ** -25], [1, -normal], [-1, normal],
    [2 ** 24, -1], [1 + 2 ** -23, 1 - 2 ** -23], [-8, 16], [tiny, tiny]];
  for (const [a, b] of pairs) for (const [operation, exact, approximate] of [
    [f32Add, plus(dyadic(a), dyadic(b)), a + b],
    [f32Sub, plus(dyadic(a), { ...dyadic(b), n: -dyadic(b).n }), a - b],
    [f32Mul, times(dyadic(a), dyadic(b)), a * b],
  ]) {
    const interval = operation(scalar(a), scalar(b));
    for (const result of bracket(v => cmp(dyadic(v), exact), approximate)) contains(interval, result);
  }
  contains(f32Add(scalar(1), scalar(-normal)), next(1, false));
});

test('subnormal inputs and all relevant operation outputs may flush; signed zero is unconstrained', () => {
  assert.deepEqual(f32Input(tiny), [-0, tiny]); assert.deepEqual(f32Input(-tiny), [-tiny, 0]);
  assert.ok(Object.is(f32Input(-0)[0], -0)); assert.ok(Object.is(f32Input(-0)[1], 0));
  for (const result of [f32Mul(scalar(tiny), scalar(1e9)), f32Mul(scalar(normal), scalar(.5)),
    f32Sub(scalar(next(normal, true)), scalar(normal)), f32Add(scalar(tiny), scalar(-tiny))]) contains(result, 0);
  contains(f32Mul(scalar(tiny), scalar(1e9)), Math.fround(tiny * 1e9));
  contains(f32Add([normal, normal * 2], [-normal * 2, -normal]), 0);
});

test('ULP widening uses the worst magnitude, includes power boundaries and subnormal floor', () => {
  const result = f32WidenUlp([1, 2], 2);
  contains(result, Math.fround(1 - 2 * 2 ** -22)); contains(result, Math.fround(2 + 2 * 2 ** -22));
  for (const x of [0, -0, tiny, -tiny, normal, 1, -2, 2 ** 24]) {
    const widened = f32WidenUlp(scalar(x), 4096);
    const radius = 4096 * ulp(x);
    contains(widened, Math.fround(x - radius)); contains(widened, Math.fround(x + radius));
  }
  assert.deepEqual(f32WidenUlp([1, 2], 0), [1, 2]);
  assert.ok(f32WidenUlp(scalar(0), 2.5)[0] <= -3 * tiny);
});

test('division directed bounds agree with an exact signed-dyadic quotient oracle', () => {
  for (const a of [0, 1, -1, Math.fround(.1), 2 ** 24, tiny]) for (const b of [3, -3, normal, -normal, Math.fround(1e20)]) {
    if (Math.abs(a / b) > 1e29) continue;
    const interval = f32Div(scalar(a), scalar(b)), numerator = dyadic(a), denominator = dyadic(b);
    const compare = q => cmp(times(dyadic(q), denominator), numerator) * Math.sign(b);
    const directed = bracket(compare, a / b);
    directed.forEach(x => contains(interval, x));
    const radius = 2.5 * Math.max(...directed.map(ulp));
    contains(interval, Math.fround(directed[0] - radius));
    contains(interval, Math.fround(directed[1] + radius));
  }
  const negative = f32Div([-8, -2], [-4, -2]); contains(negative, .5); contains(negative, 4);
  const mixed = f32Div([-8, 4], [2, 4]); contains(mixed, -4); contains(mixed, 2);
});

function exactPositiveBracket(compare) {
  let lo = 0, hi = 0x7f7fffff;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2), c = compare(value(mid));
    if (c === 0) return [value(mid), value(mid)];
    if (c < 0) lo = mid; else hi = mid;
  }
  return [value(lo), value(hi)];
}
test('sqrt contains exact BigInt-bracketed roots and inherited inverseSqrt/division error extremes', () => {
  for (const x of [normal, 2 ** -60, .5, 1, 2, 3, 4, 1e9, Math.fround(1e29)]) {
    const input = dyadic(x), one = dyadic(1), output = f32Sqrt(scalar(x));
    const roots = exactPositiveBracket(r => cmp(times(dyadic(r), dyadic(r)), input));
    roots.forEach(r => contains(output, r));
    const inverse = exactPositiveBracket(r => cmp(times(input, times(dyadic(r), dyadic(r))), one));
    const error = 2 * Math.max(...inverse.map(ulp));
    for (const denominator of [Math.fround(inverse[0] - error), Math.fround(inverse[1] + error)]) {
      const denominatorExact = dyadic(denominator);
      const quotient = bracket(q => cmp(times(dyadic(q), denominatorExact), one), 1 / denominator);
      const divisionError = 2.5 * Math.max(...quotient.map(ulp));
      contains(output, Math.fround(quotient[0] - divisionError));
      contains(output, Math.fround(quotient[1] + divisionError));
    }
  }
  const broad = f32Sqrt([1, 16]); contains(broad, 1); contains(broad, 4);
});

test('sqrt correctness does not depend on Math.sqrt seed accuracy', () => {
  const baseline = f32Sqrt(scalar(2)), saved = Math.sqrt;
  try { Math.sqrt = () => 1e20; assert.deepEqual(f32Sqrt(scalar(2)), baseline); }
  finally { Math.sqrt = saved; }
});

test('dot3 encloses all orderings/parenthesizations, exact contractions and subnormal input choices', () => {
  const permutations = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const fixtures = [ [[2 ** 24, 1, -(2 ** 24)], [1, 1, 1]],
    [[1 + 2 ** -23, -1, normal], [1 - 2 ** -23, 1, -1]],
    [[Math.fround(.1), Math.fround(7.4), -12], [3, -.5, Math.fround(.3)]],
    [[tiny, -tiny, normal], [1e9, 1e9, .5]] ];
  for (const [a, b] of fixtures) {
    const result = f32Dot3(a.map(scalar), b.map(scalar));
    const exact = a.map((x, i) => times(dyadic(x), dyadic(b[i]))).reduce(plus);
    bracket(v => cmp(dyadic(v), exact), a.reduce((sum, x, i) => sum + x * b[i], 0)).forEach(v => contains(result, v));
    const p = a.map((x, i) => Math.fround(x * b[i]));
    for (const [i, j, k] of permutations) {
      contains(result, Math.fround(Math.fround(p[i] + p[j]) + p[k]));
      contains(result, Math.fround(p[i] + Math.fround(p[j] + p[k])));
      contains(result, Math.fround(a[i] * b[i] + Math.fround(a[j] * b[j] + p[k])));
    }
  }
  const range = f32Dot3([[1, 2], [-2, -1], [0, 1]], [[2, 4], [3, 6], [1, 2]]);
  contains(range, -10); contains(range, 7);
});

test('primitive calls copy caller intervals and freeze finite bounded outputs', () => {
  const a = [1, 2], b = [3, 4], before = [a.slice(), b.slice()];
  for (const operation of [f32Add, f32Sub, f32Mul, f32Div]) {
    const result = operation(a, b); assert.ok(Object.isFrozen(result));
    assert.ok(result.every(Number.isFinite)); assert.deepEqual([a, b], before);
  }
  assert.ok(Object.isFrozen(f32Sqrt(a))); assert.ok(Object.isFrozen(f32Dot3([a, a, a], [b, b, b])));
});

test('malformed, non-F32, nonfinite and unsupported domains/overflow fail explicitly', () => {
  for (const bad of [null, {}, [], [1], [2, 1], [NaN, 1], [1, Infinity], [.1, 1], Array(2), new Float32Array([1, 2]), [0, 2 ** 126]]) {
    for (const op of [f32Add, f32Sub, f32Mul, f32Div]) assert.throws(() => op(bad, [1, 1]));
  }
  for (const x of [NaN, Infinity, .1, Math.fround(1e31), {}, new Float32Array(new SharedArrayBuffer(4))]) assert.throws(() => f32Input(x));
  for (const denominator of [[0, 0], [-1, 1], [tiny, tiny], [-normal, -tiny]]) assert.throws(() => f32Div([1, 1], denominator), /denominator/);
  for (const a of [[0, 1], [-1, 1], [tiny, normal]]) assert.throws(() => f32Sqrt(a), /positive normal/);
  for (const count of [-1, NaN, Infinity]) assert.throws(() => f32WidenUlp([1, 1], count), /ULP allowance/);
  assert.throws(() => f32Mul(scalar(Math.fround(1e20)), scalar(Math.fround(1e20))));
  assert.throws(() => f32Div(scalar(Math.fround(1e29)), scalar(normal)));
  assert.throws(() => f32WidenUlp([1, 1], Number.MAX_VALUE));
  assert.throws(() => f32Dot3([[1, 1]], [[1, 1]]), /dot3/);
  assert.throws(() => f32Dot3(Array(3), Array(3)));
});

test('module stays an ASCII operation layer with no atan implementation or field/rejection certificate', () => {
  const source = readFileSync(new URL('../tools/relief-f32-ops.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /[^\x00-\x7f]|Math\.atan2?\b/);
  assert.match(source, /not a field\/rejection certificate/);
  assert.match(source, /Assumes ECMAScript correctly-rounded binary64/);
});
