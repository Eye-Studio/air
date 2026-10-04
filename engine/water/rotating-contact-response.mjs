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

const floorNormal = Object.freeze({ x: 0, y: 1, z: 0 });
const supportWord = new DataView(new ArrayBuffer(4));

function outwardFloorSupport(support) {
  const rounded = Math.fround(support);
  supportWord.setFloat32(0, rounded, true);
  const bits = supportWord.getUint32(0, true);
  if (rounded > 0) supportWord.setUint32(0, bits + 1, true);
  else if (rounded < 0) supportWord.setUint32(0, bits - 1, true);
  return supportWord.getFloat32(0, true);
}

function floorClearance(position, floorHeight, radius) {
  return position.y - floorHeight - radius;
}

/** World floorY minus origin.y once. Disabled when omitted. */
function solverLocalFloorHeight(floorY, origin, radius) {
  if (floorY === undefined) return null;
  finiteVector(origin, 'origin');
  if (!Number.isFinite(floorY) || !Number.isFinite(radius) || !(radius > 0)) {
    throw new RangeError('invalid floor');
  }
  const height = floorY - origin.y;
  if (!Number.isFinite(height) || Math.abs(height) > 4096
    || !(Math.fround(height + radius) > Math.fround(height))) {
    throw new RangeError('invalid floor');
  }
  return height;
}

/** Frictionless inelastic remaining-time contact against rotating+translating glass.
 * Motion is the frozen pose interval from createVesselMotion. Particle start is
 * local to origin; returned state stays in that same solver frame. Failures are
 * atomic and never publish a partial candidate.
 */
export function resolveRotatingVesselContact(vessel, {
  start, velocity, dt, radius,
  origin = zero, tolerance = 1e-7, maxContacts = 32, maxIterations = 256,
  maxWork = 8192, floorY,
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
  const floorHeight = solverLocalFloorHeight(floorY, origin, radius);
  const floorEnabled = floorHeight !== null;
  createGlassVessel({
    innerRadius: vessel.innerRadius,
    wallThickness: vessel.outerRadius - vessel.innerRadius,
    height: vessel.height,
    bottomThickness: vessel.bottomThickness,
  });
  // Rejects declared full-spin aliases and >90deg steps before any response.
  const motion = createVesselMotion(vessel, dt, origin);
  if (!floorEnabled && !vesselMotionChangesGeometry(vessel, motion, tolerance)) {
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
    if (floorEnabled) {
      const floorClear = floorClearance(p, floorHeight, radius);
      if (!Number.isFinite(floorClear) || floorClear < -tolerance) {
        return { ok: false, reason: 'final-penetration-unresolved', work };
      }
      const active = [];
      for (const feature of ['wall', 'bottom']) {
        const boundary = queryVesselBoundary(finalShape, p, feature);
        if (Math.abs(boundary.distance - radius) <= tolerance * 8) {
          active.push({ normal: boundary.normal,
            velocity: motion.boundaryVelocity(boundary.surfacePoint, 1) });
        }
      }
      if (Math.abs(floorClear) <= tolerance * 8) active.push({ normal: floorNormal, velocity: zero });
      // A floor response can undo an oblique glass constraint: solve the final
      // active half-spaces together, as the shared WGSL contact finalizer does.
      for (let projection = 0; projection < 32; projection++) {
        for (const contact of active) {
          const inward = dot(sub(v, contact.velocity), contact.normal);
          if (inward < 0) v = sub(v, scale(contact.normal, inward));
        }
      }
      const velocityTolerance = 8 * 2 ** -23 * Math.max(1, Math.hypot(v.x, v.y, v.z),
        ...active.map(c => Math.hypot(c.velocity.x, c.velocity.y, c.velocity.z)));
      if (!keys.every(k => Number.isFinite(v[k]))
        || active.some(c => !keys.every(k => Number.isFinite(c.velocity[k]))
          || dot(sub(v, c.velocity), c.normal) < -velocityTolerance)) {
        return { ok: false, reason: 'contact-velocity-unresolved', work };
      }
    }
    const contacts = contactList.map(contact => {
      if (contact.kind === 'floor') {
        return {
          ...contact,
          finalNormal: { ...floorNormal },
          finalSurfacePoint: { ...contact.surfacePoint },
          finalBoundaryVelocity: { x: 0, y: 0, z: 0 },
        };
      }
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

  const applyFloor = (fraction) => {
    if (contactList.length >= maxContacts) return false;
    if (v.y < 0) v = { x: v.x, y: 0, z: v.z };
    const support = floorHeight + radius;
    // Like the shared WGSL plane, preserve valid positions; correction uses
    // outward f32 support, not the glass collider's tolerance-based skin.
    const y = p.y < support ? outwardFloorSupport(support) : p.y;
    p = { x: p.x, y, z: p.z };
    const clearance = floorClearance(p, floorHeight, radius);
    if (!Number.isFinite(clearance) || clearance < -tolerance
      || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)
      || !Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) {
      return false;
    }
    contactList.push({
      kind: 'floor',
      normal: { ...floorNormal },
      boundaryVelocity: { x: 0, y: 0, z: 0 },
      surfacePoint: { x: p.x, y: floorHeight, z: p.z },
      fraction,
    });
    lastProgress = -1;
    stallCount = 0;
    return true;
  };

  const floorAfterGlass = (fraction) => {
    if (!floorEnabled) return 'ok';
    const afterGlass = floorClearance(p, floorHeight, radius);
    if (!Number.isFinite(afterGlass)) return 'non-finite-clearance';
    if (afterGlass < -tolerance) return 'overlap';
    if (afterGlass <= tolerance) {
      if (!applyFloor(fraction)) {
        return contactList.length >= maxContacts ? 'contact-event-budget' : 'non-finite-clearance';
      }
    }
    return 'ok';
  };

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

  if (floorEnabled) {
    const initialFloor = floorClearance(start, floorHeight, radius);
    if (!Number.isFinite(initialFloor)) return fail('non-finite-clearance');
    if (initialFloor < -tolerance) return fail('overlap');
  }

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
    let windowDt = dt * (t1 - t0);
    if (!(windowDt > 0)) return fail('temporal-resolution-exhausted');

    const startClearance = vesselSignedDistance(shapeAt(vessel, motion, t0), p) - radius;
    if (!Number.isFinite(startClearance)) return fail('non-finite-clearance');
    if (startClearance < -tolerance) return fail('overlap');
    if (startClearance <= tolerance) {
      if (!applyContact(t0, p)) return fail('contact-event-budget');
      const afterSkin = floorAfterGlass(t0);
      if (afterSkin !== 'ok') return fail(afterSkin);
      // Fall through and re-sweep the same temporal window with released velocity.
    }

    let floorEvent = false;
    if (floorEnabled) {
      const floorClear = floorClearance(p, floorHeight, radius);
      if (!Number.isFinite(floorClear)) return fail('non-finite-clearance');
      if (floorClear < -tolerance) return fail('overlap');
      if (floorClear <= tolerance) {
        if (!applyFloor(t0)) {
          return fail(contactList.length >= maxContacts ? 'contact-event-budget' : 'non-finite-clearance');
        }
      } else if (v.y < 0) {
        const toi = floorClear / (-v.y);
        if (!Number.isFinite(toi) || toi < 0) return fail('non-finite-clearance');
        if (toi < windowDt) {
          const frac = toi / windowDt;
          t1 = t0 + frac * (t1 - t0);
          windowDt = dt * (t1 - t0);
          if (!(windowDt > 0)) return fail('temporal-resolution-exhausted');
          floorEvent = true;
        } else if (toi === windowDt) {
          floorEvent = true;
        }
      }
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
      if (floorEvent) {
        if (!applyFloor(t0)) {
          return fail(contactList.length >= maxContacts ? 'contact-event-budget' : 'non-finite-clearance');
        }
      }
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
          if (floorEnabled) {
            const salvageFloor = floorClearance(p, floorHeight, radius);
            if (!Number.isFinite(salvageFloor)) return fail('non-finite-clearance');
            if (salvageFloor < -tolerance) return fail('overlap');
          }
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
    const afterHit = floorAfterGlass(absFraction);
    if (afterHit !== 'ok') return fail(afterHit);
    t0 = absFraction;
    if (t0 === 1) return finish();
  }

  return finish();
}
