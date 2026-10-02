import test from 'node:test';
import assert from 'node:assert/strict';
import {
  projectDensity,
  PBF_BUDGET_DEFAULTS,
} from '../engine/water/pbf-reference.mjs';

const close = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b} ±${e}`);

// ---------------------------------------------------------------------------
// Independent brute-force oracle (re-derived from PBF eqs 1,2,11,12).
// Intentionally does NOT import poly6/spiky helpers from the module under test.
// ---------------------------------------------------------------------------
const ORACLE_POLY6 = 315 / (64 * Math.PI);
const ORACLE_SPIKY = 45 / Math.PI;

function oraclePoly6(r, h) {
  if (!(r >= 0) || r > h) return 0;
  const h2 = h * h;
  const d = h2 - r * r;
  return ORACLE_POLY6 * d * d * d / (h2 * h2 * h2 * h2 * h);
}

function oracleSpikyGrad(dx, dy, dz, h) {
  const r2 = dx * dx + dy * dy + dz * dz;
  if (r2 <= 0 || r2 > h * h) return { x: 0, y: 0, z: 0 };
  const r = Math.sqrt(r2);
  const t = h - r;
  const scale = -ORACLE_SPIKY * t * t / (h * h * h * h * h * h) / r;
  return { x: scale * dx, y: scale * dy, z: scale * dz };
}

function oracleDensities(positions, mass, h) {
  const n = positions.length / 3;
  const rho = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) {
      const dx = positions[i * 3] - positions[j * 3];
      const dy = positions[i * 3 + 1] - positions[j * 3 + 1];
      const dz = positions[i * 3 + 2] - positions[j * 3 + 2];
      sum += mass * oraclePoly6(Math.hypot(dx, dy, dz), h);
    }
    rho[i] = sum;
  }
  return rho;
}

/** One simultaneous Jacobi PBF density iteration (all-pairs). */
function oracleOneIteration(positions, mass, restDensity, h, epsilon) {
  const n = positions.length / 3;
  const invRest = 1 / restDensity;
  const mOr = mass * invRest;
  const rho = oracleDensities(positions, mass, h);
  const lambdas = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const c = Math.max(rho[i] * invRest - 1, 0);
    let sx = 0, sy = 0, sz = 0, sumSq = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const dx = positions[i * 3] - positions[j * 3];
      const dy = positions[i * 3 + 1] - positions[j * 3 + 1];
      const dz = positions[i * 3 + 2] - positions[j * 3 + 2];
      const g = oracleSpikyGrad(dx, dy, dz, h);
      const gx = mOr * g.x, gy = mOr * g.y, gz = mOr * g.z;
      sx += gx; sy += gy; sz += gz;
      sumSq += gx * gx + gy * gy + gz * gz;
    }
    sumSq += sx * sx + sy * sy + sz * sz;
    lambdas[i] = c === 0 ? 0 : -c / (sumSq + epsilon);
  }
  const out = new Float64Array(positions);
  for (let i = 0; i < n; i++) {
    let dxSum = 0, dySum = 0, dzSum = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const dx = positions[i * 3] - positions[j * 3];
      const dy = positions[i * 3 + 1] - positions[j * 3 + 1];
      const dz = positions[i * 3 + 2] - positions[j * 3 + 2];
      const g = oracleSpikyGrad(dx, dy, dz, h);
      const coeff = mOr * (lambdas[i] + lambdas[j]);
      dxSum += coeff * g.x;
      dySum += coeff * g.y;
      dzSum += coeff * g.z;
    }
    out[i * 3] += dxSum;
    out[i * 3 + 1] += dySum;
    out[i * 3 + 2] += dzSum;
  }
  return { positions: out, lambdas, densities: rho };
}

function packGrid({ origin = [0, 0, 0], n = [3, 3, 3], spacing = 0.02 } = {}) {
  const out = new Float64Array(n[0] * n[1] * n[2] * 3);
  let k = 0;
  for (let z = 0; z < n[2]; z++) {
    for (let y = 0; y < n[1]; y++) {
      for (let x = 0; x < n[0]; x++) {
        out[k++] = origin[0] + x * spacing;
        out[k++] = origin[1] + y * spacing;
        out[k++] = origin[2] + z * spacing;
      }
    }
  }
  return out;
}

test('input validation rejects bad units/budgets and does not mutate positions', () => {
  const positions = new Float64Array([0, 0, 0, 0.02, 0, 0]);
  const clone = Float64Array.from(positions);
  assert.throws(() => projectDensity({
    positions, particleMass: 0, restDensity: 1000, smoothingRadius: 0.04, epsilon: 1e-6,
  }));
  assert.throws(() => projectDensity({
    positions, particleMass: 1, restDensity: -1, smoothingRadius: 0.04, epsilon: 1e-6,
  }));
  assert.throws(() => projectDensity({
    positions, particleMass: 1, restDensity: 1000, smoothingRadius: 0, epsilon: 1e-6,
  }));
  assert.throws(() => projectDensity({
    positions, particleMass: 1, restDensity: 1000, smoothingRadius: 0.04, epsilon: -1,
  }));
  assert.throws(() => projectDensity({
    positions: new Float64Array([1, 2]), particleMass: 1, restDensity: 1000,
    smoothingRadius: 0.04, epsilon: 1e-6,
  }));
  assert.throws(() => projectDensity({
    positions: new Float64Array([NaN, 0, 0]), particleMass: 1, restDensity: 1000,
    smoothingRadius: 0.04, epsilon: 1e-6,
  }));
  assert.throws(() => projectDensity({
    positions, particleMass: 1, restDensity: 1000, smoothingRadius: 0.04, epsilon: 1e-6,
    maxParticles: 1,
  }));
  assert.deepEqual(positions, clone);
});

test('empty and sparse populations stay finite with self density only', () => {
  const empty = projectDensity({
    positions: new Float64Array(0),
    particleMass: 0.001,
    restDensity: 1000,
    smoothingRadius: 0.04,
    epsilon: 1e-6,
    iterations: 4,
  });
  assert.equal(empty.particleCount, 0);
  assert.equal(empty.converged, true);
  assert.equal(empty.positions.length, 0);

  const h = 0.05;
  const mass = 0.001;
  const lone = projectDensity({
    positions: new Float64Array([-12.5, 3.25, -0.75]),
    particleMass: mass,
    restDensity: 1000,
    smoothingRadius: h,
    epsilon: 1e-6,
    iterations: 3,
  });
  const selfRho = mass * oraclePoly6(0, h);
  close(lone.densities[0], selfRho, 1e-12);
  assert.equal(lone.constraints[0], 0);
  assert.equal(lone.lambdas[0], 0);
  assert.deepEqual(Array.from(lone.positions), [-12.5, 3.25, -0.75]);
});

test('spatial neighbors match all-pairs density and one Jacobi iteration', () => {
  const h = 0.045;
  const spacing = 0.02;
  const mass = 1000 * spacing ** 3;
  const positions = packGrid({ origin: [-0.04, -0.02, -0.03], n: [4, 3, 3], spacing });
  const epsilon = 1e-6;
  const inputCopy = Float64Array.from(positions);

  const result = projectDensity({
    positions,
    particleMass: mass,
    restDensity: 1000,
    smoothingRadius: h,
    epsilon,
    iterations: 1,
    densityTolerance: 1e-12,
  });
  assert.deepEqual(positions, inputCopy, 'input must not be mutated');

  const oracle = oracleOneIteration(positions, mass, 1000, h, epsilon);
  const oracleRho = oracleDensities(positions, mass, h);
  for (let i = 0; i < oracleRho.length; i++) {
    // Lambdas/densities from the first (only) iteration use pre-update positions.
    close(result.lambdas[i], oracle.lambdas[i], 1e-9);
  }
  for (let i = 0; i < result.positions.length; i++) {
    close(result.positions[i], oracle.positions[i], 1e-9);
  }
  // Final diagnostic densities are after the correction.
  const afterRho = oracleDensities(result.positions, mass, h);
  for (let i = 0; i < afterRho.length; i++) {
    close(result.densities[i], afterRho[i], 1e-9);
  }
});

test('neighbor support edges and negative cell coordinates are included', () => {
  const h = 0.1;
  // Place pair across negative cell boundary, distance just inside support.
  const positions = new Float64Array([
    -0.05, -0.05, -0.05,
    -0.05 + (h - 1e-9), -0.05, -0.05,
  ]);
  const mass = 1;
  const result = projectDensity({
    positions,
    particleMass: mass,
    restDensity: mass * oraclePoly6(0, h), // lone rest => pair is over-dense
    smoothingRadius: h,
    epsilon: 1e-8,
    iterations: 0,
  });
  const expected = mass * oraclePoly6(0, h) + mass * oraclePoly6(h - 1e-9, h);
  close(result.densities[0], expected, 1e-9);
  close(result.densities[1], expected, 1e-9);

  // Exactly at support edge: Poly6 contribution is zero.
  const edge = new Float64Array([0, 0, 0, h, 0, 0]);
  const edgeRes = projectDensity({
    positions: edge,
    particleMass: mass,
    restDensity: 1000,
    smoothingRadius: h,
    epsilon: 1e-8,
    iterations: 0,
  });
  close(edgeRes.densities[0], mass * oraclePoly6(0, h), 1e-12);
});

test('dense compression maxConstraint decreases over iterations', () => {
  const spacing = 0.008;
  const h = 0.02;
  const restDensity = 1000;
  const mass = restDensity * (0.015 ** 3); // rest spacing larger than packed spacing
  const positions = packGrid({ origin: [0, 0, 0], n: [3, 3, 3], spacing });
  const before = projectDensity({
    positions, particleMass: mass, restDensity, smoothingRadius: h,
    epsilon: 1e-5, iterations: 0,
  });
  const after = projectDensity({
    positions, particleMass: mass, restDensity, smoothingRadius: h,
    epsilon: 1e-5, iterations: 6, densityTolerance: 1e-6,
  });
  assert.ok(before.maxConstraint > 0.05, `expected compressed start, got ${before.maxConstraint}`);
  assert.ok(after.maxConstraint < before.maxConstraint,
    `constraint did not improve: ${after.maxConstraint} >= ${before.maxConstraint}`);
  assert.equal(after.particleCount, 27);
});

test('free-surface underdense particles get zero compression constraint (no fake attraction)', () => {
  const h = 0.04;
  const spacing = 0.02;
  const restDensity = 1000;
  const mass = restDensity * spacing ** 3;
  // Two particles far apart relative to rest packing: each underdense.
  const positions = new Float64Array([0, 0, 0, 0.2, 0, 0]);
  const before = Float64Array.from(positions);
  const result = projectDensity({
    positions, particleMass: mass, restDensity, smoothingRadius: h,
    epsilon: 1e-6, iterations: 4,
  });
  assert.ok(result.constraints.every(c => c === 0));
  assert.ok(result.lambdas.every(l => l === 0));
  assert.deepEqual(Array.from(result.positions), Array.from(before));
});

test('mass, count and finiteness are preserved; coincident degeneracy reported', () => {
  const h = 0.03;
  const mass = 0.002;
  const positions = new Float64Array([
    1, 2, 3,
    1, 2, 3, // coincident
    1.01, 2, 3,
  ]);
  const result = projectDensity({
    positions,
    particleMass: mass,
    restDensity: 1000,
    smoothingRadius: h,
    epsilon: 1e-4,
    iterations: 2,
    densityTolerance: 1e-9,
  });
  assert.equal(result.particleCount, 3);
  assert.equal(result.particleMass, mass);
  assert.equal(result.degenerateCoincident, true);
  assert.ok(result.warnings.some(w => /coincident/i.test(w)));
  assert.ok(result.positions.every(Number.isFinite));
  assert.ok(result.densities.every(Number.isFinite));
  // Still non-converged is allowed; report honestly.
  assert.equal(typeof result.converged, 'boolean');
  assert.equal(result.epsilonUnits, '1/m^2');
});

test('uniform length scaling of positions and h preserves constraint ratios', () => {
  const h = 0.04;
  const spacing = 0.015;
  const restDensity = 1000;
  const mass = restDensity * spacing ** 3;
  const base = packGrid({ n: [3, 3, 2], spacing });
  const scale = 2.5;
  const scaled = Float64Array.from(base, v => v * scale);
  const a = projectDensity({
    positions: base, particleMass: mass, restDensity, smoothingRadius: h,
    epsilon: 1e-6, iterations: 2, densityTolerance: 1e-9,
  });
  // Mass ~ L³; |∇C|² ~ L⁻² so ε scales as 1/L².
  const massScaled = mass * scale ** 3;
  const b = projectDensity({
    positions: scaled, particleMass: massScaled, restDensity, smoothingRadius: h * scale,
    epsilon: 1e-6 / (scale * scale),
    iterations: 2, densityTolerance: 1e-9,
  });
  close(a.maxConstraint, b.maxConstraint, 1e-6);
  close(a.meanDensity / restDensity, b.meanDensity / restDensity, 1e-6);
  assert.equal(a.particleCount, b.particleCount);
  for (let i = 0; i < a.positions.length; i++) {
    close(a.positions[i] * scale, b.positions[i], 1e-6);
  }
});

test('resource budget exhaustion is reported without dropping particles', () => {
  const positions = packGrid({ n: [4, 4, 4], spacing: 0.01 });
  const result = projectDensity({
    positions,
    particleMass: 0.001,
    restDensity: 1000,
    smoothingRadius: 0.03,
    epsilon: 1e-6,
    iterations: 3,
    maxNeighborVisits: 50,
  });
  assert.equal(result.particleCount, 64);
  assert.equal(result.budgetExhausted, true);
  assert.equal(result.converged, false);
  assert.equal(result.positions.length, positions.length);
  assert.equal(result.neighborVisits, 50);
  assert.equal(result.diagnosticsComplete, false);
  assert.equal(result.densities, null);
  assert.equal(result.constraints, null);
  assert.equal(result.lambdas, null);
  assert.equal(result.maxConstraint, null);
  assert.equal(result.meanDensity, null);
});

test('zero-iteration diagnostic cannot report convergence from partial neighbors', () => {
  const positions = new Float64Array([0, 0, 0, 0.001, 0, 0]);
  const result = projectDensity({ positions, particleMass: 1, restDensity: 1000,
    smoothingRadius: 0.03, epsilon: 1e-6, iterations: 0, maxNeighborVisits: 1 });
  assert.equal(result.converged, false);
  assert.equal(result.budgetExhausted, true);
  assert.equal(result.neighborVisits, 1);
  assert.equal(result.maxDensity, null);
  assert.deepEqual(result.positions, positions);
});

test('numerical overflow, spatial-cell aliasing and singular constraints fail closed', () => {
  const args = { positions: [0, 0, 0], particleMass: 1, restDensity: 1000,
    smoothingRadius: 0.03, epsilon: 1e-6, iterations: 1 };
  for (const change of [
    { smoothingRadius: 1e-100 }, { smoothingRadius: 1e100 },
    { restDensity: Number.MIN_VALUE }, { particleMass: Number.MAX_VALUE },
    { coincidentEpsilonM: Number.MIN_VALUE },
    { positions: [1e20, 0, 0] }, { positions: { length: -3 } },
    { epsilon: 0 },
  ]) {
    assert.throws(() => projectDensity({ ...args, ...change }), RangeError);
  }
});

test('mean density remains finite when a sum would overflow', () => {
  const positions = Float64Array.from({ length: 60 }, (_, i) => i % 3 === 0 ? i : 0);
  const result = projectDensity({ positions, particleMass: 1e307, restDensity: 1e307,
    smoothingRadius: 1, epsilon: 1, iterations: 0 });
  assert.equal(result.diagnosticsComplete, true);
  assert.ok(Number.isFinite(result.meanDensity));
  assert.equal(result.meanDensity, result.densities[0]);
});

test('convergence is checked on the same positions that are returned', () => {
  const positions = [0, 0, 0, 0.05, 0, 0, 0.55, 0, 0];
  const result = projectDensity({ positions, particleMass: 0.3, restDensity: 1,
    smoothingRadius: 1, epsilon: 1e-6, iterations: 4, densityTolerance: 0.135 });
  assert.equal(result.converged, true);
  assert.ok(result.maxConstraint <= 0.135);
  assert.equal(result.iterationsPerformed, 0);
  assert.deepEqual(Array.from(result.positions), positions);
  const corrected = projectDensity({ positions, particleMass: 0.3, restDensity: 1,
    smoothingRadius: 1, epsilon: 1e-6, iterations: 4, densityTolerance: 0.13 });
  assert.equal(corrected.converged, true);
  assert.ok(corrected.maxConstraint <= 0.13);
  assert.ok(corrected.iterationsPerformed > 1);
});

test('defaults expose explicit budgets and skip unimplemented fluid features in notes', () => {
  assert.ok(PBF_BUDGET_DEFAULTS.maxParticles >= 1);
  const positions = new Float64Array([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0]);
  const result = projectDensity({
    positions,
    particleMass: 1e-3,
    restDensity: 1000,
    smoothingRadius: 0.03,
    epsilon: 1e-6,
    iterations: 1,
  });
  assert.ok(result.notes.some(n => /tensile|cohesion|viscosity|artificial/i.test(n)));
  assert.ok(result.notes.some(n => /compression-only/i.test(n)));
});
