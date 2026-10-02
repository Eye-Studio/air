import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel, advanceVesselPose, fromVesselLocal } from '../engine/water/vessel.mjs';
import { createVesselMotion } from '../engine/water/vessel-motion.mjs';
const near = (a, b, e = 1e-12) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

test('pose interpolation and contact velocity use the same rigid motion', () => {
  const vessel = createGlassVessel();
  advanceVesselPose(vessel, { angularVelocity: { x: 0, y: 0, z: Math.PI / 2 },
    linearVelocity: { x: 2, y: 0, z: 0 } }, 1);
  const motion = createVesselMotion(vessel, 1);
  const pose = motion.poseAt(.5);
  near(pose.position.x, 1); near(pose.orientation.z, Math.sin(Math.PI / 8));
  near(motion.angularVelocity.z, Math.PI / 2);
  const speed = motion.boundaryVelocity({ x: 1.04, y: .05, z: 0 }, .5);
  near(speed.x, 2 - .05 * Math.PI / 2); near(speed.y, .04 * Math.PI / 2);
});

test('motion remains covariant at huge origins and retains sub-dot rotations', () => {
  const origin = { x: 1e12, y: -1e12, z: 1e12 };
  const nearV = createGlassVessel(), farV = createGlassVessel({ position: origin });
  const intent = { angularVelocity: { x: 1e-8, y: 0, z: 0 } };
  advanceVesselPose(nearV, intent, 1); advanceVesselPose(farV, intent, 1);
  const a = createVesselMotion(nearV, 1), b = createVesselMotion(farV, 1, origin);
  near(a.angle, 1e-8, 1e-20); near(a.angularVelocity.x, 1e-8, 1e-20);
  assert.deepEqual(a.poseAt(.3), b.poseAt(.3));
  assert.deepEqual(a.boundaryVelocity({ x: .01, y: .04, z: .02 }, .3),
    b.boundaryVelocity({ x: .01, y: .04, z: .02 }, .3));
});

test('full-spin aliases and invalid motion do not fabricate static glass', () => {
  const vessel = createGlassVessel();
  advanceVesselPose(vessel, { angularVelocity: { x: 0, y: 0, z: Math.PI * 2 } }, 1);
  assert.throws(() => createVesselMotion(vessel, 1), /substeps/);
  assert.throws(() => createVesselMotion(vessel, 0), /dt/);
});

test('arbitrary initial orientation has world-space angular velocity matching a rigid derivative', () => {
  const vessel = createGlassVessel({ orientation: { x: 0, y: Math.sin(.5), z: 0, w: Math.cos(.5) } });
  const dt = .1;
  advanceVesselPose(vessel, { angularVelocity: { x: .2, y: -.3, z: .4 },
    linearVelocity: { x: .1, y: -.2, z: .3 } }, dt);
  const motion = createVesselMotion(vessel, dt);
  const localPoint = { x: .02, y: .04, z: -.01 }, fraction = .6, h = 1e-5;
  const point = fromVesselLocal({ pose: motion.poseAt(fraction) }, localPoint);
  const before = fromVesselLocal({ pose: motion.poseAt(fraction - h) }, localPoint);
  const after = fromVesselLocal({ pose: motion.poseAt(fraction + h) }, localPoint);
  const speed = motion.boundaryVelocity(point, fraction);
  for (const key of ['x', 'y', 'z']) near(speed[key], (after[key] - before[key]) / (2 * h * dt), 1e-9);
  assert.equal(Object.isFrozen(motion), true);
  assert.equal(Object.isFrozen(motion.angularVelocity), true);
  assert.throws(() => { motion.linearVelocity.x = 999; }, TypeError);
});

test('antipodal quaternion endpoints are the same pose, not an invented turn', () => {
  const vessel = createGlassVessel({ orientation: { x: Math.sin(.3), y: 0, z: 0, w: Math.cos(.3) } });
  for (const key of ['x', 'y', 'z', 'w']) vessel.pose.orientation[key] *= -1;
  const motion = createVesselMotion(vessel, .1);
  assert.equal(motion.angle, 0);
  assert.deepEqual(motion.angularVelocity, { x: 0, y: 0, z: 0 });
  assert.deepEqual(motion.poseAt(0), motion.poseAt(1));
});
