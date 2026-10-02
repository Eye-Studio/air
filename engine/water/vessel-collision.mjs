import { vesselSignedDistance, queryVesselBoundary } from './vessel.mjs';

const zero = Object.freeze({ x: 0, y: 0, z: 0 });
function vector(value, label) {
  if (!value || !['x', 'y', 'z'].every(key => Number.isFinite(value[key]))) {
    throw new TypeError(`${label} must be a finite local vector`);
  }
  return value;
}
function normalized(q) {
  if (!q || !['x', 'y', 'z', 'w'].every(key => Number.isFinite(q[key]))) {
    throw new TypeError('vessel orientation must be finite');
  }
  const n = Math.hypot(q.x, q.y, q.z, q.w);
  if (!Number.isFinite(n) || !(n > 1e-12)) throw new RangeError('vessel orientation norm invalid');
  return ['x', 'y', 'z', 'w'].map(key => q[key] / n);
}
function interpolateQuaternion(a, b, angle, t) {
  let wa = 1 - t, wb = t;
  if (angle > 0) {
    const theta = angle * 0.5;
    const sinTheta = Math.sin(theta);
    wa = Math.sin((1 - t) * theta) / sinTheta;
    wb = Math.sin(t * theta) / sinTheta;
  }
  const q = a.map((value, i) => value * wa + b[i] * wb);
  const n = Math.hypot(...q);
  if (!Number.isFinite(n) || !(n > 1e-12)) throw new RangeError('interpolated vessel orientation invalid');
  return { x: q[0] / n, y: q[1] / n, z: q[2] / n, w: q[3] / n };
}

/** Conservative continuous sphere/glass contact, not a full fluid response.
 * Particle endpoints are LOCAL to origin; vessel poses retain global f64 anchors.
 * Motion follows linear translation and shortest-arc quaternion interpolation.
 * Callers must substep rotations above 90 degrees; spills through the mouth stay free.
 */
export function sweepVesselParticle(vessel, { start, end, radius, dt,
  origin = zero, tolerance = 1e-7, maxIterations = 256 } = {}) {
  vector(start, 'start'); vector(end, 'end'); vector(origin, 'origin');
  if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(dt) || dt <= 0
    || !Number.isFinite(tolerance) || tolerance <= 0 || tolerance >= radius
    || !Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > 4096) {
    throw new RangeError('collision radius/dt/tolerance/budget invalid');
  }
  for (const key of ['innerRadius', 'outerRadius', 'height', 'bottomThickness']) {
    if (!Number.isFinite(vessel?.[key]) || vessel[key] <= 0) throw new RangeError('invalid vessel dimensions');
  }
  if (vessel.outerRadius <= vessel.innerRadius || vessel.bottomThickness >= vessel.height) {
    throw new RangeError('invalid vessel cavity');
  }
  const previous = vessel.previousPose;
  const current = vessel.pose;
  const p0 = vector(previous?.position, 'previous pose');
  const p1 = vector(current?.position, 'current pose');
  const omega = vector(vessel.angularVelocity, 'angular velocity');
  const linear = vector(vessel.linearVelocity, 'linear velocity');
  const a = normalized(previous.orientation);
  let b = normalized(current.orientation);
  let dot = a.reduce((sum, value, i) => sum + value * b[i], 0);
  if (dot < 0) { b = b.map(value => -value); dot = -dot; }
  // Chord angle retains tiny rotations even when the dot product rounds to 1.
  const angle = 4 * Math.asin(Math.min(1, Math.hypot(...a.map((value, i) => value - b[i])) * 0.5));
  if (angle > Math.PI / 2 + 1e-10 || Math.hypot(omega.x, omega.y, omega.z) * dt > Math.PI / 2 + 1e-10) {
    throw new RangeError('vessel collision requires rotation substeps of at most 90 degrees');
  }
  const keys = ['x', 'y', 'z'];
  const c0 = keys.map(key => p0[key] - origin[key]);
  const c1 = keys.map(key => p1[key] - origin[key]);
  const r0 = keys.map((key, i) => start[key] - c0[i]);
  const r1 = keys.map((key, i) => end[key] - c1[i]);
  const dr = r1.map((value, i) => value - r0[i]);
  // Glass SDF is 1-Lipschitz. Relative translation plus rotation arc bounds
  // distance change over normalized time, even when both endpoints are outside.
  const speedBound = Math.hypot(...dr) + angle * Math.max(Math.hypot(...r0), Math.hypot(...r1));
  if (![...c0, ...c1, ...r0, ...r1, speedBound].every(Number.isFinite)) {
    throw new RangeError('vessel collision coordinate overflow');
  }
  const pointAt = t => Object.fromEntries(keys.map(key => [key, start[key] + (end[key] - start[key]) * t]));
  const sampleAt = t => {
    const relative = Object.fromEntries(keys.map((key, i) => [key, r0[i] + dr[i] * t]));
    const shape = { ...vessel, pose: { position: zero, orientation: interpolateQuaternion(a, b, angle, t) } };
    return { relative, shape, clearance: vesselSignedDistance(shape, relative) - radius };
  };
  let t = 0;
  let iterationsExecuted = 0;
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    iterationsExecuted++;
    const sample = sampleAt(t);
    if (!Number.isFinite(sample.clearance)) throw new RangeError('vessel collision clearance is non-finite');
    if (t === 0 && sample.clearance < -tolerance) {
      return { status: 'overlap', fraction: 0, position: pointAt(0), clearance: sample.clearance, iterations: iteration + 1 };
    }
    if (sample.clearance <= tolerance) {
      const boundary = queryVesselBoundary(sample.shape, sample.relative);
      const r = boundary.surfacePoint;
      const velocity = { x: linear.x + omega.y * r.z - omega.z * r.y,
        y: linear.y + omega.z * r.x - omega.x * r.z,
        z: linear.z + omega.x * r.y - omega.y * r.x };
      vector(velocity, 'contact boundary velocity');
      return { status: 'hit', fraction: t, position: pointAt(t), normal: boundary.normal,
        boundaryVelocity: velocity, clearance: sample.clearance, iterations: iteration + 1 };
    }
    if (t === 1 || speedBound === 0) {
      return { status: 'clear', fraction: 1, position: pointAt(1), iterations: iteration + 1 };
    }
    const next = Math.min(1, t + sample.clearance / speedBound * 0.9);
    if (next === t) break;
    t = next;
  }
  return { status: 'unresolved', fraction: t, position: pointAt(t), iterations: iterationsExecuted };
}
