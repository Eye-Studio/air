import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel, advanceVesselPose } from '../engine/water/vessel.mjs';
import { packLiquidMotionParameters } from '../engine/water/motion-packet.mjs';

const args = vessel => ({ vessel, dt: .01, radius: .001, tolerance: 1e-6, authoredAngularPath: 0 });
test('motion packet rebases planetary poses before f32 and owns its payload', () => {
  const origin = { x: 6_571_000, y: 8e10, z: -2e9 };
  const vessel = createGlassVessel({ position: { ...origin, x: origin.x + .02 } });
  const packet = packLiquidMotionParameters({ ...args(vessel), origin });
  assert.equal(packet.length, 28);
  assert.ok(Math.abs(packet[12] - .02) < 1e-8);
  assert.equal(packet[13], 0);
  vessel.pose.position.x += 1;
  assert.equal(packet[20], packet[12]);
});
test('motion packet rejects unrebased geometry and f32 collapsed glass', () => {
  assert.throws(() => packLiquidMotionParameters(args(createGlassVessel({ position: { x: 6e6, y: 0, z: 0 } }))), /rebased/);
  const thin = createGlassVessel({ wallThickness: 1e-10 });
  assert.throws(() => packLiquidMotionParameters(args(thin)), /collapse/);
  assert.throws(() => packLiquidMotionParameters({ ...args(createGlassVessel()), tolerance: 1e-100 }), /underflows/);
});
test('real angular path must be explicit, bounded and consistent with endpoint', () => {
  const vessel = createGlassVessel();
  advanceVesselPose(vessel, { angularVelocity: { x: 1, y: 0, z: 0 } }, .01);
  assert.throws(() => packLiquidMotionParameters(args(vessel)), /does not bound/);
  const packet = packLiquidMotionParameters({ ...args(vessel), authoredAngularPath: .01 });
  assert.ok(packet[10] > 0);
  assert.throws(() => packLiquidMotionParameters({ ...args(vessel), authoredAngularPath: Math.PI * 2 }), /range/);
  assert.throws(() => packLiquidMotionParameters({ ...args(vessel), authoredAngularPath: undefined }), /range/);
});
test('paused liquid step forbids authored vessel motion', () => {
  const vessel = createGlassVessel();
  assert.equal(packLiquidMotionParameters({ ...args(vessel), dt: 0 })[3], 0);
  vessel.pose.position.x += .01;
  assert.throws(() => packLiquidMotionParameters({ ...args(vessel), dt: 0 }), /paused/);
});

test('paused step rejects shared history and even tiny distinct rotations', () => {
  const shared = createGlassVessel();
  shared.previousPose.orientation = shared.pose.orientation;
  Object.assign(shared.pose.orientation, { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 });
  assert.throws(() => packLiquidMotionParameters({ ...args(shared), dt: 0 }), /snapshots/);
  const tiny = createGlassVessel();
  tiny.pose.orientation.x = 2.5e-13;
  assert.throws(() => packLiquidMotionParameters({ ...args(tiny), dt: 0 }), /paused/);
  const antipodal = createGlassVessel();
  antipodal.pose.orientation.w = -1;
  assert.equal(packLiquidMotionParameters({ ...args(antipodal), dt: 0 })[3], 0);
});

test('packed angular path conservatively bounds input and rejects underflow', () => {
  const vessel = createGlassVessel();
  for (const authoredAngularPath of [.01, Math.PI / 2]) {
    const packet = packLiquidMotionParameters({ ...args(vessel), authoredAngularPath });
    assert.ok(packet[10] >= authoredAngularPath);
    assert.ok(packet[10] <= Math.fround(Math.PI / 2));
  }
  assert.throws(() => packLiquidMotionParameters({ ...args(vessel), authoredAngularPath: 1e-100 }), /underflows/);
});
