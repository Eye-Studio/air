const bits = new DataView(new ArrayBuffer(8));
const arrayBufferLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
const uncertain = Symbol('Point frame interval domain uncertain');
function neighbour(value, up) {
  if (!Number.isFinite(value)) throw RangeError('Point frame interval overflow');
  if (value === 0) return up ? Number.MIN_VALUE : -Number.MIN_VALUE;
  bits.setFloat64(0, value);
  const word = bits.getBigUint64(0);
  bits.setBigUint64(0, (value > 0) === up ? word + 1n : word - 1n);
  const result = bits.getFloat64(0);
  if (!Number.isFinite(result)) throw RangeError('Point frame interval overflow');
  return result;
}
function outward(lo, hi, ulps = 1) {
  for (let i = 0; i < ulps; i++) { lo = neighbour(lo, false); hi = neighbour(hi, true); }
  return [lo, hi];
}
const constant = n => [n, n];
const add = (a, b) => outward(a[0] + b[0], a[1] + b[1]);
const sub = (a, b) => outward(a[0] - b[1], a[1] - b[0]);
function mul(a, b) {
  const p = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
  return outward(Math.min(...p), Math.max(...p));
}
function square(a) {
  const p = a[0] * a[0], q = a[1] * a[1];
  const lower = a[0] <= 0 && a[1] >= 0 ? 0 : Math.min(p, q);
  const r = outward(lower, Math.max(p, q)); r[0] = Math.max(0, r[0]); return r;
}
function divide(a, b) {
  if (!(b[0] > 0)) throw uncertain;
  return mul(a, outward(1 / b[1], 1 / b[0]));
}
const jet = (value, derivative = constant(0)) => ({ v: value, d: derivative });
const fixed = n => jet(constant(n));
const plus = (a, b) => jet(add(a.v, b.v), add(a.d, b.d));
const minus = (a, b) => jet(sub(a.v, b.v), sub(a.d, b.d));
const times = (a, b) => jet(mul(a.v, b.v), add(mul(a.d, b.v), mul(a.v, b.d)));
const squared = a => jet(square(a.v), mul(mul(constant(2), a.v), a.d));
const quotient = (a, b) => jet(divide(a.v, b.v), divide(sub(mul(a.d, b.v), mul(a.v, b.d)), square(b.v)));
function root(a) {
  if (!(a.v[0] > 0)) throw uncertain;
  const v = outward(Math.sqrt(a.v[0]), Math.sqrt(a.v[1]), 8);
  return jet(v, divide(a.d, mul(constant(2), v)));
}
function angle(a, b) {
  if (!(b.v[0] > 0)) throw uncertain;
  const ratio = divide(a.v, b.v);
  const v = outward(Math.atan(ratio[0]), Math.atan(ratio[1]), 8);
  return jet(v, divide(sub(mul(b.v, a.d), mul(a.v, b.d)), add(square(a.v), square(b.v))));
}
// Shared by the diagnostic field-derivative composition: do not discard the
// projection enclosure by switching back to ordinary rounded scalar algebra.
export const pointFrameIntervalArithmetic = Object.freeze({
  add, subtract: sub, multiply: mul, square, divide,
  sqrt: value => root(jet(value)).v,
});
const finite = n => typeof n === 'number' && Number.isFinite(n);
function vector(value) {
  if (!value || typeof value !== 'object') throw TypeError('Point frame vector');
  return ['x', 'y', 'z'].map(key => {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (!property || !Object.hasOwn(property, 'value') || !finite(property.value) || Math.abs(property.value) > 1e12) {
      throw TypeError('Point frame finite bounded data vector');
    }
    return property.value;
  });
}

/** Values and d/dt of the exact-real stored-f32 frame expression, not GPU f32
 * execution. Algebraic operations expand to neighbouring f64 numbers (gradual
 * underflow assumed). sqrt/atan receive eight-ULP heuristic widening, NOT a
 * certified libm bound. No source-height, mask, first-root or normal claim.
 * Non-positive/uncertain H or latitude denominator returns null; malformed,
 * unbounded inputs and arithmetic overflow throw. t is not distance for nonunit
 * direction. Input limits: |vectors/frame|<=1e12, |grid scale|<=1e9, t<=1e12.
 */
function boundPointFrameDomain({ frame, origin, directions, tRange } = {}) {
  if (!(frame instanceof Float32Array) || frame.length !== 32) throw TypeError('Point frame F32x32 required');
  try { arrayBufferLength.call(frame.buffer); } catch { throw TypeError('Shared point frame forbidden'); }
  const f = Float64Array.from(frame);
  if (!f.every(n => finite(n) && Math.abs(n) <= 1e12) || f[28] !== 1 || f[29] !== 3855
    || !(f[3] > 0) || Math.abs(f[20]) > 1 || Math.abs(f[21]) > 1
    || ![f[7], f[11]].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)
    || !(f[15] >= 1 && f[15] <= Math.min(f[7] - 1, f[11] - 1) / 2)
    || ![f[18], f[19]].every(n => n !== 0 && Math.abs(n) <= 1e9)
    || ![4, 8, 12].every(i => { const n = Math.hypot(f[i], f[i + 1], f[i + 2]); return n > 0 && n <= 2; })) {
    throw TypeError('Point frame contract/domain');
  }
  const o = vector(origin);
  if (!Array.isArray(tRange) || tRange.length !== 2 || !tRange.every(finite)
    || !(tRange[0] >= 0 && tRange[1] >= tRange[0] && tRange[1] <= 1e12)) throw TypeError('Point frame t range');
  try {
    const t = jet([tRange[0], tRange[1]], constant(1));
    const q = o.map((value, i) => minus(plus(fixed(value), times(jet(directions[i]), t)), fixed(f[i])));
    const dot = offset => q.reduce((sum, value, i) => plus(sum, times(value, fixed(f[offset + i]))), fixed(0));
    const x = dot(4), y = dot(8), z = plus(fixed(f[3]), dot(12));
    const s = fixed(f[20]), c = fixed(f[21]), h = minus(times(c, z), times(s, y));
    if (!(h.v[0] > 0)) return null;
    const correction = quotient(squared(x), plus(root(plus(squared(h), squared(x))), h));
    const latitudeA = minus(y, times(s, correction)), latitudeB = plus(z, times(c, correction));
    const coordinates = [plus(fixed(f[16]), times(angle(x, h), fixed(f[18]))),
      plus(fixed(f[17]), times(angle(latitudeA, latitudeB), fixed(f[19])))];
    const ranges = key => Object.freeze({ x: Object.freeze(coordinates[0][key]), y: Object.freeze(coordinates[1][key]) });
    return Object.freeze({ coordinate: ranges('v'), derivative: ranges('d') });
  } catch (error) { if (error === uncertain) return null; throw error; }
}

export function boundPointFrameSegment({ frame, origin, direction, tRange } = {}) {
  return boundPointFrameDomain({ frame, origin, directions: vector(direction).map(constant), tRange });
}

/** Continuous stored-coefficient ray bundle, NOT a GPU rounding certificate.
 * Each direction component varies independently in its supplied interval.
 * Shares the scalar path's outward algebra and heuristic libm widening. */
export function boundPointFrameRayBundle({ frame, origin, directionBounds, tRange } = {}) {
  if (!Array.isArray(directionBounds) || directionBounds.length !== 3
    || directionBounds.some(range => !Array.isArray(range) || range.length !== 2
      || !range.every(n => finite(n) && Math.abs(n) <= 1e12) || range[0] > range[1]))
    throw TypeError('Point frame direction interval bounds');
  return boundPointFrameDomain({ frame, origin, directions: directionBounds.map(range => range.slice()), tRange });
}
