import { sweepVesselParticle } from './vessel-collision.mjs';
import { createVesselMotion, vesselMotionChangesGeometry } from './vessel-motion.mjs';
import { resolveTranslatingVesselContact } from './translating-contact-response.mjs';
import { createGlassVessel, queryVesselBoundary, vesselSignedDistance, toVesselLocal, fromVesselLocal } from './vessel.mjs';

const keys = ['x', 'y', 'z'];
const zero = Object.freeze({ x: 0, y: 0, z: 0 });
// Keep each CCD window from sweeping more than this rotation. Curved walls can
// otherwise leave an unresolved grazing trajectory even when a finer temporal
// partition would resolve the same frozen motion.
const maxWindowAngle = Math.PI / 8;

function finiteVector(v, label) {
  if (!v || !keys.every(k => Number.isFinite(v[k]))) throw new TypeError(`${label} must be finite`);
  return v;
}

function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scale(a, s) {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function shapeAt(vessel, motion, fraction) {
  const pose = motion.poseAt(fraction);
  return {
    ...vessel,
    previousPose: pose,
    pose,
    linearVelocity: motion.linearVelocity,
    angularVelocity: motion.angularVelocity,
  };
}

function intervalVessel(vessel, motion, startFraction, endFraction) {
  return {
    ...vessel,
    previousPose: motion.poseAt(startFraction),
    pose: motion.poseAt(endFraction),
    linearVelocity: motion.linearVelocity,
    angularVelocity: motion.angularVelocity,
  };
}

function contactFrame(vessel, motion, fraction, point) {
  const shape = shapeAt(vessel, motion, fraction);
  const boundary = queryVesselBoundary(shape, point);
  const bv = motion.boundaryVelocity(boundary.surfacePoint, fraction);
  return { normal: boundary.normal, surfacePoint: boundary.surfacePoint, boundaryVelocity: bv };
}

/** Frictionless inelastic remaining-time contact against rotating+translating glass.
 * Motion is the frozen pose interval from createVesselMotion. Particle start is
 * local to origin; returned state stays in that same solver frame. Failures are
 * atomic and never publish a partial candidate.
 */
export function resolveRotatingVesselContact(vessel, {
  start, velocity, dt, radius,
  origin = zero, tolerance = 1e-7, maxContacts = 32, maxIterations = 256,
  maxWork = 8192,
} = {}) {
  finiteVector(start, 'start');
  finiteVector(velocity, 'velocity');
  finiteVector(origin, 'origin');
  if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(radius) || radius <= 0
    || !Number.isFinite(tolerance) || tolerance <= 0 || tolerance >= radius
    || !Number.isInteger(maxContacts) || maxContacts < 1 || maxContacts > 4096
    || !Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > 4096
    || !Number.isSafeInteger(maxWork) || maxWork < 1) {
    throw new RangeError('invalid contact parameters');
  }
  createGlassVessel({
    innerRadius: vessel.innerRadius,
    wallThickness: vessel.outerRadius - vessel.innerRadius,
    height: vessel.height,
    bottomThickness: vessel.bottomThickness,
  });
  // Rejects declared full-spin aliases and >90deg steps before any response.
  const motion = createVesselMotion(vessel, dt, origin);
  if (!vesselMotionChangesGeometry(vessel, motion, tolerance)) {
    return resolveTranslatingVesselContact({ ...vessel, pose: { ...vessel.pose,
      orientation: vessel.previousPose.orientation }, angularVelocity: zero },
    { start, velocity, dt, radius, origin, tolerance, maxContacts, maxIterations, maxWork });
  }
  let p = { ...start };
  let v = { ...velocity };
  let t0 = 0;
  let work = 0;
  const contactList = [];
  // Detect stalled unresolved salvage so budgets fail instead of spinning.
  let lastProgress = -1;
  let stallCount = 0;

  const finish = () => {
    finiteVector(p, 'output position');
    finiteVector(v, 'output velocity');
    const finalShape = shapeAt(vessel, motion, 1);
    const clearance = vesselSignedDistance(finalShape, p) - radius;
    if (!Number.isFinite(clearance) || clearance < -tolerance) {
      return { ok: false, reason: 'final-penetration-unresolved', work };
    }
    const contacts = contactList.map(contact => {
      const atImpact = shapeAt(vessel, motion, contact.fraction);
      const localSurface = toVesselLocal(atImpact, contact.surfacePoint);
      const finalSurfacePoint = fromVesselLocal(finalShape, localSurface);
      const localNormal = toVesselLocal({ pose: { ...atImpact.pose, position: zero } }, contact.normal);
      const finalNormal = fromVesselLocal({ pose: { ...finalShape.pose, position: zero } }, localNormal);
      return { ...contact, finalNormal, finalSurfacePoint,
        finalBoundaryVelocity: motion.boundaryVelocity(finalSurfacePoint, 1) };
    });
    return { ok: true, position: { ...p }, velocity: { ...v }, contacts, work };
  };

  const fail = (reason) => ({ ok: false, reason, work });

  const applyContact = (fraction, point) => {
    if (contactList.length >= maxContacts) return false;
    const frame = contactFrame(vessel, motion, fraction, point);
    const inward = dot(sub(v, frame.boundaryVelocity), frame.normal);
    if (inward < 0) v = sub(v, scale(frame.normal, inward));
    p = add(point, scale(frame.normal, tolerance * 4));
    contactList.push({
      normal: { ...frame.normal },
      boundaryVelocity: { ...frame.boundaryVelocity },
      surfacePoint: { ...frame.surfacePoint },
      fraction,
    });
    lastProgress = -1;
    stallCount = 0;
    return true;
  };

  while (t0 < 1) {
    if (work >= maxWork) return fail('contact-work-budget');
    if (contactList.length >= maxContacts) return fail('contact-event-budget');

    const remainingAngle = motion.angle * (1 - t0);
    const windowSpan = remainingAngle > maxWindowAngle
      ? Math.min(1 - t0, maxWindowAngle / Math.max(motion.angle, 1e-30))
      : (1 - t0);
    let t1 = t0 + windowSpan;
    // Tighten the window after unresolved stalls so curved contact can finish.
    if (stallCount > 0) {
      const shrink = Math.max(1e-4, windowSpan / (2 ** Math.min(stallCount, 6)));
      t1 = t0 + Math.min(windowSpan, shrink);
    }
    const windowDt = dt * (t1 - t0);
    if (!(windowDt > 0)) return fail('temporal-resolution-exhausted');

    const startClearance = vesselSignedDistance(shapeAt(vessel, motion, t0), p) - radius;
    if (!Number.isFinite(startClearance)) return fail('non-finite-clearance');
    if (startClearance < -tolerance) return fail('overlap');
    if (startClearance <= tolerance) {
      if (!applyContact(t0, p)) return fail('contact-event-budget');
      // Fall through and re-sweep the same temporal window with released velocity.
    }

    const end = add(p, scale(v, windowDt));
    finiteVector(end, 'endpoint');
    const moving = intervalVessel(vessel, motion, t0, t1);
    const budget = Math.min(maxIterations, Math.max(1, maxWork - work));
    const hit = sweepVesselParticle(moving, {
      start: p,
      end,
      radius,
      dt: windowDt,
      origin: zero,
      tolerance,
      maxIterations: budget,
    });
    work += hit.iterations;

    if (hit.status === 'clear') {
      p = end;
      t0 = t1;
      lastProgress = -1;
      stallCount = 0;
      continue;
    }
    if (hit.status === 'overlap') return fail('overlap');
    if (hit.status === 'unresolved') {
      if (work >= maxWork) return fail('contact-work-budget');
      // Salvage conservative-advancement progress: advance to the last clear
      // sample and retry with a tighter temporal window rather than inventing
      // a hit or clamping into the cavity.
      if (hit.fraction > Number.EPSILON) {
        const absFraction = t0 + hit.fraction * (t1 - t0);
        const clearance = vesselSignedDistance(shapeAt(vessel, motion, absFraction), hit.position) - radius;
        if (Number.isFinite(clearance) && clearance > tolerance) {
          p = { ...hit.position };
          if (absFraction <= lastProgress + 1e-15) stallCount += 1;
          else stallCount = Math.max(0, stallCount - 1);
          lastProgress = absFraction;
          t0 = absFraction;
          if (stallCount > 12) return fail('unresolved');
          continue;
        }
      }
      // No usable progress: bisect the window once temporal shrink can help.
      if ((t1 - t0) > 1e-5) {
        stallCount += 1;
        if (stallCount > 12) return fail('unresolved');
        continue;
      }
      return fail('unresolved');
    }
    if (hit.status !== 'hit') return fail(hit.status);

    const absFraction = t0 + hit.fraction * (t1 - t0);
    if (!applyContact(absFraction, hit.position)) return fail('contact-event-budget');
    t0 = absFraction;
    if (t0 === 1) return finish();
  }

  return finish();
}
