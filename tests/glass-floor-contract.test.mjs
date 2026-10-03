import test from 'node:test';
import assert from 'node:assert/strict';
import { validateGlassFloorContacts } from '../native/tools/glass-floor-contract.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';

test('floor oracle rejects penetration, inward velocity and population changes', () => {
  const scene = createGlassLiquidScene(), p = Array.from(scene.initialMotion);
  const y = p[11] + p[8];
  const actual = [1, y, 2, 1, 3, 0, 4, 0];
  assert.equal(validateGlassFloorContacts(p, actual, 1).activeContacts, 1);
  for (const bad of [[1, y - .001, 2, 1, 3, 0, 4, 0], [1, y, 2, 1, 3, -.1, 4, 0]]) {
    assert.throws(() => validateGlassFloorContacts(p, bad, 1), /floor/);
  }
  assert.throws(() => validateGlassFloorContacts(p, actual, 2), /population/);
  assert.throws(() => validateGlassFloorContacts(p, actual.map((v, i) => i === 5 ? NaN : v), 1), /velocity/);
});

test('floor oracle handles inactive contacts, disabled metadata and empty population explicitly', () => {
  const p = Array.from(createGlassLiquidScene().initialMotion);
  assert.deepEqual(validateGlassFloorContacts(p, [0, 1, 0, 1, 0, -2, 0, 0], 1),
    { minClearance: 1 - p[11] - p[8], activeContacts: 0 });
  assert.deepEqual(validateGlassFloorContacts(p, [], 0), { minClearance: null, activeContacts: 0 });
  p[11] = p[15] = p[23] = 0;
  assert.equal(validateGlassFloorContacts(p, [], 0), null);
  p[23] = 1;
  assert.throws(() => validateGlassFloorContacts(p, [], 0), /metadata/);
});
