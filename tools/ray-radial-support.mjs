/** NUMERICAL QA ONLY. F64/JS padding is not a portable WGSL/math certificate. */
import { intervalAdd as add, intervalSub as sub, intervalMul as mul,
  nextDown, nextUp } from './composed-height-interval.mjs';

const fixed = x => [x, x];
function pad(lo, hi, scale = 1) {
  const guard = 4096 * Number.EPSILON * Math.max(1, Math.abs(lo), Math.abs(hi), scale);
  const r = [nextDown(lo - guard), nextUp(hi + guard)];
  if (!r.every(Number.isFinite)) throw RangeError('Numerical QA arithmetic overflow');
  return r;
}
function vector(value, name, f32 = false) {
  if (!Array.isArray(value) || value.length !== 3
      || !value.every(v => Number.isFinite(v) && (f32 ? Math.fround(v) === v : Math.abs(v) <= 1e9))) {
    throw TypeError(`Invalid ${name} vector`);
  }
  return [...value];
}
function square(a) {
  const r = mul(a, a);
  return [a[0] <= 0 && a[1] >= 0 ? 0 : Math.max(0, r[0]), r[1]];
}
const dot = (a, b) => a.reduce((sum, v, i) => add(sum, mul(v, b[i])), [0, 0]);
function quadraticRange(a, b, c) {
  const evaluate = t => add(mul(add(mul(fixed(a), t), fixed(b)), t), fixed(c));
  const values = [evaluate([0, 0]), evaluate([1, 1])];
  if (a !== 0) {
    const v = -b / (2 * a);
    // Pad the division before evaluating; the true vertex may straddle an end.
    if (Number.isFinite(v)) {
      const vertex = pad(v, v);
      const lo = Math.max(0, vertex[0]), hi = Math.min(1, vertex[1]);
      if (lo <= hi) values.push(evaluate([lo, hi]));
    }
  }
  return [Math.min(...values.map(v => v[0])), Math.max(...values.map(v => v[1]))];
}

/** Bound canonical globalReliefRadialAltitude along one closed forward ray segment. */
export function rayRadialSupport(frame, ray) {
  const { radius: R, cameraHeight } = frame || {};
  if (!(Number.isFinite(R) && R > 12000 && R <= 1e10 && Math.fround(R) === R)
      || !Number.isFinite(cameraHeight) || Math.fround(cameraHeight) !== cameraHeight
      || Math.abs(cameraHeight) > 1e9 || R + cameraHeight <= 0) throw RangeError('Invalid F32 radial frame');
  const camera = vector(frame.cameraPosition, 'cameraPosition', true);
  const center = vector(frame.bodyCenter, 'bodyCenter', true);
  const offset = camera.map((v, i) => v - center[i]), length = Math.hypot(...offset);
  if (!(length > 0 && Number.isFinite(length))) throw RangeError('Noncentral radial frame required');
  const up = offset.map(v => fixed(v / length));
  const { minimumT, maximumT } = ray || {};
  if (![minimumT, maximumT].every(Number.isFinite) || minimumT < 0 || minimumT > maximumT) {
    throw RangeError('Finite ordered nonnegative ray parameters required');
  }
  const origin = vector(ray.origin, 'origin'), direction = vector(ray.direction, 'direction');
  if (!direction.some(v => v !== 0)) throw RangeError('Nondegenerate ray direction required');
  for (const t of [minimumT, maximumT]) {
    if (!origin.every((v, i) => Number.isFinite(v + direction[i] * t)
        && Math.abs(v + direction[i] * t) <= 1e9)) throw RangeError('Ray endpoint exceeds bounded coordinates');
  }
  // Normalize t to u in [0,1]. This retains the ray correlation while avoiding
  // overflow of t*t for a very small direction and very large finite t.
  const start = origin.map((v, i) => add(fixed(v), mul(fixed(direction[i]), fixed(minimumT))));
  const travel = direction.map(v => mul(fixed(v), sub(fixed(maximumT), fixed(minimumT))));
  const d = start.map((v, i) => sub(v, fixed(camera[i])));
  const h0 = add(fixed(cameraHeight), dot(d, up)), b = dot(travel, up);
  const t0 = d.map((v, i) => sub(v, mul(up[i], sub(h0, fixed(cameraHeight)))));
  const t1 = travel.map((v, i) => sub(v, mul(up[i], b)));
  const sumSquares = values => values.reduce((sum, v) => add(sum, square(v)), [0, 0]);
  const A = add(square(b), sumSquares(t1));
  const B = mul(fixed(2), add(mul(add(fixed(R), h0), b), dot(t0, t1)));
  const C = add(mul(h0, add(fixed(2 * R), h0)), sumSquares(t0));
  // u and u*u are nonnegative: coefficient-wise endpoints bound the entire
  // polynomial, without treating the correlated h/tangent values as an AABB.
  const lower = quadraticRange(Math.max(0, A[0]), B[0], C[0]);
  const upper = quadraticRange(A[1], B[1], C[1]);
  const scale = Math.max(R * R, ...d.map(v => Math.max(...v.map(Math.abs)) ** 2),
    ...travel.map(v => Math.max(...v.map(Math.abs)) ** 2));
  const n = pad(lower[0], upper[1], scale);
  // N >= -R*R analytically. If roundoff includes the body center, retain the
  // full lower altitude -R rather than dividing by an uncertain sqrt argument.
  // The altitude map is increasing. Evaluate endpoint rounding with generous
  // numerical-QA padding; clamp only the analytically nonnegative radicand.
  const transform = value => value <= -R * R ? -R
    : value / (Math.sqrt(Math.max(0, R * R + value)) + R);
  const interval = pad(transform(n[0]), transform(n[1]), R);
  return Object.freeze({ interval: Object.freeze(interval), mappingCertificate: false,
    portableWgslCertificate: false, canRejectRay: false });
}
