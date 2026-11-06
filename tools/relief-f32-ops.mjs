// Bounded operation envelopes only, not a field/rejection certificate.
// Contract: https://www.w3.org/TR/2026/CRD-WGSL-20260825/#floating-point-accuracy
// Assumes ECMAScript correctly-rounded binary64 +,-,*,/ and Math.fround.
// Math.sqrt is only a seed: inverse-sqrt brackets are checked with exact dyadics.
import { intervalAdd, intervalSub, intervalMul, outwardF32, nextUp, nextDown } from './composed-height-interval.mjs';

const normal = 2 ** -126, tiny = 2 ** -149, limit = 1e30;
const check = (ok, text) => { if (!ok) throw Error(`Relief F32 ops: unsupported ${text}`); };
function flush([lo, hi]) {
  if (lo < normal && hi > 0 || lo < 0 && hi > -normal) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  return [lo === 0 ? -0 : lo, hi === 0 ? 0 : hi];
}
function input(a) {
  check(Array.isArray(a) && a.length === 2 && Number.isFinite(a[0]) && Number.isFinite(a[1])
    && Math.fround(a[0]) === a[0] && Math.fround(a[1]) === a[1]
    && a[0] <= a[1] && Math.max(Math.abs(a[0]), Math.abs(a[1])) <= limit, 'finite bounded F32 interval');
  return flush([a[0], a[1]]);
}
function rounded(a) {
  const result = flush(outwardF32(a));
  check(result.every(v => Number.isFinite(v) && Math.abs(v) <= limit), 'output range/overflow');
  return Object.freeze(result);
}
const bits = value => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, value); return b.getUint32(0); };
const fromBits = value => { const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, value); return b.getFloat32(0); };
function ulp(a) {
  const magnitude = Math.max(Math.abs(a[0]), Math.abs(a[1]));
  const exponent = bits(magnitude) >>> 23 & 255;
  // Above-side spacing is conservative also exactly at a power-of-two boundary.
  return exponent ? 2 ** (exponent - 150) : tiny;
}

export function f32Input(x) {
  check(typeof x === 'number', 'F32 scalar input');
  return Object.freeze(input([x, x]));
}
export function f32Add(a, b) { return rounded(intervalAdd(input(a), input(b))); }
export function f32Sub(a, b) { return rounded(intervalSub(input(a), input(b))); }
export function f32Mul(a, b) { return rounded(intervalMul(input(a), input(b))); }

export function f32WidenUlp(a, count) {
  const range = input(a);
  check(Number.isFinite(count) && count >= 0, 'nonnegative finite ULP allowance');
  if (count === 0) return Object.freeze(range);
  const error = intervalMul([count, count], [ulp(range), ulp(range)])[1];
  check(Number.isFinite(error), 'ULP widening overflow');
  return rounded(intervalAdd(range, [-error, error]));
}

export function f32Div(a, b) {
  const numerator = input(a), denominator = input(b);
  check((denominator[0] >= normal || denominator[1] <= -normal)
    && Math.max(Math.abs(denominator[0]), Math.abs(denominator[1])) <= 2 ** 126,
  'division denominator: nonzero normal interval within [2^-126,2^126] in magnitude');
  const values = numerator.flatMap(x => denominator.map(y => x / y));
  check(values.every(Number.isFinite), 'division overflow');
  // Adjacent doubles enclose each correctly-rounded F64 quotient, including
  // a dyadic quotient that is not exactly representable in binary64.
  const real = [nextDown(Math.min(...values)), nextUp(Math.max(...values))];
  return f32WidenUlp(rounded(real), 2.5);
}

function dyadic(value) {
  const raw = bits(value), exponent = raw >>> 23 & 255;
  return { n: BigInt((raw & 0x7fffff) + (exponent ? 0x800000 : 0)), e: exponent ? exponent - 150 : -149 };
}
function invCompare(x, r) {
  const a = dyadic(x), b = dyadic(r), n = a.n * b.n * b.n, e = a.e + 2 * b.e;
  const left = e >= 0 ? n << BigInt(e) : n, right = e >= 0 ? 1n : 1n << BigInt(-e);
  return left < right ? -1 : left > right ? 1 : 0;
}
function invSqrtBracket(x) {
  const seed = Math.fround(1 / Math.sqrt(x)), raw = bits(seed);
  if (seed > 0 && Number.isFinite(seed)) {
    const cmp = invCompare(x, seed);
    if (cmp === 0) return [seed, seed];
    const lo = cmp < 0 ? seed : fromBits(raw - 1), hi = cmp > 0 ? seed : fromBits(raw + 1);
    if (lo > 0 && Number.isFinite(hi) && invCompare(x, lo) <= 0 && invCompare(x, hi) >= 0) return [lo, hi];
  }
  // A deterministic fallback makes seed accuracy irrelevant to soundness.
  let lo = 0, hi = 0x7f7fffff;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2), cmp = invCompare(x, fromBits(mid));
    if (cmp === 0) return [fromBits(mid), fromBits(mid)];
    if (cmp < 0) lo = mid; else hi = mid;
  }
  check(invCompare(x, fromBits(lo)) <= 0 && invCompare(x, fromBits(hi)) >= 0, 'inverse-sqrt bracket');
  return [fromBits(lo), fromBits(hi)];
}

export function f32Sqrt(a) {
  const range = input(a);
  check(range[0] >= normal, 'sqrt strictly positive normal input interval');
  const lower = invSqrtBracket(range[1])[0], upper = invSqrtBracket(range[0])[1];
  const inverse = f32WidenUlp([lower, upper], 2);
  return f32Div([1, 1], inverse);
}

export function f32Dot3(a, b) {
  check(Array.isArray(a) && Array.isArray(b) && a.length === 3 && b.length === 3, 'dot3 interval vectors');
  const products = [0, 1, 2].map(i => f32Mul(a[i], b[i]));
  const outputs = [];
  // Outward F32 intervals contain unrounded values too. Thus every node's hull
  // includes either rounding or contraction, without assuming F64 FMA exactness.
  for (const [i, j, k] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    outputs.push(f32Add(f32Add(products[i], products[j]), products[k]));
    outputs.push(f32Add(products[i], f32Add(products[j], products[k])));
  }
  return rounded([Math.min(...outputs.map(a => a[0])), Math.max(...outputs.map(a => a[1]))]);
}
