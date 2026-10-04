import { createBoundaryEnergyCsrFixtures } from './boundary-energy-csr-fixtures.mjs';

/** Independent SI-units oracle: positions.w is NOT a particle mass. */
export function boundaryKickReference(velocities, forces, countF, mass, dt) {
  const result = Float64Array.from(velocities);
  for (let i = 0; i < countF; i++) {
    for (let k = 0; k < 3; k++) {
      const lane = i * 4 + k;
      result[lane] += forces[lane] / mass * dt;
    }
  }
  return result;
}

export function createBoundaryKickFixtures() {
  const base = createBoundaryEnergyCsrFixtures().find(f => f.name === 'asymmetric-reactions');
  const velocities = Float32Array.from({ length: base.initial.length }, (_, i) =>
    i % 4 === 3 ? -i / 8 : (i % 7 - 3) / 16);
  // A nonzero padding witness catches accidental mass interpretation or replacement.
  const positions = base.positions.slice();
  for (let i = 0; i < positions.length / 4; i++) positions[i * 4 + 3] = i % 2 ? -7 : 0;
  const original = { ...base, positions, velocities, mass: Math.fround(.000512), dt: Math.fround(1 / 120) };
  const solidUniform = original.uniform.slice(); solidUniform[0] = 0; solidUniform[1] = base.total;
  const emptyUniform = original.uniform.slice(); emptyUniform[0] = emptyUniform[1] = 0;
  return [
    { ...original, name: 'force-N-kick' },
    { ...original, name: 'double-mass', mass: Math.fround(original.mass * 2) },
    { ...original, name: 'half-dt', dt: Math.fround(original.dt / 2) },
    { ...original, name: 'pause', dt: 0 },
    { ...original, name: 'solid-only-no-fluid-kick', countF: 0, countB: base.total, uniform: solidUniform },
    { ...original, name: 'empty-retained-tail', countF: 0, countB: 0, total: 0, uniform: emptyUniform,
      offsets: Uint32Array.of(0), neighbors: Uint32Array.of(0) },
    { ...original, name: 'sticky-root', rootFailure: 4 },
    { ...original, name: 'failed-energy', corruptStatus: 0 },
    { ...original, name: 'missing-density', corruptStatus: 1 },
    { ...original, name: 'wrong-edge-counter', corruptStatus: 2 },
    { ...original, name: 'missing-force-publication', corruptStatus: 3 },
    { ...original, name: 'bad-CSR-terminal', corruptOffset: true },
    { ...original, name: 'overflow-kick', mass: 2 ** -126, injectedForce: Math.fround(3e38) },
    { ...original, name: 'paused-huge-force-no-division', dt: 0, mass: 2 ** -126,
      injectedForce: Math.fround(3e38), injectedFinite: true },
    { ...original, name: 'finite-delta-after-acceleration-overflow', mass: 2 ** -126,
      injectedForce: 8, injectedFinite: true },
  ];
}

export function validateBoundaryKick(fixture, actual, root) {
  const reject = fixture.rootFailure || fixture.corruptStatus !== undefined
    || fixture.corruptOffset || (fixture.injectedForce !== undefined && !fixture.injectedFinite);
  if ((root[0] !== 0) !== Boolean(reject)) throw Error(`${fixture.name}: root status`);
  const expected = reject || fixture.dt === 0 ? fixture.velocities
    : boundaryKickReference(fixture.velocities, fixture.expected, fixture.countF, fixture.mass, fixture.dt);
  if (fixture.injectedFinite && fixture.dt !== 0) {
    expected[0] = fixture.velocities[0] + fixture.injectedForce / fixture.mass * fixture.dt;
    expected[1] = fixture.velocities[1]; expected[2] = fixture.velocities[2];
  }
  let maxError = 0;
  for (let i = 0; i < actual.length; i++) {
    const retained = reject || fixture.dt === 0 || i >= fixture.countF * 4 || i % 4 === 3;
    if (retained) {
      if (!Object.is(actual[i], fixture.velocities[i])) throw Error(`${fixture.name}: changed retained lane ${i}`);
    } else {
      const error = Math.abs(actual[i] - expected[i]);
      maxError = Math.max(maxError, error);
      if (!Number.isFinite(actual[i]) || error > 3e-7 + Math.abs(expected[i] - fixture.velocities[i]) * .002)
        throw Error(`${fixture.name}: velocity mismatch ${i}`);
    }
  }
  return { maxError };
}
