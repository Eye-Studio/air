import test from 'node:test';
import assert from 'node:assert/strict';
import { coupledPourIntent } from './glass-coupled-pour-browser.mjs';

test('coupled pour authors grab velocities, never position teleports or omitted hold axes', () => {
  const lift = coupledPourIntent(0);
  assert.equal(lift.active, true);
  assert.deepEqual(lift.linearVelocity, { x: 0, y: .12, z: 0 });
  assert.deepEqual(lift.angularVelocity, { x: 0, y: 0, z: 0 });
  const turn = coupledPourIntent(.75);
  assert.equal(turn.angularVelocity.z, -Math.PI / 4);
  assert.deepEqual(turn.linearVelocity, { x: 0, y: 0, z: 0 });
  const hold = coupledPourIntent(2.75);
  assert.equal(hold.active, true);
  assert.deepEqual(hold.linearVelocity, { x: 0, y: 0, z: 0 });
  assert.deepEqual(hold.angularVelocity, { x: 0, y: 0, z: 0 });
  assert.equal(hold.pose, undefined);
});

test('invalid witness time cannot silently author a hold or reverse trajectory', () => {
  for (const time of [-1, NaN, Infinity, undefined])
    assert.throws(() => coupledPourIntent(time), /time must be finite/);
});
