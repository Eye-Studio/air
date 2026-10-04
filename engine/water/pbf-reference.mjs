/**
 * Bounded CPU Position Based Fluids density projection reference.
 *
 * Implements Macklin/Mueller PBF eqs.1,2,11,12 and opt-in artificial pressure:
 *   ρᵢ = Σⱼ mⱼ W_poly6(pᵢ−pⱼ, h)                         (eq 2)
 *   Cᵢ = max(ρᵢ/ρ₀ − 1, 0)   // compression-only variant of eq 1
 *   λᵢ = −Cᵢ / (Σₖ |∇_{pₖ} Cᵢ|² + ε)                     (eq 11)
 *   Δpᵢ = Σⱼ (mⱼ/ρ₀)(λᵢ+λⱼ) ∇W_spiky(pᵢ−pⱼ, h)          (eq 12, mass-scaled)
 *
 * Scope: simultaneous Jacobi density projection on packed Float64 LOCAL-meter
 * positions with equal positive particle mass. Spatial-cell neighbor indexing
 * (cell size = h, all 27 neighbor cells, support radius check, rebuild each
 * iteration). No particle spawn/despawn. Does not mutate inputs.
 *
 * NOT implemented (documented intentionally):
 *   - cohesion / surface tension
 *   - XSPH / viscosity
 *   - vessel / solid boundary collision (coordinator owns vessel-collision.mjs)
 *   - time integration / gravity / predicted positions
 *   - GPU shared compute or game-scene wiring
 *
 * Regularization ε (epsilon): added to Σ|∇C|² in eq 11. With dimensionless C
 * and ∇_p C = (m/ρ₀)∇W_spiky, |∇C| has units 1/m, so ε has units 1/m².
 */

import { normalizePressureStrength, pbfArtificialPressure } from './pbf-pressure.mjs';

export const PBF_KERNEL = Object.freeze({
  // Poly6 density kernel constant factor: 315 / (64 π h⁹) applied to (h²−r²)³
  poly6Numerator: 315,
  poly6DenominatorFactor: 64 * Math.PI,
  // Spiky gradient magnitude factor: 45 / (π h⁶) applied to (h−r)² r̂ (negative)
  spikyNumerator: 45,
  spikyDenominatorFactor: Math.PI,
});

export const PBF_BUDGET_DEFAULTS = Object.freeze({
  maxParticles: 8192,
  maxIterations: 32,
  // Hard cap on neighbor examinations across one projectDensity call.
  maxNeighborVisits: 8_000_000,
  // Pair distance below which coincident degeneracy is reported (meters).
  coincidentEpsilonM: 1e-12,
});

const POLY6_COEFF = PBF_KERNEL.poly6Numerator / PBF_KERNEL.poly6DenominatorFactor;
const SPIKY_COEFF = PBF_KERNEL.spikyNumerator / PBF_KERNEL.spikyDenominatorFactor;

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

/** Poly6 W(r,h). Includes the r=0 self term. Units: 1/m³. */
export function poly6Weight(r, h) {
  if (!(r >= 0) || !(h > 0) || r > h) return 0;
  const h2 = h * h;
  const diff = h2 - r * r;
  const h9 = h2 * h2 * h2 * h2 * h; // h⁸·h = h⁹
  return POLY6_COEFF * (diff * diff * diff) / h9;
}

/** Spiky ∇W(r⃗,h). Zero at r=0 (undefined direction) and outside support. Units: 1/m⁴. */
export function spikyGradient(dx, dy, dz, h) {
  const r2 = dx * dx + dy * dy + dz * dz;
  if (!(h > 0) || r2 <= 0 || r2 > h * h) return { x: 0, y: 0, z: 0 };
  const r = Math.sqrt(r2);
  const t = h - r;
  const h2 = h * h;
  const h6 = h2 * h2 * h2;
  const scale = -SPIKY_COEFF * (t * t) / h6 / r;
  return { x: scale * dx, y: scale * dy, z: scale * dz };
}

function cellKey(cx, cy, cz) {
  // Deterministic string key; supports negative cell coordinates.
  return `${cx},${cy},${cz}`;
}

function cellCoordinate(position, h) {
  const cell = Math.floor(position / h);
  if (!Number.isSafeInteger(cell) || Math.abs(cell) >= Number.MAX_SAFE_INTEGER) {
    throw new RangeError('particle coordinates require local rebasing for spatial cells');
  }
  return cell;
}

function buildSpatialCells(positions, count, h) {
  const cells = new Map();
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    const cx = cellCoordinate(positions[o], h);
    const cy = cellCoordinate(positions[o + 1], h);
    const cz = cellCoordinate(positions[o + 2], h);
    const key = cellKey(cx, cy, cz);
    let bucket = cells.get(key);
    if (!bucket) {
      bucket = [];
      cells.set(key, bucket);
    }
    bucket.push(i);
  }
  // Keep insertion order by particle index (pushed in ascending i).
  return cells;
}

/**
 * Project particle positions to reduce compressive density error.
 *
 * @param {object} args
 * @param {Float64Array|ArrayLike<number>} args.positions packed xyz LOCAL meters
 * @param {number} args.particleMass equal particle mass (kg), positive
 * @param {number} args.restDensity ρ₀ (kg/m³), positive
 * @param {number} args.smoothingRadius kernel support h (m), positive
 * @param {number} args.epsilon regularization ε in eq 11 (units 1/m²), non-negative
 * @param {number} [args.iterations=4] Jacobi projection iterations (bounded)
 * @param {number} [args.densityTolerance=1e-3] max compression C for convergence
 * @param {number} [args.maxParticles]
 * @param {number} [args.maxIterations]
 * @param {number} [args.maxNeighborVisits]
 * @param {number} [args.coincidentEpsilonM]
 * @returns {object} corrected positions + density/constraint diagnostics
 */
export function projectDensity({
  positions,
  particleMass,
  restDensity,
  smoothingRadius,
  epsilon,
  pressureStrength = 0,
  iterations = 4,
  densityTolerance = 1e-3,
  maxParticles = PBF_BUDGET_DEFAULTS.maxParticles,
  maxIterations = PBF_BUDGET_DEFAULTS.maxIterations,
  maxNeighborVisits = PBF_BUDGET_DEFAULTS.maxNeighborVisits,
  coincidentEpsilonM = PBF_BUDGET_DEFAULTS.coincidentEpsilonM,
} = {}) {
  if (positions == null || typeof positions.length !== 'number') {
    throw new TypeError('positions must be a packed array-like of Float64 xyz');
  }
  if (!Number.isSafeInteger(positions.length) || positions.length < 0 || positions.length % 3 !== 0) {
    throw new RangeError('positions length must be a multiple of 3');
  }
  assertPositive(particleMass, 'particleMass');
  assertPositive(restDensity, 'restDensity');
  assertPositive(smoothingRadius, 'smoothingRadius');
  assertNonNegative(epsilon, 'epsilon');
  pressureStrength = normalizePressureStrength(pressureStrength, smoothingRadius);
  assertPositive(densityTolerance, 'densityTolerance');
  assertPositive(coincidentEpsilonM, 'coincidentEpsilonM');
  assertIntegerInRange(maxParticles, 'maxParticles', 0, 1_000_000);
  assertIntegerInRange(maxIterations, 'maxIterations', 0, 10_000);
  assertIntegerInRange(maxNeighborVisits, 'maxNeighborVisits', 1, Number.MAX_SAFE_INTEGER);
  assertIntegerInRange(iterations, 'iterations', 0, maxIterations);

  const count = positions.length / 3;
  if (count > maxParticles) {
    throw new RangeError(`particle count ${count} exceeds maxParticles ${maxParticles}`);
  }
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) {
      throw new RangeError(`positions[${i}] is not finite`);
    }
  }

  const out = new Float64Array(positions.length);
  out.set(positions);
  const densities = new Float64Array(count);
  const constraints = new Float64Array(count);
  const lambdas = new Float64Array(count);
  const delta = new Float64Array(positions.length);

  const h = smoothingRadius;
  const h2 = h * h;
  const invRest = 1 / restDensity;
  const massOverRest = particleMass * invRest;
  const selfW = poly6Weight(0, h);
  const coincidentEps2 = coincidentEpsilonM * coincidentEpsilonM;
  const h6 = h2 * h2 * h2;
  if (![h2, h6, SPIKY_COEFF / h6, selfW, invRest, massOverRest, particleMass * selfW, coincidentEps2]
    .every(value => Number.isFinite(value) && value > 0)) {
    throw new RangeError('fluid parameters exceed supported numerical range');
  }

  let neighborVisits = 0;
  let iterationsPerformed = 0;
  let converged = count === 0 || iterations === 0;
  let maxConstraint = 0;
  let degenerateCoincident = false;
  let budgetExhausted = false;
  const warnings = [];

  if (count === 0) {
    return {
      positions: out,
      densities,
      constraints,
      lambdas,
      particleCount: 0,
      particleMass,
      restDensity,
      smoothingRadius: h,
      epsilon,
      epsilonUnits: '1/m^2',
      iterationsRequested: iterations,
      iterationsPerformed: 0,
      converged: true,
      diagnosticsComplete: true,
      maxConstraint: 0,
      meanDensity: 0,
      maxDensity: 0,
      degenerateCoincident: false,
      budgetExhausted: false,
      neighborVisits: 0,
      warnings: Object.freeze(['empty population: no particles to project']),
      notes: Object.freeze([
        'compression-only C=max(rho/rho0-1,0)',
        'tensile/cohesion/viscosity/artificial-pressure not implemented',
      ]),
    };
  }

  // Sparse / single-particle populations keep self-density only.
  for (let iter = 0; iter < iterations; iter++) {
    const cells = buildSpatialCells(out, count, h);
    maxConstraint = 0;
    let iterNeighborVisits = 0;

    // Pass 1: densities, constraints, lambdas (Jacobi: all from current positions).
    for (let i = 0; i < count; i++) {
      const ix = out[i * 3];
      const iy = out[i * 3 + 1];
      const iz = out[i * 3 + 2];
      const cx = cellCoordinate(ix, h);
      const cy = cellCoordinate(iy, h);
      const cz = cellCoordinate(iz, h);

      let rho = 0;
      let gradSelfX = 0;
      let gradSelfY = 0;
      let gradSelfZ = 0;
      let sumGradSq = 0;

      for (let oz = -1; oz <= 1; oz++) {
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const bucket = cells.get(cellKey(cx + ox, cy + oy, cz + oz));
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              const j = bucket[b];
              if (neighborVisits + iterNeighborVisits >= maxNeighborVisits) {
                budgetExhausted = true;
                warnings.push(`maxNeighborVisits ${maxNeighborVisits} exhausted at iteration ${iter}`);
                break;
              }
              iterNeighborVisits++;
              const jx = out[j * 3];
              const jy = out[j * 3 + 1];
              const jz = out[j * 3 + 2];
              const dx = ix - jx;
              const dy = iy - jy;
              const dz = iz - jz;
              const r2 = dx * dx + dy * dy + dz * dz;
              if (r2 > h2) continue; // support check
              if (i !== j && r2 <= coincidentEps2) degenerateCoincident = true;

              const r = Math.sqrt(r2);
              rho += particleMass * poly6Weight(r, h);

              if (i === j) continue;
              const g = spikyGradient(dx, dy, dz, h);
              const gx = massOverRest * g.x;
              const gy = massOverRest * g.y;
              const gz = massOverRest * g.z;
              gradSelfX += gx;
              gradSelfY += gy;
              gradSelfZ += gz;
              sumGradSq += gx * gx + gy * gy + gz * gz;
            }
            if (budgetExhausted) break;
          }
          if (budgetExhausted) break;
        }
        if (budgetExhausted) break;
      }
      if (budgetExhausted) break;

      if (!(rho > 0) || !Number.isFinite(rho)) {
        throw new RangeError('density evaluation produced an invalid density');
      }

      densities[i] = rho;
      const cRaw = rho * invRest - 1;
      const c = cRaw > 0 ? cRaw : 0; // compression-only
      constraints[i] = c;
      if (c > maxConstraint) maxConstraint = c;

      sumGradSq += gradSelfX * gradSelfX + gradSelfY * gradSelfY + gradSelfZ * gradSelfZ;
      if (!Number.isFinite(cRaw) || !Number.isFinite(sumGradSq + epsilon)
        || (c > 0 && sumGradSq + epsilon <= 0)) {
        throw new RangeError('density constraint is numerically singular or overflowing');
      }
      lambdas[i] = c === 0 ? 0 : -c / (sumGradSq + epsilon);
      if (!Number.isFinite(lambdas[i])) {
        throw new RangeError('density multiplier exceeded numerical range');
      }
    }
    neighborVisits += iterNeighborVisits;
    if (budgetExhausted) break;
    // This error belongs to the current positions; do not move an already
    // acceptable population and then stop using the old error estimate.
    if (maxConstraint <= densityTolerance && pressureStrength === 0) {
      converged = true;
      break;
    }

    // Pass 2: simultaneous position deltas from frozen lambdas.
    delta.fill(0);
    for (let i = 0; i < count; i++) {
      const ix = out[i * 3];
      const iy = out[i * 3 + 1];
      const iz = out[i * 3 + 2];
      const cx = cellCoordinate(ix, h);
      const cy = cellCoordinate(iy, h);
      const cz = cellCoordinate(iz, h);
      const li = lambdas[i];
      let dxSum = 0;
      let dySum = 0;
      let dzSum = 0;

      for (let oz = -1; oz <= 1; oz++) {
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const bucket = cells.get(cellKey(cx + ox, cy + oy, cz + oz));
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              const j = bucket[b];
              if (neighborVisits >= maxNeighborVisits) {
                budgetExhausted = true;
                warnings.push(`maxNeighborVisits ${maxNeighborVisits} exhausted during deltas at iteration ${iter}`);
                break;
              }
              neighborVisits++;
              if (j === i) continue;
              const dx = ix - out[j * 3];
              const dy = iy - out[j * 3 + 1];
              const dz = iz - out[j * 3 + 2];
              const r2 = dx * dx + dy * dy + dz * dz;
              if (r2 > h2 || r2 === 0) continue;
              const g = spikyGradient(dx, dy, dz, h);
              const pressure = pbfArtificialPressure(r2, h2, pressureStrength);
              const coeff = pressureStrength === 0 ? massOverRest * (li + lambdas[j])
                : massOverRest * (li + lambdas[j] + pressure);
              dxSum += coeff * g.x;
              dySum += coeff * g.y;
              dzSum += coeff * g.z;
            }
            if (budgetExhausted) break;
          }
          if (budgetExhausted) break;
        }
        if (budgetExhausted) break;
      }
      if (budgetExhausted) break;
      delta[i * 3] = dxSum;
      delta[i * 3 + 1] = dySum;
      delta[i * 3 + 2] = dzSum;
    }
    if (budgetExhausted) break;

    for (let k = 0; k < out.length; k++) {
      out[k] += delta[k];
      if (!Number.isFinite(out[k])) {
        throw new RangeError('projection produced a non-finite position');
      }
    }

    iterationsPerformed = iter + 1;
  }

  // Final diagnostic densities/constraints from corrected positions.
  {
    const cells = buildSpatialCells(out, count, h);
    maxConstraint = 0;
    let maxDensity = 0;
    let meanDensity = 0;
    for (let i = 0; i < count && !budgetExhausted; i++) {
      const ix = out[i * 3];
      const iy = out[i * 3 + 1];
      const iz = out[i * 3 + 2];
      const cx = cellCoordinate(ix, h);
      const cy = cellCoordinate(iy, h);
      const cz = cellCoordinate(iz, h);
      let rho = 0;
      for (let oz = -1; oz <= 1; oz++) {
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const bucket = cells.get(cellKey(cx + ox, cy + oy, cz + oz));
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              const j = bucket[b];
              if (neighborVisits >= maxNeighborVisits) {
                budgetExhausted = true;
                break;
              }
              neighborVisits++;
              const dx = ix - out[j * 3];
              const dy = iy - out[j * 3 + 1];
              const dz = iz - out[j * 3 + 2];
              const r2 = dx * dx + dy * dy + dz * dz;
              if (r2 > h2) continue;
              if (i !== j && r2 <= coincidentEps2) degenerateCoincident = true;
              rho += particleMass * poly6Weight(Math.sqrt(r2), h);
            }
            if (budgetExhausted) break;
          }
          if (budgetExhausted) break;
        }
        if (budgetExhausted) break;
      }
      if (budgetExhausted) break;
      if (!(rho > 0) || !Number.isFinite(rho * invRest)) {
        throw new RangeError('final density evaluation exceeded numerical range');
      }
      densities[i] = rho;
      const c = Math.max(rho * invRest - 1, 0);
      constraints[i] = c;
      if (c > maxConstraint) maxConstraint = c;
      if (rho > maxDensity) maxDensity = rho;
      meanDensity += (rho - meanDensity) / (i + 1);
      if (budgetExhausted) break;
    }

    if (budgetExhausted) {
      converged = false;
      warnings.push('density diagnostics unavailable: neighbor budget exhausted');
    } else if (iterations === 0) {
      converged = maxConstraint <= densityTolerance;
      iterationsPerformed = 0;
    } else {
      converged = maxConstraint <= densityTolerance;
    }

    if (degenerateCoincident) {
      warnings.push('coincident or near-coincident particles: gradients/denominator may be degenerate');
    }
    if (!converged && !budgetExhausted) {
      warnings.push(`non-converged after ${iterationsPerformed} iteration(s); maxConstraint=${maxConstraint}`);
    }

    // Verify input was not aliased/mutated.
    // (Caller may pass a view; we never write through the input reference.)

    return {
      positions: out,
      densities: budgetExhausted ? null : densities,
      constraints: budgetExhausted ? null : constraints,
      lambdas: budgetExhausted ? null : lambdas,
      diagnosticsComplete: !budgetExhausted,
      particleCount: count,
      particleMass,
      restDensity,
      smoothingRadius: h,
      epsilon,
      epsilonUnits: '1/m^2',
      iterationsRequested: iterations,
      iterationsPerformed,
      converged,
      maxConstraint: budgetExhausted ? null : maxConstraint,
      meanDensity: budgetExhausted ? null : meanDensity,
      maxDensity: budgetExhausted ? null : maxDensity,
      degenerateCoincident,
      budgetExhausted,
      neighborVisits,
      warnings: Object.freeze(warnings.slice()),
      notes: Object.freeze([
        'compression-only C=max(rho/rho0-1,0)',
        'tensile/cohesion/viscosity/artificial-pressure not implemented',
        'no vessel boundary or time integration in this module',
      ]),
    };
  }
}
