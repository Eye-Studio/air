// Diagnostic geometry set, NOT canonical f32 DDA ownership or quality acceptance.
export const MAX_ORACLE_TRIANGLES = 4096;
const bits = new DataView(new ArrayBuffer(8));

function dyadic(value) {
  bits.setFloat64(0, value);
  const word = bits.getBigUint64(0);
  const exponent = Number((word >> 52n) & 2047n);
  let n = word & ((1n << 52n) - 1n);
  if (exponent) n |= 1n << 52n;
  if (word >> 63n) n = -n;
  return { n, e: exponent ? exponent - 1075 : -1074 };
}

function snapshot(values, name, maxLength) {
  if ((!Array.isArray(values) && !ArrayBuffer.isView(values))
      || !Number.isSafeInteger(values.length) || values.length > maxLength) {
    throw new TypeError(`${name}: bounded numeric array required`);
  }
  const copy = Array.from(values);
  if (!copy.every(x => typeof x === 'number' && Number.isFinite(x))) {
    throw new TypeError(`${name}: finite numbers required`);
  }
  return copy;
}

function grid(values) {
  const parts = values.map(dyadic);
  let exponent = 0;
  for (const p of parts) if (p.n !== 0n) exponent = Math.min(exponent, p.e);
  return { exponent, values: parts.map(p => p.n << BigInt(p.e - exponent)) };
}
const sub = (a, b) => a.map((x, i) => x - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const bitLength = n => (n < 0n ? -n : n).toString(2).length;

function approximateRatio(n, d, exponent) {
  const ns = Math.max(0, bitLength(n) - 53), ds = Math.max(0, bitLength(d) - 53);
  let mantissa = Number(n >> BigInt(ns)) / Number(d >> BigInt(ds));
  let power = exponent + ns - ds;
  // Avoid intermediate overflow at 2^1024 or premature subnormal underflow.
  if (power > 1024) return Infinity;
  if (power < -1075) return 0;
  if (power > 1023) { mantissa *= 2; power--; }
  if (power < -1074) { mantissa /= 2; power++; }
  return mantissa * 2 ** power;
}

function windingNormal(e1, e2) {
  const n = cross(e1, e2);
  const shift = Math.max(0, ...n.map(bitLength)) - 1;
  const scale = v => {
    const sign = v < 0n ? -1 : 1;
    return sign * approximateRatio(v < 0n ? -v : v, 1n, -shift);
  };
  const scaled = n.map(scale), length = Math.hypot(...scaled);
  return scaled.map(v => v / length);
}

/**
 * Exact membership and nearest-set selection for the supplied IEEE754 values.
 * Returns [{sourceIndex, normal: [x,y,z], t}] in source triangle order.
 * Direction must be normalized (length within 1e-12); it is never renormalized.
 * Triangle boundaries are closed; optional [minT,maxT) is applied BEFORE nearest
 * selection. Parallel/degenerate triangles have no isolated hit, t stays positive.
 * Approximate t can overflow to Infinity or underflow to zero.
 * All inputs are copied per call: no mutable-mesh identity cache is trusted.
 */
export function rayTriangleNearestSet(mesh, origin, direction, interval = {}) {
  const { minT = 0, maxT = Infinity } = interval;
  if (!(typeof minT === 'number' && Number.isFinite(minT) && minT >= 0
      && typeof maxT === 'number' && maxT > minT && (Number.isFinite(maxT) || maxT === Infinity)))
    throw new RangeError('Valid half-open ray interval required');
  const positions = snapshot(mesh?.positions, 'positions', MAX_ORACLE_TRIANGLES * 9);
  const indices = snapshot(mesh?.indices, 'indices', MAX_ORACLE_TRIANGLES * 3);
  const o = snapshot(origin, 'origin', 3), d = snapshot(direction, 'direction', 3);
  if (positions.length % 3 || indices.length % 3 || o.length !== 3 || d.length !== 3
      || !indices.every(i => Number.isSafeInteger(i) && i >= 0 && i < positions.length / 3)) {
    throw new RangeError('Malformed triangle indices, positions or ray dimensions');
  }
  if (Math.abs(Math.hypot(...d) - 1) > 1e-12) {
    throw new RangeError('Nondegenerate normalized direction required');
  }
  const pg = grid([...positions, ...o]), dg = grid(d);
  const minimum = dyadic(minT), maximum = maxT === Infinity ? null : dyadic(maxT);
  const compareBound = (n, denominator, bound) => {
    if (bound.n === 0n) return n;
    const shift = pg.exponent - dg.exponent - bound.e;
    return shift >= 0 ? (n << BigInt(shift)) - denominator * bound.n
      : n - ((denominator * bound.n) << BigInt(-shift));
  };
  const point = i => pg.values.slice(i * 3, i * 3 + 3);
  const rayOrigin = pg.values.slice(positions.length), rayDirection = dg.values;
  let nearest = null, selected = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = point(indices[i]), e1 = sub(point(indices[i + 1]), a),
      e2 = sub(point(indices[i + 2]), a);
    const p = cross(rayDirection, e2), det = dot(e1, p);
    if (det === 0n) continue;
    const s = sub(rayOrigin, a), q = cross(s, e1), sign = det < 0n ? -1n : 1n;
    const denominator = det * sign, u = dot(s, p) * sign,
      v = dot(rayDirection, q) * sign, numerator = dot(e2, q) * sign;
    if (u < 0n || v < 0n || u + v > denominator || numerator <= 0n) continue;
    if (compareBound(numerator, denominator, minimum) < 0n
        || (maximum && compareBound(numerator, denominator, maximum) >= 0n)) continue;
    const comparison = nearest === null ? -1n
      : numerator * nearest.denominator - nearest.numerator * denominator;
    if (comparison > 0n) continue;
    if (comparison < 0n) { nearest = { numerator, denominator }; selected = []; }
    selected.push({ sourceIndex: i / 3, e1, e2, numerator, denominator });
  }
  // No f64 geometry outputs are evaluated until exact selection is complete.
  return selected.map(hit => ({ sourceIndex: hit.sourceIndex, normal: windingNormal(hit.e1, hit.e2),
    t: approximateRatio(hit.numerator, hit.denominator, pg.exponent - dg.exponent) }));
}
