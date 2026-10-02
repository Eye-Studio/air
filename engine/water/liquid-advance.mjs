import { stepLiquid, LIQUID_STEP_BUDGET_DEFAULTS } from './liquid-step.mjs';
import { createVesselMotion } from './vessel-motion.mjs';

/** Bounded transactional subdivision of one frozen vessel-motion interval.
 * Failed attempts consume the SAME global work budgets. The caller commits
 * vessel/player state only after ok; external objects are never mutated here.
 */
export function advanceLiquid(args, { maxDepth = 8, maxSubsteps = 256, maxAttempts = 511 } = {}) {
  for (const [name, n, limit] of [['maxDepth', maxDepth, 20], ['maxSubsteps', maxSubsteps, 4096], ['maxAttempts', maxAttempts, 8191]]) {
    if (!Number.isInteger(n) || n < (name === 'maxDepth' ? 0 : 1) || n > limit) throw new RangeError(`invalid ${name}`);
  }
  const { positions, velocities, vessel, dt, origin } = args;
  if (!(positions instanceof Float64Array) || !(velocities instanceof Float64Array)
    || positions.length !== velocities.length || positions.length % 3 !== 0) {
    throw new TypeError('advanceLiquid requires matching packed Float64 state');
  }
  const motion = createVesselMotion(vessel, dt, origin);
  const maxNeighbors = args.maxNeighborVisits ?? LIQUID_STEP_BUDGET_DEFAULTS.maxNeighborVisits;
  const maxCollision = args.maxCollisionWork ?? LIQUID_STEP_BUDGET_DEFAULTS.maxCollisionWork;
  for (const budget of [maxNeighbors, maxCollision]) {
    if (!Number.isSafeInteger(budget) || budget < 1) throw new RangeError('invalid global fluid budget');
  }
  let workingPositions = positions, workingVelocities = velocities;
  let neighborVisits = 0, collisionWork = 0, attempts = 0, substeps = 0, last;
  const pending = [{ start: 0, end: 1, depth: 0 }];
  const fail = reason => ({ ok: false, reason, positions: positions.slice(), velocities: velocities.slice(),
    particleCount: positions.length / 3, neighborVisits, collisionWork, attempts, substeps });
  while (pending.length) {
    if (attempts >= maxAttempts || substeps >= maxSubsteps) return fail('adaptive-step-budget');
    if (neighborVisits >= maxNeighbors || collisionWork >= maxCollision) return fail('global-fluid-work-budget');
    const interval = pending.pop();
    const childDt = dt * (interval.end - interval.start);
    if (!(childDt > 0)) return fail('temporal-resolution-exhausted');
    const childVessel = { ...vessel, previousPose: motion.poseAt(interval.start),
      pose: motion.poseAt(interval.end), linearVelocity: motion.linearVelocity,
      angularVelocity: motion.angularVelocity };
    const result = stepLiquid({ ...args, positions: workingPositions, velocities: workingVelocities,
      vessel: childVessel, origin: { x: 0, y: 0, z: 0 }, dt: childDt,
      maxNeighborVisits: maxNeighbors - neighborVisits, maxCollisionWork: maxCollision - collisionWork });
    attempts++;
    neighborVisits += result.neighborVisits ?? 0;
    collisionWork += result.collisionWork ?? 0;
    if (result.ok) {
      workingPositions = result.positions; workingVelocities = result.velocities;
      last = result; substeps++;
      continue;
    }
    if (!result.retrySubstep || interval.depth >= maxDepth) return fail(result.reason);
    const middle = (interval.start + interval.end) * .5;
    if (middle <= interval.start || middle >= interval.end) return fail('temporal-resolution-exhausted');
    pending.push({ start: middle, end: interval.end, depth: interval.depth + 1 },
      { start: interval.start, end: middle, depth: interval.depth + 1 });
  }
  return { ...last, neighborVisits, collisionWork, attempts, substeps };
}
