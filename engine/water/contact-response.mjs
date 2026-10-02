import { sweepVesselParticle } from './vessel-collision.mjs';
import { toVesselLocal, createGlassVessel } from './vessel.mjs';

const keys = ['x', 'y', 'z'];
const zero = Object.freeze({ x: 0, y: 0, z: 0 });
function finiteVector(v, label) {
  if (!v || !keys.every(k => Number.isFinite(v[k]))) throw new TypeError(`${label} must be finite`);
  return v;
}
function unit(q) {
  if (!q || ![...keys, 'w'].every(k => Number.isFinite(q[k]))) throw new TypeError('invalid orientation');
  const n = Math.hypot(q.x, q.y, q.z, q.w);
  if (!Number.isFinite(n) || n < 1e-12) throw new RangeError('invalid orientation norm');
  return [q.x / n, q.y / n, q.z / n, q.w / n];
}

/** Frictionless, inelastic continuous contact in a translating vessel frame.
 * Fixed orientation may be arbitrary. Rotating motion is explicitly unsupported
 * until curved relative trajectories are implemented; never approximate it as
 * static glass. Failed responses return no candidate state to publish.
 */
export function resolveVesselContact(vessel, { start, velocity, dt, radius,
  origin = zero, tolerance = 1e-7, maxContacts = 32, maxIterations = 256,
  maxWork = 8192 } = {}) {
  finiteVector(start, 'start'); finiteVector(velocity, 'velocity'); finiteVector(origin, 'origin');
  if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(radius) || radius <= 0
    || !Number.isFinite(tolerance) || tolerance <= 0 || tolerance >= radius
    || !Number.isInteger(maxContacts) || maxContacts < 1 || maxContacts > 4096
    || !Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > 4096
    || !Number.isSafeInteger(maxWork) || maxWork < 1) throw new RangeError('invalid contact parameters');
  const a = unit(vessel?.previousPose?.orientation), b = unit(vessel?.pose?.orientation);
  createGlassVessel({ innerRadius: vessel.innerRadius,
    wallThickness: vessel.outerRadius - vessel.innerRadius, height: vessel.height,
    bottomThickness: vessel.bottomThickness });
  const sign = a.reduce((s, v, i) => s + v * b[i], 0) < 0 ? -1 : 1;
  const rotationChord = Math.hypot(...a.map((v, i) => v - sign * b[i]));
  finiteVector(vessel.angularVelocity, 'angular velocity');
  if (rotationChord !== 0 || Math.hypot(...keys.map(k => vessel.angularVelocity[k])) !== 0) {
    return { ok: false, reason: 'rotating-contact-response-not-implemented', work: 0 };
  }
  const previous = finiteVector(vessel.previousPose.position, 'previous position');
  const current = finiteVector(vessel.pose.position, 'current position');
  const c0 = Object.fromEntries(keys.map(k => [k, previous[k] - origin[k]]));
  const c1 = Object.fromEntries(keys.map(k => [k, current[k] - origin[k]]));
  const carry = Object.fromEntries(keys.map(k => [k, (c1[k] - c0[k]) / dt]));
  let p = Object.fromEntries(keys.map(k => [k, start[k] - c0[k]]));
  const v = Object.fromEntries(keys.map(k => [k, velocity[k] - carry[k]]));
  finiteVector(p, 'relative point'); finiteVector(v, 'relative velocity'); finiteVector(carry, 'frame velocity');
  const pose = { position: zero, orientation: Object.fromEntries(['x', 'y', 'z', 'w'].map((k, i) => [k, a[i]])) };
  const staticShape = { ...vessel, previousPose: pose, pose, linearVelocity: zero, angularVelocity: zero };
  let remaining = dt, work = 0;
  const contacts = [];
  const finish = point => {
    const position = Object.fromEntries(keys.map(k => [k, point[k] + c1[k]]));
    const outVelocity = Object.fromEntries(keys.map(k => [k, v[k] + carry[k]]));
    finiteVector(position, 'output position'); finiteVector(outVelocity, 'output velocity');
    return { ok: true, position, velocity: outVelocity, contacts, work };
  };
  for (let event = 0; event < maxContacts; event++) {
    if (work >= maxWork) return { ok: false, reason: 'contact-work-budget', work };
    const end = Object.fromEntries(keys.map(k => [k, p[k] + v[k] * remaining]));
    finiteVector(end, 'relative endpoint');
    const lp = toVesselLocal(staticShape, p), le = toVesselLocal(staticShape, end);
    // A straight segment in this convex clearance region cannot touch glass.
    // Certifying the whole segment avoids thousands of grazing SDF iterations
    // along a bottom plane without weakening wall/rim collision checks.
    if (Math.min(lp.y, le.y) > vessel.bottomThickness + radius + tolerance
      && Math.max(Math.hypot(lp.x, lp.z), Math.hypot(le.x, le.z)) < vessel.innerRadius - radius - tolerance) {
      return finish(end);
    }
    const hit = sweepVesselParticle(staticShape, { start: p, end, radius, dt: remaining,
      tolerance, maxIterations: Math.min(maxIterations, maxWork - work) });
    work += hit.iterations;
    if (hit.status === 'clear') {
      return finish(end);
    }
    if (hit.status !== 'hit') return { ok: false, reason: hit.status, work };
    const n = hit.normal;
    const inward = keys.reduce((sum, k) => sum + v[k] * n[k], 0);
    if (inward < 0) for (const k of keys) v[k] -= inward * n[k];
    // A small free-side skin avoids repeated fraction-zero hits. Re-sweeping
    // the whole remaining path keeps tangential curvature and other walls real.
    p = Object.fromEntries(keys.map(k => [k, hit.position[k] + n[k] * tolerance * 4]));
    contacts.push({ normal: { ...n }, boundaryVelocity: { ...carry } });
    remaining *= 1 - hit.fraction;
    if (remaining === 0) return finish(p);
  }
  return { ok: false, reason: 'contact-event-budget', work };
}
