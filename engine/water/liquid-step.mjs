/**
 * Bounded CPU fluid substep reference: PBF density + moving glass vessel CCD.
 *
 * Gameplay-engine local-meter integrator. Prediction under gravity, continuous
 * collision against frozen previous/current vessel poses, Jacobi density
 * corrections alternating with glass constraints (static current pose CCD for
 * density jumps), velocity reconstruction, and removal of inward relative
 * boundary normal speed. Preserves particle count including spills.
 *
 * NOT implemented (documented intentionally):
 *   - viscosity / XSPH
 *   - physical cohesion / tensile instability (optional artificial pressure is not cohesion)
 *   - two-way Jolt coupling (vessel pose is external/frozen)
 *   - GPU shared compute
 *   - free-surface reconstruction or rendered liquid
 *   - adaptive substeps (caller may retry with smaller dt on failure)
 *
 * Failure returns ORIGINAL positions/velocities atomically with reason and
 * retrySubstep; never reports success while glass penetration remains.
 */

import { projectDensity, PBF_BUDGET_DEFAULTS } from './pbf-reference.mjs';
import { resolveVesselContact } from './contact-response.mjs';
import { toVesselLocal, vesselSignedDistance, queryVesselBoundary } from './vessel.mjs';
import { createVesselMotion } from './vessel-motion.mjs';
import { normalizePressureStrength } from './pbf-pressure.mjs';

export const LIQUID_STEP_BUDGET_DEFAULTS = Object.freeze({
  maxParticles: PBF_BUDGET_DEFAULTS.maxParticles,
  maxDensityIterations: PBF_BUDGET_DEFAULTS.maxIterations,
  maxNeighborVisits: PBF_BUDGET_DEFAULTS.maxNeighborVisits,
  maxCollisionIterations: 256,
  // Sum of sweepVesselParticle iteration counts across one step.
  maxCollisionWork: 2_000_000,
  collisionTolerance: 1e-7,
});

const ZERO = Object.freeze({ x: 0, y: 0, z: 0 });

function assertFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

function assertPositive(value, name) {
  assertFiniteNumber(value, name);
  if (!(value > 0)) throw new RangeError(`${name} must be positive`);
}

function assertNonNegative(value, name) {
  assertFiniteNumber(value, name);
  if (value < 0) throw new RangeError(`${name} must be non-negative`);
}

function assertIntegerInRange(value, name, min, max) {
  assertFiniteNumber(value, name);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}]`);
  }
}

function vector3(value, name) {
  if (!value || !['x', 'y', 'z'].every((key) => Number.isFinite(value[key]))) {
    throw new TypeError(`${name} must be a finite xyz vector`);
  }
  return { x: value.x, y: value.y, z: value.z };
}

function poseCopy(value, name) {
  if (!value) throw new TypeError(`${name} is required`);
  return {
    position: vector3(value.position, `${name}.position`),
    orientation: (() => {
      const q = value.orientation;
      if (!q || !['x', 'y', 'z', 'w'].every((key) => Number.isFinite(q[key]))) {
        throw new TypeError(`${name}.orientation must be a finite quaternion`);
      }
      const norm = Math.hypot(q.x, q.y, q.z, q.w);
      if (!Number.isFinite(norm) || norm < 1e-12) throw new RangeError('invalid vessel orientation norm');
      return { x: q.x / norm, y: q.y / norm, z: q.z / norm, w: q.w / norm };
    })(),
  };
}

function packedLength(array, name) {
  if (array == null || typeof array.length !== 'number') {
    throw new TypeError(`${name} must be a packed array-like of Float64 xyz`);
  }
  if (!Number.isSafeInteger(array.length) || array.length < 0 || array.length % 3 !== 0) {
    throw new RangeError(`${name} length must be a multiple of 3`);
  }
  for (let i = 0; i < array.length; i++) {
    if (!Number.isFinite(array[i])) {
      throw new RangeError(`${name}[${i}] is not finite`);
    }
  }
  return array.length;
}

function readParticle(array, index) {
  const o = index * 3;
  return { x: array[o], y: array[o + 1], z: array[o + 2] };
}

function writeParticle(array, index, p) {
  const o = index * 3;
  array[o] = p.x;
  array[o + 1] = p.y;
  array[o + 2] = p.z;
}

function freezeVesselSnapshot(vessel) {
  for (const key of ['innerRadius', 'outerRadius', 'height', 'bottomThickness']) {
    if (!Number.isFinite(vessel?.[key]) || vessel[key] <= 0) {
      throw new RangeError('invalid vessel dimensions');
    }
  }
  if (vessel.outerRadius <= vessel.innerRadius || vessel.bottomThickness >= vessel.height) {
    throw new RangeError('invalid vessel cavity');
  }
  return {
    kind: vessel.kind ?? 'hollow-cylinder',
    innerRadius: vessel.innerRadius,
    outerRadius: vessel.outerRadius,
    height: vessel.height,
    bottomThickness: vessel.bottomThickness,
    pose: poseCopy(vessel.pose, 'vessel.pose'),
    previousPose: poseCopy(vessel.previousPose ?? vessel.pose, 'vessel.previousPose'),
    linearVelocity: vector3(vessel.linearVelocity ?? ZERO, 'vessel.linearVelocity'),
    angularVelocity: vector3(vessel.angularVelocity ?? ZERO, 'vessel.angularVelocity'),
  };
}

/** Vessel view with previousPose === current pose for static thin-wall CCD. */
function staticCurrentVessel(vessel) {
  const pose = poseCopy(vessel.pose, 'static vessel pose');
  return {
    ...vessel,
    previousPose: pose,
    pose,
    linearVelocity: ZERO,
    angularVelocity: ZERO,
  };
}

function originalState(positions, velocities, extra = {}) {
  return {
    ok: false,
    positions: Float64Array.from(positions),
    velocities: Float64Array.from(velocities),
    particleCount: positions.length / 3,
    ...extra,
  };
}

function vesselInLocalFrame(vessel, origin) {
  // Particle state is LOCAL to origin; rebase pose into local meters.
  return {
    ...vessel,
    pose: {
      position: {
        x: vessel.pose.position.x - origin.x,
        y: vessel.pose.position.y - origin.y,
        z: vessel.pose.position.z - origin.z,
      },
      orientation: vessel.pose.orientation,
    },
    previousPose: {
      position: {
        x: vessel.previousPose.position.x - origin.x,
        y: vessel.previousPose.position.y - origin.y,
        z: vessel.previousPose.position.z - origin.z,
      },
      orientation: vessel.previousPose.orientation,
    },
  };
}

function particleClearance(vessel, origin, position, radius) {
  return vesselSignedDistance(vesselInLocalFrame(vessel, origin), position) - radius;
}

/** Outside the inner cavity or above the open mouth (population still retained). */
function isSpilledParticle(vessel, origin, position, radius) {
  const local = toVesselLocal(vesselInLocalFrame(vessel, origin), position);
  const radial = Math.hypot(local.x, local.z);
  return local.y > vessel.height - radius || radial > vessel.innerRadius - radius;
}

/**
 * Advance one bounded liquid substep.
 *
 * @param {object} args
 * @param {Float64Array|ArrayLike<number>} args.positions packed xyz LOCAL meters
 * @param {Float64Array|ArrayLike<number>} args.velocities packed xyz LOCAL m/s
 * @param {{x:number,y:number,z:number}} [args.origin] world anchor subtracted for vessel poses
 * @param {number} args.particleMass equal mass (kg)
 * @param {number} args.restDensity ρ₀ (kg/m³)
 * @param {number} args.smoothingRadius kernel support h (m)
 * @param {number} args.radius collision sphere radius (m)
 * @param {{x:number,y:number,z:number}} args.gravity m/s²
 * @param {number} args.dt positive step (s)
 * @param {number} [args.floorY] optional static world-space floor height (m)
 * @param {object} args.vessel frozen previous/current poses + boundary velocities
 * @param {number} [args.epsilon=1e-6] PBF λ regularization (1/m²)
 * @param {number} [args.densityIterations=4]
 * @param {number} [args.densityTolerance=1e-3]
 * @returns {object} ok step with new state, or failed atomic original + reason
 */
export function stepLiquid({
  positions,
  velocities,
  origin = ZERO,
  particleMass,
  restDensity,
  smoothingRadius,
  radius,
  gravity,
  dt,
  vessel,
  floorY,
  epsilon = 1e-6,
  pressureStrength = 0,
  densityIterations = 4,
  densityTolerance = 1e-3,
  maxParticles = LIQUID_STEP_BUDGET_DEFAULTS.maxParticles,
  maxDensityIterations = LIQUID_STEP_BUDGET_DEFAULTS.maxDensityIterations,
  maxNeighborVisits = LIQUID_STEP_BUDGET_DEFAULTS.maxNeighborVisits,
  maxCollisionIterations = LIQUID_STEP_BUDGET_DEFAULTS.maxCollisionIterations,
  maxCollisionWork = LIQUID_STEP_BUDGET_DEFAULTS.maxCollisionWork,
  collisionTolerance = LIQUID_STEP_BUDGET_DEFAULTS.collisionTolerance,
} = {}) {
  const posLen = packedLength(positions, 'positions');
  const velLen = packedLength(velocities, 'velocities');
  if (posLen !== velLen) {
    throw new RangeError('positions and velocities must have the same packed length');
  }
  const originVec = vector3(origin, 'origin');
  assertPositive(particleMass, 'particleMass');
  assertPositive(restDensity, 'restDensity');
  assertPositive(smoothingRadius, 'smoothingRadius');
  pressureStrength = normalizePressureStrength(pressureStrength, smoothingRadius);
  assertPositive(radius, 'radius');
  const localFloorY = floorY === undefined ? undefined : floorY - originVec.y;
  if (floorY !== undefined && (!Number.isFinite(floorY) || !Number.isFinite(localFloorY)
    || Math.abs(localFloorY) > 4096 || !(Math.fround(localFloorY + radius) > Math.fround(localFloorY)))) {
    throw new RangeError('floorY must resolve particle radius in solver-local meters');
  }
  assertPositive(dt, 'dt');
  assertNonNegative(epsilon, 'epsilon');
  assertPositive(densityTolerance, 'densityTolerance');
  assertPositive(collisionTolerance, 'collisionTolerance');
  if (!(collisionTolerance < radius)) {
    throw new RangeError('collisionTolerance must be positive and less than radius');
  }
  const g = vector3(gravity, 'gravity');
  assertIntegerInRange(maxParticles, 'maxParticles', 0, 1_000_000);
  assertIntegerInRange(maxDensityIterations, 'maxDensityIterations', 0, 10_000);
  assertIntegerInRange(densityIterations, 'densityIterations', 0, maxDensityIterations);
  assertIntegerInRange(maxNeighborVisits, 'maxNeighborVisits', 1, Number.MAX_SAFE_INTEGER);
  assertIntegerInRange(maxCollisionIterations, 'maxCollisionIterations', 1, 4096);
  assertIntegerInRange(maxCollisionWork, 'maxCollisionWork', 1, Number.MAX_SAFE_INTEGER);

  const count = posLen / 3;
  if (count > maxParticles) {
    throw new RangeError(`particle count ${count} exceeds maxParticles ${maxParticles}`);
  }

  const inputPositions = Float64Array.from(positions);
  const inputVelocities = Float64Array.from(velocities);
  const vesselSnap = freezeVesselSnapshot(vessel);
  const staticVessel = staticCurrentVessel(vesselSnap);
  const motion = createVesselMotion(vesselSnap, dt, originVec);

  const fail = (reason, retrySubstep, details = {}) => originalState(inputPositions, inputVelocities, {
    reason,
    retrySubstep: !!retrySubstep,
    notes: Object.freeze([
      'no viscosity/cohesion/two-way Jolt/GPU/surface reconstruction',
      'failed steps return the original particle state atomically',
    ]),
    ...details,
  });

  if (count === 0) {
    return {
      ok: true,
      positions: new Float64Array(0),
      velocities: new Float64Array(0),
      particleCount: 0,
      density: {
        diagnosticsComplete: true,
        converged: true,
        densities: new Float64Array(0),
        constraints: new Float64Array(0),
        lambdas: new Float64Array(0),
        maxConstraint: 0,
        meanDensity: 0,
        maxDensity: 0,
        neighborVisits: 0,
        budgetExhausted: false,
      },
      collisionWork: 0,
      neighborVisits: 0,
      contactCount: 0,
      spilledCount: 0,
      warnings: Object.freeze(['empty population']),
      notes: Object.freeze([
        'no viscosity/cohesion/two-way Jolt/GPU/surface reconstruction',
      ]),
    };
  }

  // Working predicted / constrained state (never alias inputs).
  const predicted = new Float64Array(inputPositions);
  const workVel = new Float64Array(inputVelocities);
  let collisionWork = 0;
  let neighborVisits = 0;
  const warnings = [];

  const spendCollision = (iterations) => {
    collisionWork += iterations;
    if (collisionWork > maxCollisionWork) {
      return fail('collision budget exhausted', true, {
        collisionWork,
        neighborVisits,
        budgetExhausted: true,
      });
    }
    return null;
  };

  const sweep = (activeVessel, start, end) => {
    const remainingWork = maxCollisionWork - collisionWork;
    if (remainingWork < 1) return { budgetFail: fail('collision budget exhausted', true,
      { collisionWork, neighborVisits, budgetExhausted: true }) };
    const response = resolveVesselContact(activeVessel, {
      start,
      velocity: { x: (end.x - start.x) / dt, y: (end.y - start.y) / dt, z: (end.z - start.z) / dt },
      radius,
      dt,
      origin: originVec,
      floorY,
      tolerance: collisionTolerance,
      maxIterations: maxCollisionIterations,
      maxWork: remainingWork,
    });
    const budgetFail = spendCollision(response.work);
    if (!response.ok) return { budgetFail: budgetFail ?? fail(response.reason,
      response.reason !== 'overlap', { collisionWork, neighborVisits,
        contactStart: { ...start }, contactEnd: { ...end } }) };
    const hit = { status: response.contacts.length ? 'hit' : 'clear',
      position: response.position, velocity: response.velocity };
    return { hit, budgetFail };
  };

  // 1) Predict under gravity (semi-implicit Euler used by PBF).
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    workVel[o] = inputVelocities[o] + g.x * dt;
    workVel[o + 1] = inputVelocities[o + 1] + g.y * dt;
    workVel[o + 2] = inputVelocities[o + 2] + g.z * dt;
    predicted[o] = inputPositions[o] + workVel[o] * dt;
    predicted[o + 1] = inputPositions[o + 1] + workVel[o + 1] * dt;
    predicted[o + 2] = inputPositions[o + 2] + workVel[o + 2] * dt;
    if (![predicted[o], predicted[o + 1], predicted[o + 2],
      workVel[o], workVel[o + 1], workVel[o + 2]].every(Number.isFinite)) {
      throw new RangeError('prediction produced a non-finite state');
    }
  }

  // 2) Moving-vessel CCD on the prediction segment.
  for (let i = 0; i < count; i++) {
    const start = readParticle(inputPositions, i);
    const end = readParticle(predicted, i);
    const { hit, budgetFail } = sweep(vesselSnap, start, end);
    if (budgetFail) return budgetFail;
    if (hit.status === 'overlap') {
      return fail('overlap', false, { collisionWork, neighborVisits, particleIndex: i });
    }
    if (hit.status === 'unresolved') {
      return fail('unresolved contact', true, {
        collisionWork,
        neighborVisits,
        particleIndex: i,
        fraction: hit.fraction,
      });
    }
    if (hit.status === 'hit') {
      writeParticle(predicted, i, hit.position);
    } else if (hit.status !== 'clear') {
      return fail(`unexpected collision status ${hit.status}`, true, {
        collisionWork,
        neighborVisits,
        particleIndex: i,
      });
    }
    writeParticle(workVel, i, hit.velocity);
  }

  const predictionPositions = predicted.slice();
  const predictionVelocities = workVel.slice();

  // 3) Alternate one Jacobi density iteration with static thin-wall glass CCD.
  let densityIterationsPerformed = 0;
  for (let iter = 0; iter < densityIterations; iter++) {
    const before = Float64Array.from(predicted);
    const remainingNeighbors = maxNeighborVisits - neighborVisits;
    if (remainingNeighbors < 1) {
      return fail('neighbor budget exhausted', true, {
        collisionWork,
        neighborVisits,
        budgetExhausted: true,
      });
    }
    let projection;
    try {
      projection = projectDensity({
        positions: predicted,
        particleMass,
        restDensity,
        smoothingRadius,
        epsilon,
        pressureStrength,
        iterations: 1,
        densityTolerance,
        maxParticles,
        maxIterations: maxDensityIterations,
        maxNeighborVisits: remainingNeighbors,
      });
    } catch (err) {
      return fail(`density projection failed: ${err.message}`, false, {
        collisionWork,
        neighborVisits,
      });
    }
    neighborVisits += projection.neighborVisits;
    if (projection.budgetExhausted || projection.diagnosticsComplete === false) {
      return fail('neighbor budget exhausted', true, {
        collisionWork,
        neighborVisits,
        budgetExhausted: true,
        densityWarnings: projection.warnings,
      });
    }
    densityIterationsPerformed += projection.iterationsPerformed;

    for (let i = 0; i < count; i++) {
      const start = readParticle(before, i);
      const end = readParticle(projection.positions, i);
      const { hit, budgetFail } = sweep(staticVessel, start, end);
      if (budgetFail) return budgetFail;
      if (hit.status === 'overlap') {
        return fail('overlap', false, {
          collisionWork,
          neighborVisits,
          particleIndex: i,
          phase: 'density-glass',
        });
      }
      if (hit.status === 'unresolved') {
        return fail('unresolved contact', true, {
          collisionWork,
          neighborVisits,
          particleIndex: i,
          phase: 'density-glass',
          fraction: hit.fraction,
        });
      }
      if (hit.status === 'hit') {
        writeParticle(predicted, i, hit.position);
      } else if (hit.status === 'clear') {
        writeParticle(predicted, i, hit.position);
      } else {
        return fail(`unexpected collision status ${hit.status}`, true, {
          collisionWork,
          neighborVisits,
          particleIndex: i,
          phase: 'density-glass',
        });
      }
    }

    if (projection.converged && projection.iterationsPerformed === 0) {
      // Already within tolerance before correction; glass pass still applied.
      break;
    }
  }

  // 4) Reject any remaining deep penetration against the current vessel pose.
  for (let i = 0; i < count; i++) {
    const p = readParticle(predicted, i);
    const clearance = particleClearance(vesselSnap, originVec, p, radius);
    if (!Number.isFinite(clearance)) {
      return fail('non-finite glass clearance', false, { collisionWork, neighborVisits, particleIndex: i });
    }
    if (clearance < -collisionTolerance) {
      return fail('penetration unresolved', true, {
        collisionWork,
        neighborVisits,
        particleIndex: i,
        clearance,
      });
    }
    if (localFloorY !== undefined && p.y - localFloorY - radius < -collisionTolerance) {
      return fail('floor penetration unresolved', true,
        { collisionWork, neighborVisits, particleIndex: i });
    }
  }

  // 5) Final density diagnostics on returned constrained positions.
  const remainingNeighbors = maxNeighborVisits - neighborVisits;
  if (remainingNeighbors < 1) {
    return fail('neighbor budget exhausted', true, {
      collisionWork,
      neighborVisits,
      budgetExhausted: true,
    });
  }
  let finalDensity;
  try {
    finalDensity = projectDensity({
      positions: predicted,
      particleMass,
      restDensity,
      smoothingRadius,
      epsilon,
      pressureStrength,
      iterations: 0,
      densityTolerance,
      maxParticles,
      maxIterations: maxDensityIterations,
      maxNeighborVisits: remainingNeighbors,
    });
  } catch (err) {
    return fail(`final density diagnostics failed: ${err.message}`, false, {
      collisionWork,
      neighborVisits,
    });
  }
  neighborVisits += finalDensity.neighborVisits;
  if (finalDensity.budgetExhausted || finalDensity.diagnosticsComplete === false) {
    // Honor incomplete diagnostics: do not invent densities; fail the step.
    return fail('neighbor budget exhausted', true, {
      collisionWork,
      neighborVisits,
      budgetExhausted: true,
      densityWarnings: finalDensity.warnings,
    });
  }

  // Preserve CCD terminal velocity; only density/contact displacement is a new kick.
  const outVel = new Float64Array(count * 3);
  const invDt = 1 / dt;
  let contactCount = 0;
  let spilledCount = 0;
  const finalVessel = vesselInLocalFrame(vesselSnap, originVec);
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    let vx = predictionVelocities[o] + (predicted[o] - predictionPositions[o]) * invDt;
    let vy = predictionVelocities[o + 1] + (predicted[o + 1] - predictionPositions[o + 1]) * invDt;
    let vz = predictionVelocities[o + 2] + (predicted[o + 2] - predictionPositions[o + 2]) * invDt;
    // A sliding particle's final contact point differs from the material point
    // first touched. Rotating-wall normal velocity must use the current point.
    // Detached historical material points must not impose stale constraints.
    const contacts = [];
    for (const feature of ['wall', 'bottom']) {
      const boundary = queryVesselBoundary(finalVessel, readParticle(predicted, i), feature);
      if (Math.abs(boundary.distance - radius) <= collisionTolerance * 8) {
        contacts.push({ normal: boundary.normal,
          boundaryVelocity: motion.boundaryVelocity(boundary.surfacePoint, 1) });
      }
    }
    if (localFloorY !== undefined
      && Math.abs(predicted[o + 1] - localFloorY - radius) <= collisionTolerance * 8) {
      contacts.push({ normal: { x: 0, y: 1, z: 0 }, boundaryVelocity: ZERO });
    }
    if (contacts.length) {
      contactCount++;
      // Density corrections reconstruct a new velocity. Preserve every active
      // contact half-space, not just the last wall after touching the bottom.
      for (let iteration = 0; iteration < 32; iteration++) {
        for (const { normal: n, boundaryVelocity: bv } of contacts) {
          const rel = (vx - bv.x) * n.x + (vy - bv.y) * n.y + (vz - bv.z) * n.z;
          if (rel < 0) { vx -= rel * n.x; vy -= rel * n.y; vz -= rel * n.z; }
        }
        const admissible = contacts.every(({ normal: n, boundaryVelocity: bv }) =>
          (vx - bv.x) * n.x + (vy - bv.y) * n.y + (vz - bv.z) * n.z >= -1e-10);
        if (admissible) break;
        if (iteration === 31) return fail('contact velocity constraints unresolved', true,
          { collisionWork, neighborVisits, particleIndex: i });
      }
    }
    outVel[o] = vx;
    outVel[o + 1] = vy;
    outVel[o + 2] = vz;
    if (![vx, vy, vz].every(Number.isFinite)) {
      throw new RangeError('velocity reconstruction produced a non-finite value');
    }
    if (isSpilledParticle(vesselSnap, originVec, readParticle(predicted, i), radius)) {
      spilledCount++;
    }
  }

  if (finalDensity.warnings?.length) {
    for (const w of finalDensity.warnings) warnings.push(w);
  }

  return {
    ok: true,
    positions: predicted,
    velocities: outVel,
    particleCount: count,
    density: {
      diagnosticsComplete: true,
      converged: finalDensity.converged,
      densities: finalDensity.densities,
      constraints: finalDensity.constraints,
      lambdas: finalDensity.lambdas,
      maxConstraint: finalDensity.maxConstraint,
      meanDensity: finalDensity.meanDensity,
      maxDensity: finalDensity.maxDensity,
      neighborVisits: finalDensity.neighborVisits,
      budgetExhausted: false,
      iterationsRequested: densityIterations,
      iterationsPerformed: densityIterationsPerformed,
      degenerateCoincident: finalDensity.degenerateCoincident,
    },
    collisionWork,
    neighborVisits,
    contactCount,
    spilledCount,
    warnings: Object.freeze(warnings.slice()),
    notes: Object.freeze([
      'no viscosity/cohesion/two-way Jolt/GPU/surface reconstruction',
      'density diagnostics describe returned glass-constrained positions',
      'open mouth permits spill; spilled particles stay in the population',
    ]),
  };
}
