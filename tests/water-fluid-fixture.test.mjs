import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFluidFixtures } from '../native/tools/liquid-fluid-fixture.mjs';
import { densityOracle } from '../native/tools/liquid-density-fixture.mjs';
import { validateMotionResults } from '../native/tools/validate-liquid-motion-results.mjs';

test('combined fluid cases include real compression and cannot silently omit cases', () => {
  const fixtures = makeFluidFixtures();
  assert.equal(fixtures.length, 20);
  for (const name of ['compressed-2-near-floor', 'compressed-8-near-floor', 'moving-glass-8']) {
    const f = fixtures.find(f => f.name === name);
    const diagnostics = densityOracle(f.positions, f.density);
    assert.ok(f.positions.some((_, i) => i % 4 === 0 && diagnostics[i] > f.density.restDensity), `${name} must actually be compressed`);
  }
  const f = fixtures.find(f => f.name === 'compressed-2-near-floor');
  assert.ok(Math.abs(f.expected[0] - f.positions[0]) > 1e-4, 'density must move the pair horizontally');
});

test('fluid CPU oracle satisfies final glass constraints and rollback contracts', () => {
  const fixtures = makeFluidFixtures();
  const results = fixtures.map(f => {
    const vesselActual = [...f.vesselState];
    if (!f.expectFailure && f.parameters[3] > 0) {
      vesselActual.splice(0, 8, ...f.parameters.slice(20, 23), f.vesselState[3], ...f.parameters.slice(24, 28));
      const time = f.vesselState[8] + f.vesselState[9] + f.parameters[3];
      vesselActual[8] = Math.fround(time); vesselActual[9] = Math.fround(time - vesselActual[8]);
    }
    return { name: f.name, actual: [...f.expected], vesselActual, status: [f.expectFailure ? 1 : 0, 0, 0, 0] };
  });
  assert.equal(validateMotionResults(fixtures, results).cases, fixtures.length);
  const staleTime = structuredClone(results);
  staleTime[0].vesselActual.splice(8, 2, ...fixtures[0].vesselState.slice(8, 10));
  assert.throws(() => validateMotionResults(fixtures, staleTime), /clock did not advance/);
  for (const f of fixtures) {
    assert.equal(f.parameters.length, 28);
    assert.equal(f.expected.length, f.positions.length * 2);
    assert.ok(f.expected.every(Number.isFinite));
    assert.ok(f.density.iterations >= 1 && f.density.iterations <= 4);
    if (f.expectFailure || f.parameters[3] === 0) assert.deepEqual(f.expected, [...f.positions, ...f.velocities]);
  }
});
