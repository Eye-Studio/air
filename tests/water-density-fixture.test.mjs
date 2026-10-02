import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDensityFixtures, densityOracle } from '../native/tools/liquid-density-fixture.mjs';
import { projectDensity } from '../engine/water/pbf-reference.mjs';

test('independent GPU fixture oracle agrees with CPU spatial PBF single iteration', () => {
  for (const fixture of makeDensityFixtures().filter(f => !f.expectFailure)) {
    const xyz = fixture.positions.filter((_, i) => i % 4 !== 3);
    const result = projectDensity({ positions: xyz, particleMass: fixture.mass,
      restDensity: fixture.restDensity, smoothingRadius: fixture.h, epsilon: fixture.epsilon,
      iterations: 1, densityTolerance: 1e-12 });
    assert.equal(result.budgetExhausted, false);
    const corrected = fixture.expected.slice(fixture.positions.length);
    for (let i = 0; i < result.positions.length; i++) {
      const expected = corrected[Math.floor(i / 3) * 4 + i % 3];
      assert.ok(Math.abs(result.positions[i] - expected) < 1e-12, fixture.name);
    }
  }
});
test('oracle includes self term, true compression and complete invalid fixtures', () => {
  const fixtures = makeDensityFixtures();
  assert.ok(fixtures.length >= 9);
  assert.ok(fixtures.some(f => f.expectFailure));
  const compressed = fixtures.find(f => f.name === 'negative-cells-lattice');
  assert.ok(compressed.expected.some((x, i) => i < compressed.positions.length && i % 4 === 1 && x > 0));
  const self = densityOracle([0, 0, 0, 1], { h: .024, mass: .000001, restDensity: 1000, epsilon: 0 });
  assert.ok(self[0] > 0); assert.equal(self[2], 0);
  for (const f of fixtures) {
    assert.equal(f.expected.length, f.positions.length * 2);
    assert.ok(f.expected.every(Number.isFinite));
  }
});
