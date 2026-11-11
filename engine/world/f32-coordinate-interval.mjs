import {outwardFloat32Interval} from './height-envelope.mjs';

const U = 2 ** -23, NORMAL = 2 ** -126, TINY = 2 ** -149, DIV_MAX = 2 ** 126;
const bits = new DataView(new ArrayBuffer(4));
const fail = message => { throw RangeError('F32 coordinate interval: ' + message); };

function neighbor(value, up) {
  if (value === 0) return up ? TINY : -TINY;
  bits.setFloat32(0, value);
  bits.setUint32(0, bits.getUint32(0) + ((value > 0) === up ? 1 : -1));
  const result = bits.getFloat32(0);
  if (!Number.isFinite(result)) fail('outward overflow');
  return result;
}

/** Finite outward-F32 interval; union zero whenever subnormal inputs may flush.
 * Constructor endpoints are bounds, not an additional arithmetic operation.
 */
export function interval(min, max) {
  const bound = outwardFloat32Interval(min, max);
  let lo = bound.min, hi = bound.max;
  if (lo < NORMAL && hi > -NORMAL) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  return Object.freeze({min: lo, max: hi});
}

function input(value) {
  if (!value || !Number.isFinite(value.min) || !Number.isFinite(value.max)) fail('finite bounds required');
  return interval(value.min, value.max);
}

function rounded(min, max) {
  const bound = outwardFloat32Interval(min, max);
  // Adjacent rounding plus one outward neighbor for host F64 corner error.
  return interval(neighbor(bound.min, false), neighbor(bound.max, true));
}

function product(a, b) {
  const corners = [a.min * b.min, a.min * b.max, a.max * b.min, a.max * b.max];
  return {min: Math.min(...corners), max: Math.max(...corners)};
}

/** Bounded operation models from supplied WGSL 2026-11-06 section 15.7 contract:
 * +,-,* either adjacent F32; FTZ on input/output; division 2.5 ULP for admitted
 * normal denominators; inverseSqrt 2 ULP; sqrt inherits 1/inverseSqrt; atan2
 * 4096 ULP for admitted finite normal y. These are CPU candidate bounds, NOT
 * a universal WGSL/GPU certificate or a geographic/ray-domain certificate.
 * Host Math corners use F64 approximations and an extra outward F32 neighbor.
 */
export function add(a, b) {
  a = input(a); b = input(b);
  return rounded(a.min + b.min, a.max + b.max);
}

export function sub(a, b) {
  a = input(a); b = input(b);
  return rounded(a.min - b.max, a.max - b.min);
}

export function mul(a, b) {
  const bound = product(input(a), input(b));
  return rounded(bound.min, bound.max);
}

function relative(min, max, factor) {
  // Relative allowance alone does not cover a subnormal result's ULP floor.
  return rounded(min - Math.abs(min) * factor - 4 * TINY,
    max + Math.abs(max) * factor + 4 * TINY);
}

export function div(a, b) {
  a = input(a); b = input(b);
  if (b.min <= 0 && b.max >= 0) fail('denominator includes zero or may flush');
  if (![b.min, b.max].every(v => Math.abs(v) >= NORMAL && Math.abs(v) <= DIV_MAX))
    fail('denominator outside supported normal range');
  const corners = [a.min / b.min, a.min / b.max, a.max / b.min, a.max / b.max];
  // 16u exceeds the 2.5ULP normal-result allowance; relative() adds its ULP floor.
  return relative(Math.min(...corners), Math.max(...corners), 16 * U);
}

export function sqrt(a) {
  a = input(a);
  if (!(a.min > 0)) fail('sqrt requires strictly positive nonflushing inputs');
  const lo = Math.sqrt(a.min), hi = Math.sqrt(a.max);
  if (![1 / lo, 1 / hi].every(v => Number.isFinite(v) && v >= NORMAL && Number.isFinite(Math.fround(v))))
    fail('inverse root must be finite normal');
  // Covers reciprocal propagation of inverseSqrt's 2ULP plus division's 2.5ULP.
  return relative(lo, hi, 16 * U);
}

export function dot3(aVec, bVec) {
  if (!Array.isArray(aVec) || !Array.isArray(bVec) || aVec.length !== 3 || bVec.length !== 3)
    fail('dot3 requires two three-interval vectors');
  const terms = Array.from({length: 3}, (_, i) => product(input(aVec[i]), input(bVec[i])));
  const scale = terms.reduce((sum, t) => sum + Math.max(Math.abs(t.min), Math.abs(t.max)), 0);
  const n = 32, gamma = n * U / (1 - n * U);
  // Absolute term scale, not the potentially cancelling dot result. Inputs
  // already include FTZ alternatives; reserve also covers internal flushes.
  // Contract: this three-product sum, addition reassociation and accurate FMA,
  // <=32 rounding/input events; no arbitrary algebraically inserted terms.
  const reserve = gamma * scale + n * NORMAL * Math.max(1, scale) / (1 - n * U);
  return rounded(terms.reduce((sum, t) => sum + t.min, 0) - reserve,
    terms.reduce((sum, t) => sum + t.max, 0) + reserve);
}

export function atan2PositiveX(y, x) {
  y = input(y); x = input(x);
  if (x.min < NORMAL || x.max > DIV_MAX) fail('atan2 x must be supported positive normal');
  if (!(y.min >= NORMAL || y.max <= -NORMAL)) fail('atan2 y crosses zero or may flush');
  const corners = [Math.atan2(y.min, x.min), Math.atan2(y.min, x.max),
    Math.atan2(y.max, x.min), Math.atan2(y.max, x.max)];
  const min = Math.min(...corners), max = Math.max(...corners);
  const factor = 2 ** -10, flush = 32 * NORMAL;
  const reserve = Math.max(Math.abs(min), Math.abs(max)) * factor + flush;
  // No mathematical-range clamp: allowed numerical error can exceed +/-pi/2.
  return rounded(min - reserve, max + reserve);
}
