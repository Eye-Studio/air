import test from 'node:test';
import assert from 'node:assert/strict';
import { boundaryKickReference, createBoundaryKickFixtures } from './boundary-kick-fixtures.mjs';

test('boundary kick converts newtons with authored mass and only kicks fluid lanes', () => {
  const velocities = Float32Array.of(1, 2, 3, -4, 5, 6, 7, -8);
  const forces = Float32Array.of(2, 4, 6, 0, -2, -4, -6, 0);
  assert.deepEqual([...boundaryKickReference(velocities, forces, 1, 2, .5)],
    [1.5, 3, 4.5, -4, 5, 6, 7, -8]);
});

test('GPU kick witnesses retain geometry padding independently of mass', () => {
  const fixtures = createBoundaryKickFixtures();
  assert.equal(fixtures.length, 15);
  assert.equal(fixtures[0].positions[3], 0);
  assert.equal(fixtures[0].positions[7], -7);
  assert.equal(fixtures[1].mass, fixtures[0].mass * 2);
});
