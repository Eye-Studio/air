import { createGlassVessel, advanceVesselPose } from './vessel.mjs';
import { seedVesselLiquid } from './particle-seed.mjs';
import { advanceLiquid } from './liquid-advance.mjs';
import { LIQUID_STEP_BUDGET_DEFAULTS } from './liquid-step.mjs';

const zero = Object.freeze({ x: 0, y: 0, z: 0 });
const copy = value => structuredClone(value);
function vector(value, name) {
  if (!value || !['x', 'y', 'z'].every(k => Number.isFinite(value[k]))) {
    throw new TypeError(`${name} must be finite`);
  }
  return { x: value.x, y: value.y, z: value.z };
}
function positive(value, name) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`invalid ${name}`);
  return value;
}

/** Headless gameplay owner. Poses and particles remain in solver-local meters;
 * origin is separate f64 world metadata, never re-added during integration.
 * Vessel, liquid and time commit together, including multi-substep frames.
 */
export function createLiquidSession({ vessel, origin = zero, spacing = .012,
  fillDepth = .032, restDensity = 1000, smoothingRadius = spacing * 2,
  densityIterations = 4, gravity = { x: 0, y: -9.81, z: 0 },
  fixedStep = 1 / 120, maxFrameSteps = 16,
  maxNeighborVisits = LIQUID_STEP_BUDGET_DEFAULTS.maxNeighborVisits,
  maxCollisionWork = LIQUID_STEP_BUDGET_DEFAULTS.maxCollisionWork,
  maxParticles = 8192 } = {}) {
  const worldOrigin = vector(origin, 'origin');
  const position = vector(vessel?.pose?.position, 'vessel position');
  const localVessel = createGlassVessel({ innerRadius: vessel.innerRadius,
    wallThickness: vessel.outerRadius - vessel.innerRadius, height: vessel.height,
    bottomThickness: vessel.bottomThickness, orientation: vessel.pose.orientation,
    position: vector({ x: position.x - worldOrigin.x, y: position.y - worldOrigin.y,
      z: position.z - worldOrigin.z }, 'local vessel position') });
  const seed = seedVesselLiquid({ vessel: localVessel, spacing, fillDepth,
    restDensity, maxParticles });
  positive(fixedStep, 'fixedStep');
  positive(smoothingRadius, 'smoothingRadius');
  const acceleration = vector(gravity, 'gravity');
  if (!Number.isInteger(maxFrameSteps) || maxFrameSteps < 1 || maxFrameSteps > 256
    || !Number.isInteger(densityIterations) || densityIterations < 0
    || densityIterations > LIQUID_STEP_BUDGET_DEFAULTS.maxDensityIterations) {
    throw new RangeError('invalid session step limits');
  }
  for (const budget of [maxNeighborVisits, maxCollisionWork]) {
    if (!Number.isSafeInteger(budget) || budget < 1) throw new RangeError('invalid session work budget');
  }
  const initial = { vessel: localVessel, positions: seed.positions, velocities: seed.velocities, time: 0 };
  let state = copy(initial);
  function snapshot() {
    return { ...copy(state), origin: { ...worldOrigin }, coordinateSpace: 'solver-local',
      particleCount: seed.particleCount, particleMass: seed.particleMass,
      representedVolumeM3: seed.representedVolumeM3, totalMass: seed.totalMass };
  }
  function advance(dt, { linearVelocity = zero, angularVelocity = zero } = {}) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('dt must be finite and nonnegative');
    const linear = vector(linearVelocity, 'linearVelocity');
    const angular = vector(angularVelocity, 'angularVelocity');
    const speed = Math.hypot(angular.x, angular.y, angular.z);
    if (!Number.isFinite(speed)) throw new RangeError('angular speed overflow');
    if (dt === 0) return { ok: true, paused: true, steps: 0, neighborVisits: 0, collisionWork: 0 };
    const count = Math.ceil(Math.max(dt / fixedStep, speed * dt / (Math.PI / 4)));
    const fail = (reason, stats = {}) => ({ ok: false, reason, ...stats });
    if (!Number.isSafeInteger(count) || count > maxFrameSteps) return fail('session-step-budget');
    if (!Number.isFinite(state.time + dt) || state.time + dt <= state.time) return fail('session-time-resolution');
    const subDt = dt / count;
    let working = copy(state), neighborVisits = 0, collisionWork = 0, steps = 0, last;
    for (let i = 0; i < count; i++) {
      if (neighborVisits >= maxNeighborVisits || collisionWork >= maxCollisionWork) {
        return fail('session-work-budget', { steps, neighborVisits, collisionWork });
      }
      advanceVesselPose(working.vessel, { linearVelocity: linear, angularVelocity: angular }, subDt);
      const result = advanceLiquid({ positions: working.positions, velocities: working.velocities,
        vessel: working.vessel, origin: zero, dt: subDt, radius: seed.radius,
        particleMass: seed.particleMass, restDensity, smoothingRadius, densityIterations,
        gravity: acceleration, maxParticles,
        maxNeighborVisits: maxNeighborVisits - neighborVisits,
        maxCollisionWork: maxCollisionWork - collisionWork });
      neighborVisits += result.neighborVisits; collisionWork += result.collisionWork;
      if (!result.ok) return fail(result.reason, { steps, neighborVisits, collisionWork });
      working.positions = result.positions; working.velocities = result.velocities;
      steps++; last = result;
    }
    working.time = state.time + dt;
    state = working;
    return { ok: true, steps, neighborVisits, collisionWork, density: copy(last.density) };
  }
  return Object.freeze({ snapshot, advance, reset() { state = copy(initial); return snapshot(); } });
}
