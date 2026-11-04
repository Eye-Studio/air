const U = 2 ** -23, MIN = 2 ** -126, LIMIT = 2 ** 40;
const xyz = v => v && ['x', 'y', 'z'].every(k => typeof v[k] === 'number' && Number.isFinite(v[k]) && Math.abs(v[k]) <= LIMIT);
const array = v => [v.x, v.y, v.z];
const wrap = a => ((a + 180) % 360 + 360) % 360 - 180;

// Preparation/diagnostic model only: broad per-operation envelopes, not a
// proof for all WGSL reassociations, compiler transformations or backends.
function inflated(lo, hi) {
  const pad = 16 * U * Math.max(Math.abs(lo), Math.abs(hi)) + MIN;
  if (![lo, hi, pad].every(Number.isFinite)) throw RangeError('Arithmetic domain');
  return [lo - pad, hi + pad];
}
const exact = x => [x, x];
const add = (a, b) => inflated(a[0] + b[0], a[1] + b[1]);
const sub = (a, b) => inflated(a[0] - b[1], a[1] - b[0]);
function mul(a, b) {
  const p = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
  return inflated(Math.min(...p), Math.max(...p));
}
function square(a) {
  const p = [a[0] ** 2, a[1] ** 2];
  const result = inflated(a[0] <= 0 && a[1] >= 0 ? 0 : Math.min(...p), Math.max(...p));
  result[0] = Math.max(0, result[0]); return result;
}
function sqrt(a) {
  if (a[0] < 0 || !(a[1] >= 0)) throw RangeError('Square root domain');
  const result = inflated(Math.sqrt(a[0]), Math.sqrt(a[1]));
  result[0] = Math.max(0, result[0]); return result;
}
function div(a, b) {
  if (b[0] <= MIN && b[1] >= -MIN) throw RangeError('Division domain');
  return mul(a, inflated(1 / b[1], 1 / b[0]));
}
const sum = values => values.reduce(add, exact(0));
const dot = (a, b) => sum(a.map((v, i) => mul(v, b[i])));
const norm = v => sqrt(sum(v.map(square)));
const scale = (v, x) => v.map(n => mul(n, x));
const minus = (a, b) => a.map((n, i) => sub(n, b[i]));
const plus = (a, b) => a.map((n, i) => add(n, b[i]));
const normalize = v => { const length = norm(v); return v.map(n => div(n, length)); };
const envelope = a => Object.freeze({ minimum: a[0], maximum: a[1] });

function reference(frame, position) {
  const c = array(frame.camera), b = array(frame.bodyCenter), p = array(position);
  const up = c.map((v, i) => v - b[i]), length = Math.hypot(...up);
  if (!(length > 0)) throw RangeError('Camera radial domain');
  up.forEach((_, i) => { up[i] /= length; });
  const d = p.map((v, i) => v - c[i]), vertical = d.reduce((s, v, i) => s + v * up[i], 0);
  const tangent = d.map((v, i) => v - up[i] * vertical), h = frame.cameraHeight + vertical, r = frame.radius;
  const tt = tangent.reduce((s, v) => s + v * v, 0);
  const height = (h * (2 * r + h) + tt) / (Math.sqrt((r + h) ** 2 + tt) + r);
  const body = up.map((v, i) => v * (r + frame.cameraHeight) + d[i]), radius = Math.hypot(...body);
  if (!(radius > 0)) throw RangeError('Query radial domain');
  return Object.freeze({ radialHeightM: height, latitudeDeg: Math.asin(Math.max(-1, Math.min(1, body[1] / radius))) * 180 / Math.PI,
    longitudeDeg: Math.atan2(body[0], body[2]) * 180 / Math.PI });
}

/** Real uploaded source/view owner plus EXPLICIT uncertainty of the query position.
 * Does not infer the error of ro+rd*t, skinned positions, or secondary-ray offsets.
 */
export function createReliefWorldQuery(owner, record) {
  if (!owner || typeof owner.isCurrent !== 'function' || !owner.isCurrent(record, { submitted: false })) {
    throw TypeError('Current owned world-frame record required');
  }
  function evaluate({ position, positionErrorM } = {}) {
      const unsupported = reason => Object.freeze({ kind: 'unsupported', reason,
        runtimeAdmitted: false, gpuErrorCertified: false, rootAdmitted: false });
      if (!owner.isCurrent(record, { submitted: false })) return unsupported('stale-world-frame');
      if (!xyz(position) || typeof positionErrorM !== 'number' || !Number.isFinite(positionErrorM)
        || positionErrorM < 0 || positionErrorM > LIMIT) return unsupported('explicit-query-position-error-required');
      const p = Object.freeze({ x: position.x, y: position.y, z: position.z });
      try {
        const packed = record.packed;
        if (!xyz(packed.camera) || !xyz(packed.bodyCenter) || !(packed.radius > 0) || packed.radius > LIMIT
          || !Number.isFinite(packed.cameraHeight) || Math.abs(packed.cameraHeight) > LIMIT) return unsupported('world-domain');
        const positionIntervals = array(p).map(v => [v - positionErrorM, v + positionErrorM]);
        const c = array(packed.camera).map(exact), b = array(packed.bodyCenter).map(exact);
        const up = normalize(minus(c, b)), d = minus(positionIntervals, c);
        const vertical = dot(d, up), tangent = minus(d, scale(up, vertical));
        const h = add(exact(packed.cameraHeight), vertical), r = exact(packed.radius);
        const tt = sum(tangent.map(square));
        const radial = div(add(mul(h, add(mul(r, exact(2)), h)), tt), add(sqrt(add(square(add(r, h)), tt)), r));
        const direction = normalize(plus(scale(up, add(r, exact(packed.cameraHeight))), d));
        const nominal = reference(record.cpu, p);
        const y = direction[1].map(v => Math.max(-1, Math.min(1, v)));
        // Engineering floor from WGSL's absolute allowance. The inherited
        // alternative may be worse: this is deliberately NOT certification.
        const latitude = inflated((Math.asin(y[0]) - .00391) * 180 / Math.PI,
          (Math.asin(y[1]) + .00391) * 180 / Math.PI);
        const x = direction[0], z = direction[2];
        if ([x, z].some(a => a[0] <= MIN && a[1] >= -MIN)) return unsupported('longitude-intrinsic-unbounded-axis');
        const angles = [Math.atan2(x[0], z[0]), Math.atan2(x[0], z[1]),
          Math.atan2(x[1], z[0]), Math.atan2(x[1], z[1])];
        // 4096 ULP at any angle in [-pi, pi] is at most 2^-10 radians.
        const longitudeErrorDeg = Math.max(...angles.map(a => Math.abs(wrap(a * 180 / Math.PI - nominal.longitudeDeg))))
          + 2 ** -10 * 180 / Math.PI + 16 * U * 360;
        if (!owner.isCurrent(record, { submitted: false })) return unsupported('stale-world-frame');
        return Object.freeze({ kind: 'engineering-bound', model: 'relief-world-query-f32-interval-engineering-v1',
          runtimeAdmitted: false, gpuErrorCertified: false, rootAdmitted: false, sourceState: record.sourceState,
          frameSerial: record.frameSerial, viewOrdinal: record.viewOrdinal, slot: record.slot, position: p, positionErrorM,
          reference: nominal, radialHeight: envelope(radial), latitude: envelope(latitude),
          radialErrorM: Math.max(Math.abs(radial[0] - nominal.radialHeightM), Math.abs(radial[1] - nominal.radialHeightM)),
          latitudeErrorDeg: Math.max(Math.abs(latitude[0] - nominal.latitudeDeg), Math.abs(latitude[1] - nominal.latitudeDeg)),
          longitudeErrorDeg: Math.min(180, longitudeErrorDeg),
          queryProducerCertified: false, fallbackReason: 'engineering-profile-not-root-certificate' });
      } catch {
        return unsupported('world-query-arithmetic-domain');
      }
  }
  return Object.freeze({
    model: 'relief-world-query-owner-v1', evaluate,
    evaluateRay({ origin, direction, parameter, originErrorM, directionError, parameterError } = {}) {
      const unsupported = reason => Object.freeze({ kind: 'unsupported', reason,
        runtimeAdmitted: false, gpuErrorCertified: false, rootAdmitted: false });
      if (!owner.isCurrent(record, { submitted: false })) return unsupported('stale-world-frame');
      if (!xyz(origin) || !xyz(direction) || typeof parameter !== 'number' || !Number.isFinite(parameter) || Math.abs(parameter) > LIMIT
        || ![originErrorM, directionError, parameterError].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= LIMIT)) {
        return unsupported('explicit-ray-input-errors-required');
      }
      const o = array(origin), d = array(direction);
      try {
        const positions = o.map((n, i) => add([n - originErrorM, n + originErrorM],
          mul([d[i] - directionError, d[i] + directionError], [parameter - parameterError, parameter + parameterError])));
        const nominal = o.map((n, i) => n + d[i] * parameter);
        const error = Math.max(...positions.flatMap((p, i) => [Math.abs(p[0] - nominal[i]), Math.abs(p[1] - nominal[i])]));
        const result = evaluate({ position: { x: nominal[0], y: nominal[1], z: nominal[2] }, positionErrorM: error });
        if (result.kind !== 'engineering-bound') return result;
        const speed = Math.hypot(...d) + Math.sqrt(3) * directionError;
        if (!Number.isFinite(speed) || !(speed > 0) || !(Math.hypot(...d) > 0)) return unsupported('ray-speed-domain');
        return Object.freeze({ ...result, ray: Object.freeze({
          origin: Object.freeze({ x: o[0], y: o[1], z: o[2] }),
          direction: Object.freeze({ x: d[0], y: d[1], z: d[2] }),
          parameter, originErrorM, directionError, parameterError,
          speedUpperBound: speed * (1 + 64 * Number.EPSILON),
          parameterUnit: 'caller-ray-parameter-not-necessarily-metres' }) });
      } catch { return unsupported('ray-position-arithmetic-domain'); }
    },
  });
}
