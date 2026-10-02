import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel, queryVesselBoundary } from '../engine/water/vessel.mjs';
import { createLiquidSession } from '../engine/water/liquid-session.mjs';

function session(extra = {}) {
  return createLiquidSession({ vessel: createGlassVessel(), gravity: { x: 0, y: 0, z: 0 },
    densityIterations: 0, ...extra });
}
test('liquid session owns local state without external mutable aliases', () => {
  const vessel = createGlassVessel();
  const s = session({ vessel });
  const initial = s.snapshot();
  vessel.pose.position.x = 90;
  initial.positions.fill(90); initial.vessel.pose.position.x = 80;
  assert.equal(s.snapshot().vessel.pose.position.x, 0);
  assert.ok(s.snapshot().positions.every(x => Math.abs(x) < .12));
  assert.equal(s.snapshot().coordinateSpace, 'solver-local');
  assert.ok(s.advance(1 / 60).ok);
  assert.equal(s.snapshot().time, 1 / 60);
  assert.deepEqual(s.reset(), session().snapshot());
});
test('one session frame commits vessel/liquid together and preserves every mass cell', () => {
  const s = session();
  const before = s.snapshot();
  const r = s.advance(1 / 60, { linearVelocity: { x: 0, y: .01, z: 0 } });
  assert.equal(r.ok, true); assert.equal(r.steps, 2);
  const after = s.snapshot();
  assert.ok(Math.abs(after.vessel.pose.position.y - .01 / 60) < 1e-15);
  assert.equal(after.particleCount, before.particleCount);
  assert.equal(after.totalMass, before.totalMass);
  assert.equal(after.representedVolumeM3, before.representedVolumeM3);
});
test('budget and invalid input never publish moved vessel or partial liquid', () => {
  const s = session({ maxCollisionWork: 1 });
  const before = s.snapshot();
  assert.equal(s.advance(1 / 60, { linearVelocity: { x: 0, y: .01, z: 0 } }).ok, false);
  assert.deepEqual(s.snapshot(), before);
  assert.equal(s.advance(1).reason, 'session-step-budget');
  assert.throws(() => s.advance(NaN));
  assert.throws(() => s.advance(.01, { angularVelocity: { x: Infinity, y: 0, z: 0 } }));
  assert.deepEqual(s.snapshot(), before);
});
test('paused session preserves exact state and huge-origin motion remains local', () => {
  const origin = { x: 1e12, y: -1e12, z: 1e12 };
  const a = session(), b = session({ origin, vessel: createGlassVessel({ position: origin }) });
  const before = b.snapshot();
  assert.equal(b.advance(0).paused, true);
  assert.deepEqual(b.snapshot(), before);
  const intent = { linearVelocity: { x: 0, y: .001, z: 0 } };
  assert.equal(a.advance(1 / 120, intent).ok, true);
  assert.equal(b.advance(1 / 120, intent).ok, true);
  const sa = a.snapshot(), sb = b.snapshot();
  assert.deepEqual(sb.positions, sa.positions);
  assert.deepEqual(sb.velocities, sa.velocities);
  assert.deepEqual(sb.vessel, sa.vessel);
  assert.deepEqual(sb.origin, origin);
  assert.ok(sb.vessel.pose.position.y > 0 && sb.vessel.pose.position.y < 1e-4);
});
test('failure after an accepted child still rolls back the complete frame', () => {
  const intent = { linearVelocity: { x: 0, y: .001, z: 0 } };
  const cost = session().advance(1 / 120, intent).neighborVisits;
  const s = session({ maxNeighborVisits: cost + 1 });
  const initial = s.snapshot();
  const result = s.advance(1 / 60, intent);
  assert.equal(result.ok, false);
  assert.equal(result.steps, 1);
  assert.ok(result.neighborVisits <= cost + 1);
  assert.deepEqual(s.snapshot(), initial);
});
test('session connects real PBF to quarter-radian moving glass without leaks', () => {
  const s = createLiquidSession({ vessel: createGlassVessel(), smoothingRadius: .024 });
  const count = s.snapshot().particleCount;
  for (let frame = 0; frame < 30; frame++) {
    const result = s.advance(1 / 120, { angularVelocity: { x: 0, y: 0, z: 1 } });
    assert.equal(result.ok, true, `${frame}: ${result.reason}`);
    const state = s.snapshot();
    assert.equal(state.particleCount, count);
    for (let i = 0; i < state.positions.length; i += 3) {
      const p = { x: state.positions[i], y: state.positions[i + 1], z: state.positions[i + 2] };
      assert.ok(queryVesselBoundary(state.vessel, p).distance >= .012 * .45 - 1e-7);
    }
  }
  assert.ok(Math.abs(s.snapshot().vessel.pose.orientation.z - Math.sin(.125)) < 1e-12);
});
