import { vesselSignedDistance, queryVesselBoundary, toVesselLocal } from './vessel.mjs';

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
  let speedBound = Math.hypot(...dr) + angle * Math.max(Math.hypot(...r0), Math.hypot(...r1));
  let radialOnly = false;
  let innerCavity = false;
  let radialStart, radialEnd;
  if (angle === 0) {
    const staticShape = { ...vessel, pose: { position: zero,
      orientation: Object.fromEntries(['x', 'y', 'z', 'w'].map((key, i) => [key, a[i]])) } };
    const lp = toVesselLocal(staticShape, Object.fromEntries(keys.map((key, i) => [key, r0[i]])));
    const le = toVesselLocal(staticShape, Object.fromEntries(keys.map((key, i) => [key, r1[i]])));
    // The whole linear path clears the bottom and remains below the wall top.
    // Wall distance at positive contacts is purely radial; axial speed must
    // not make grazing cylindrical contacts take thousands of tiny steps.
    radialOnly = Math.min(lp.y, le.y) > vessel.bottomThickness + radius + tolerance
      && Math.max(lp.y, le.y) <= vessel.height;
    innerCavity = lp.y >= vessel.bottomThickness + radius - tolerance
      && Math.max(lp.y, le.y) <= vessel.height
      && Math.hypot(lp.x, lp.z) <= vessel.innerRadius - radius + tolerance;
    if (radialOnly) speedBound = Math.hypot(le.x - lp.x, le.z - lp.z);
    radialStart = lp; radialEnd = le;
  }
  if (![...c0, ...c1, ...r0, ...r1, speedBound].every(Number.isFinite)) {
    throw new RangeError('vessel collision coordinate overflow');
  }
  const pointAt = t => Object.fromEntries(keys.map(key => [key, start[key] + (end[key] - start[key]) * t]));
  const sampleAt = t => {
    const relative = Object.fromEntries(keys.map((key, i) => [key, r0[i] + dr[i] * t]));
    const shape = { ...vessel, pose: { position: zero, orientation: interpolateQuaternion(a, b, angle, t) } };
    const local = radialOnly ? toVesselLocal(shape, relative) : null;
    const distance = radialOnly
      ? Math.abs(Math.hypot(local.x, local.z) - (vessel.innerRadius + vessel.outerRadius) * .5)
        - (vessel.outerRadius - vessel.innerRadius) * .5
      : vesselSignedDistance(shape, relative);
    return { relative, shape, clearance: distance - radius };
  };
  let t = 0;
  let analyticEvaluations = 0;
  const initialSample = radialOnly || innerCavity ? sampleAt(0) : null;
  if (initialSample && initialSample.clearance > tolerance && speedBound > 0) {
    analyticEvaluations = 1;
    // Exact circle entry/exit for the certified finite-wall interval. Stable
    // quadratic roots avoid near-wall cancellation and tangent stepping stalls.
    const p = radialStart, e = radialEnd;
    if (Math.max(Math.abs(p.x), Math.abs(p.z), Math.abs(e.x), Math.abs(e.z)) * Number.EPSILON > tolerance * .001) {
      return { status: 'unresolved', fraction: 0, position: pointAt(0), iterations: 1,
        reason: 'radial numerical conditioning requires local rebasing' };
    }
    const radialTravel = Math.hypot(e.x - p.x, e.z - p.z);
    const r = Math.hypot(p.x, p.z);
    const boundaryRadius = r < vessel.innerRadius - radius
      ? vessel.innerRadius - radius : vessel.outerRadius + radius;
    const ux = radialTravel > 0 ? (e.x - p.x) / radialTravel : 0;
    const uz = radialTravel > 0 ? (e.z - p.z) / radialTravel : 0;
    const projection = p.x * ux + p.z * uz;
    const c = (r - boundaryRadius) * (r + boundaryRadius);
    const perpendicular = p.x * uz - p.z * ux;
    const discriminant = boundaryRadius * boundaryRadius - perpendicular * perpendicular;
    if (![c, discriminant].every(Number.isFinite)) throw new RangeError('radial contact overflow');
    const q = discriminant >= 0
      ? -projection - (projection < 0 ? -1 : 1) * Math.sqrt(discriminant) : 0;
    const roots = q === 0 ? [0] : [q, c / q];
    const fractions = radialTravel > 0 && discriminant >= 0
      ? roots.filter(value => value >= 0 && value <= radialTravel).map(value => value / radialTravel) : [];
    if (fractions.length === 0 && radialTravel > 0) {
      const closest = r > vessel.outerRadius + radius
        ? Math.max(0, Math.min(1, -projection / radialTravel))
        : (Math.hypot(e.x, e.z) > r ? 1 : 0);
      const closestRadius = Math.hypot(p.x + (e.x - p.x) * closest, p.z + (e.z - p.z) * closest);
      const clearance = Math.abs(closestRadius - (vessel.innerRadius + vessel.outerRadius) * .5)
        - (vessel.outerRadius - vessel.innerRadius) * .5 - radius;
      if (clearance <= tolerance) fractions.push(closest);
    }
    if (innerCavity && e.y < p.y) {
      const floor = (p.y - vessel.bottomThickness - radius) / (p.y - e.y);
      if (floor >= 0 && floor <= 1) fractions.push(floor);
    }
    const first = fractions.sort((x, y) => x - y)[0];
    if (first === undefined) return { status: 'clear', fraction: 1, position: pointAt(1), iterations: 1 };
    t = first;
  }
  let iterationsExecuted = analyticEvaluations;
  for (let iteration = analyticEvaluations; iteration < maxIterations; iteration++) {
    iterationsExecuted++;
    const sample = t === 0 && initialSample && analyticEvaluations === 0 ? initialSample : sampleAt(t);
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
