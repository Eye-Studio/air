import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMotionFixtures } from '../native/tools/liquid-motion-fixture.mjs';
import { validateMotionResults } from '../native/tools/validate-liquid-motion-results.mjs';

test('motion acceptance rejects penetration, inward velocity and partial rollback', () => {
  const fixtures = makeMotionFixtures();
  const results = fixtures.map(f => ({ name: f.name, actual: [...f.expected],
    status: [f.expectFailure ? 1 : 0, 0, 0, 0] }));
  assert.equal(validateMotionResults(fixtures, results).cases, fixtures.length);
  const floor = fixtures.findIndex(f => f.name === 'floor-rest-under-gravity');
  const penetrating = structuredClone(results);
  penetrating[floor].actual[1] = 0;
  assert.throws(() => validateMotionResults(fixtures, penetrating), /penetrates/);
  const inward = structuredClone(results);
  inward[floor].actual[5] = -.01;
  assert.throws(() => validateMotionResults(fixtures, inward), /moves into/);
  const rollback = structuredClone(results);
  const failed = fixtures.findIndex(f => f.expectFailure);
  rollback[failed].actual[0] += .001;
  assert.throws(() => validateMotionResults(fixtures, rollback), /partial rollback/);
  const paused = structuredClone(results);
  paused[fixtures.findIndex(f => f.name === 'paused')].actual[0] += .001;
  assert.throws(() => validateMotionResults(fixtures, paused), /partial rollback/);
  const padding = structuredClone(results);
  padding[floor].actual[3] = 0;
  assert.throws(() => validateMotionResults(fixtures, padding), /opaque w/);
});

test('motion fixture has complete bounded ABI and explicit failure witnesses', () => {
  for (const f of makeMotionFixtures()) {
    assert.equal(f.parameters.length, 28); assert.equal(f.limits.length, 4);
    assert.equal(f.positions.length, f.velocities.length);
    assert.equal(f.expected.length, f.positions.length * 2);
    assert.equal(f.limits[0], f.positions.length / 4);
    assert.ok([...f.parameters, ...f.expected].every(Number.isFinite));
    if (f.expectFailure) assert.deepEqual(f.expected, [...f.positions, ...f.velocities]);
  }
});
test('free gravity and open mouth agree with independent kinematics', () => {
  const fixtures = makeMotionFixtures();
  const free = fixtures.find(f => f.name === 'free-gravity');
  const dt = free.parameters[3], gravity = free.parameters[1];
  assert.ok(Math.abs(free.expected[1] - (free.positions[1] + gravity * dt * dt)) < 1e-12);
  assert.ok(Math.abs(free.expected[5] - gravity * dt) < 1e-12);
  const spill = fixtures.find(f => f.name === 'open-mouth-spill');
  assert.ok(Math.abs(spill.expected[1] - (spill.positions[1] + 10 * spill.parameters[3])) < 1e-12);
  assert.equal(spill.expected[5], 10);
});
