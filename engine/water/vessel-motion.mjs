const keys = ['x', 'y', 'z'];
const zero = Object.freeze({ x: 0, y: 0, z: 0 });

export function vesselMotionChangesGeometry(vessel, motion, tolerance) {
  if (!Number.isFinite(tolerance) || tolerance <= 0) throw new RangeError('motion tolerance must be positive');
  if (motion.angle === 0) return false;
  const q = motion.poseAt(0).orientation;
  const axis = { x: 2 * (q.x * q.y - q.z * q.w),
    y: 1 - 2 * (q.x * q.x + q.z * q.z), z: 2 * (q.y * q.z + q.x * q.w) };
  const w = motion.angularVelocity, speed = Math.hypot(w.x, w.y, w.z);
  const offAxis = Math.hypot(w.y * axis.z - w.z * axis.y,
    w.z * axis.x - w.x * axis.z, w.x * axis.y - w.y * axis.x) / speed;
  const errorBound = Math.max(vessel.height, vessel.outerRadius) * motion.angle * offAxis;
  return !(offAxis <= Number.EPSILON * 16 && Number.isFinite(errorBound)
    && errorBound <= tolerance * .001);
}
function vector(v, label) {
  if (!v || !keys.every(k => Number.isFinite(v[k]))) throw new TypeError(`${label} must be finite`);
  return v;
}

export function normalizeVesselQuaternion(q) {
  if (!q || ![...keys, 'w'].every(k => Number.isFinite(q[k]))) throw new TypeError('vessel orientation must be finite');
  const n = Math.hypot(q.x, q.y, q.z, q.w);
  if (!Number.isFinite(n) || n < 1e-12) throw new RangeError('vessel orientation norm invalid');
  return [q.x / n, q.y / n, q.z / n, q.w / n];
}

/** Shortest physical arc between already normalized quaternion endpoints. */
export function shortestVesselQuaternionArc(a, b) {
  for (const q of [a, b]) {
    if (!q || q.length !== 4 || !Array.from(q).every(Number.isFinite)
      || Math.abs(Math.hypot(...q) - 1) > 1e-12)
      throw RangeError('quaternion arc requires normalized finite endpoints');
  }
  const sign = a.reduce((sum, v, k) => sum + v * b[k], 0) < 0 ? -1 : 1;
  return 4 * Math.asin(Math.min(1, Math.hypot(...Array.from(a, (v, k) => sign * b[k] - v)) / 2));
}

export function interpolateVesselQuaternion(a, b, angle, t) {
  let wa = 1 - t, wb = t;
  if (angle > 0) {
    const theta = angle * .5, sinTheta = Math.sin(theta);
    wa = Math.sin((1 - t) * theta) / sinTheta;
    wb = Math.sin(t * theta) / sinTheta;
  }
  const q = a.map((v, i) => v * wa + b[i] * wb);
  const n = Math.hypot(...q);
  if (!Number.isFinite(n) || n < 1e-12) throw new RangeError('interpolated vessel orientation invalid');
  return { x: q[0] / n, y: q[1] / n, z: q[2] / n, w: q[3] / n };
}

/** Local-meter linear translation / shortest-arc constant-axis motion.
 * No global anchor is reconstructed. Pose-derived velocities agree with the
 * interpolation used by collision, rather than a separately supplied velocity.
 */
export function createVesselMotion(vessel, dt, origin = zero) {
  if (!Number.isFinite(dt) || dt <= 0) throw new RangeError('motion dt must be positive and finite');
  vector(origin, 'origin');
  const p0 = vector(vessel?.previousPose?.position, 'previous position');
  const p1 = vector(vessel?.pose?.position, 'current position');
  const a = normalizeVesselQuaternion(vessel.previousPose.orientation);
  let b = normalizeVesselQuaternion(vessel.pose.orientation);
  if (a.reduce((s, v, i) => s + v * b[i], 0) < 0) b = b.map(v => -v);
  const difference = b.map((v, i) => v - a[i]);
  const angle = shortestVesselQuaternionArc(a, b);
  vector(vessel.angularVelocity, 'angular velocity');
  if (angle > Math.PI / 2 + 1e-10 || Math.hypot(...keys.map(k => vessel.angularVelocity[k])) * dt > Math.PI / 2 + 1e-10) {
    throw new RangeError('vessel motion requires rotation substeps of at most 90 degrees');
  }
  const c0 = Object.fromEntries(keys.map(k => [k, p0[k] - origin[k]]));
  const c1 = Object.fromEntries(keys.map(k => [k, p1[k] - origin[k]]));
  const linear = Object.fromEntries(keys.map(k => [k, (c1[k] - c0[k]) / dt]));
  vector(c0, 'local previous position'); vector(c1, 'local position'); vector(linear, 'linear velocity');
  // Imaginary part of (b-a)*conjugate(a), algebraically b*conjugate(a).
  // Using the small difference avoids cancellation for tiny rotations.
  const [x, y, z, w] = difference;
  const axis = [x * a[3] - w * a[0] - y * a[2] + z * a[1],
    y * a[3] - w * a[1] - z * a[0] + x * a[2],
    z * a[3] - w * a[2] - x * a[1] + y * a[0]];
  const norm = Math.hypot(...axis);
  if (angle > 0 && !(norm > 0)) throw new RangeError('rotation axis cannot be resolved');
  const angular = Object.fromEntries(keys.map((k, i) => [k, norm > 0 ? axis[i] / norm * (angle / dt) : 0]));
  vector(angular, 'angular velocity');
  const poseAt = fraction => {
    if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) throw new RangeError('motion fraction outside step');
    return { position: Object.fromEntries(keys.map(k => [k, c0[k] + (c1[k] - c0[k]) * fraction])),
      orientation: interpolateVesselQuaternion(a, b, angle, fraction) };
  };
  const boundaryVelocity = (point, fraction) => {
    vector(point, 'contact point');
    const c = poseAt(fraction).position;
    const r = Object.fromEntries(keys.map(k => [k, point[k] - c[k]]));
    const result = { x: linear.x + angular.y * r.z - angular.z * r.y,
      y: linear.y + angular.z * r.x - angular.x * r.z,
      z: linear.z + angular.x * r.y - angular.y * r.x };
    return { ...vector(result, 'boundary velocity') };
  };
  return Object.freeze({ angle, linearVelocity: Object.freeze(linear),
    angularVelocity: Object.freeze(angular), poseAt, boundaryVelocity });
}
