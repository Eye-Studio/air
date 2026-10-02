import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel, advanceVesselPose, vesselSignedDistance } from '../engine/water/vessel.mjs';
import { resolveVesselContact } from '../engine/water/contact-response.mjs';

const params = { start: { x: 0, y: .005, z: 0 }, velocity: { x: .1, y: .1, z: 0 },
  dt: .01, radius: .001 };
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

test('resting particle can separate and slide instead of sticking', () => {
  const vessel = createGlassVessel();
  const away = resolveVesselContact(vessel, params);
  assert.equal(away.ok, true, away.reason);
  near(away.position.x, .001); near(away.position.y, .006);
  near(away.velocity.x, .1); near(away.velocity.y, .1);
  const slide = resolveVesselContact(vessel, { ...params, velocity: { x: .1, y: -.1, z: 0 } });
  assert.equal(slide.ok, true, slide.reason);
  near(slide.position.x, .001); near(slide.position.y, .005);
  near(slide.velocity.x, .1); near(slide.velocity.y, 0);
});

test('raised bottom carries resting particle throughout remaining time', () => {
  const vessel = createGlassVessel();
  advanceVesselPose(vessel, { linearVelocity: { x: 0, y: .01, z: 0 } }, params.dt);
  const out = resolveVesselContact(vessel, { ...params, velocity: { x: 0, y: 0, z: 0 } });
  assert.equal(out.ok, true, out.reason);
  near(out.position.y, .0051); near(out.velocity.y, .01);
  assert.ok(vesselSignedDistance(vessel, out.position) >= params.radius - 1e-7);
});

test('fast translating wall cannot pass a particle onto the wrong side', () => {
  const vessel = createGlassVessel();
  advanceVesselPose(vessel, { linearVelocity: { x: 6, y: 0, z: 0 } }, 1 / 60);
  const out = resolveVesselContact(vessel, { ...params, dt: 1 / 60,
    start: { x: 0, y: .06, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
  assert.equal(out.ok, true, out.reason);
  near(out.position.x, .061); near(out.velocity.x, 6);
  assert.ok(out.position.x > vessel.pose.position.x - vessel.innerRadius);
});

test('open mouth preserves upward spill and thin outer wall stops inward flight', () => {
  const vessel = createGlassVessel();
  const spill = resolveVesselContact(vessel, { ...params, start: { x: 0, y: .11, z: 0 },
    velocity: { x: 0, y: 10, z: 0 } });
  assert.equal(spill.ok, true); near(spill.position.y, .21);
  const outside = resolveVesselContact(vessel, { ...params, start: { x: .1, y: .06, z: 0 },
    velocity: { x: -20, y: 0, z: 0 } });
  assert.equal(outside.ok, true, outside.reason);
  near(outside.position.x, .044); near(outside.velocity.x, 0);
});

test('floor sliding continues to the inner wall within default work budget', () => {
  const out = resolveVesselContact(createGlassVessel(), { ...params,
    start: { x: .038, y: .005, z: 0 }, velocity: { x: .2, y: 0, z: 0 } });
  assert.equal(out.ok, true, out.reason);
  near(out.position.x, .039); near(out.velocity.x, 0); near(out.velocity.y, 0);
  assert.ok(out.work < 256);
});

test('axial spin has the same collision geometry as a stationary round vessel', () => {
  const vessel = createGlassVessel();
  advanceVesselPose(vessel, { angularVelocity: { x: 0, y: 10, z: 0 } }, .1);
  const out = resolveVesselContact(vessel, { ...params, dt: .1,
    start: { x: .038, y: .06, z: 0 }, velocity: { x: .1, y: 0, z: 0 } });
  assert.equal(out.ok, true, out.reason);
  assert.ok(out.work <= 3);
  near(out.velocity.x, 0); near(out.velocity.z, 0);
});

test('rebased contact covariance, explicit rotation limit and bounded failure', () => {
  const origin = { x: 1e12, y: -1e12, z: 1e12 };
  const local = resolveVesselContact(createGlassVessel(), params);
  const far = resolveVesselContact(createGlassVessel({ position: origin }), { ...params, origin });
  assert.deepEqual(far, local);
  const rotating = createGlassVessel();
  advanceVesselPose(rotating, { angularVelocity: { x: 0, y: 0, z: 1 } }, params.dt);
  const tilted = resolveVesselContact(rotating, params);
  assert.equal(tilted.ok, true, tilted.reason);
  assert.ok(vesselSignedDistance(rotating, tilted.position) >= params.radius - 1e-7);
  const budget = resolveVesselContact(createGlassVessel(), { ...params, maxWork: 1 });
  assert.equal(budget.ok, false); assert.equal(budget.work, 1);
  assert.equal(budget.position, undefined);
});
