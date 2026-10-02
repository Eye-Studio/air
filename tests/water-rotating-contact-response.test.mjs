import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGlassVessel, advanceVesselPose, vesselSignedDistance, queryVesselBoundary,
} from '../engine/water/vessel.mjs';
import { createVesselMotion } from '../engine/water/vessel-motion.mjs';
import { resolveRotatingVesselContact } from '../engine/water/rotating-contact-response.mjs';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);
const hypot = (v) => Math.hypot(v.x, v.y, v.z);
const params = { start: { x: 0, y: .005, z: 0 }, velocity: { x: 0, y: 0, z: 0 },
  dt: .01, radius: .001 };

/** Independent rigid-body boundary velocity: ω×(p-c)+linear, not motion helper. */
function oracleBoundaryVelocity(center, linear, angular, point) {
  const r = { x: point.x - center.x, y: point.y - center.y, z: point.z - center.z };
  return {
    x: linear.x + angular.y * r.z - angular.z * r.y,
    y: linear.y + angular.z * r.x - angular.x * r.z,
    z: linear.z + angular.x * r.y - angular.y * r.x,
  };
}

/** Closed-form rotation of a body point about a fixed axis through origin. */
function rotateAboutAxis(point, axis, angle) {
  const u = hypot(axis) || 1;
  const ax = axis.x / u, ay = axis.y / u, az = axis.z / u;
  const c = Math.cos(angle), s = Math.sin(angle);
  const dot = ax * point.x + ay * point.y + az * point.z;
  return {
    x: point.x * c + (ay * point.z - az * point.y) * s + ax * dot * (1 - c),
    y: point.y * c + (az * point.x - ax * point.z) * s + ay * dot * (1 - c),
    z: point.z * c + (ax * point.y - ay * point.x) * s + az * dot * (1 - c),
  };
}

test('rotating bottom carries a resting particle through remaining time', () => {
  const vessel = createGlassVessel();
  const dt = .02;
  // Off-axis rest so ω×r is measurable; pitch rotates the floor under the particle.
  const start = { x: .02, y: .005, z: 0 };
  advanceVesselPose(vessel, { angularVelocity: { x: 0, y: 0, z: 2 } }, dt);
  const out = resolveRotatingVesselContact(vessel, { ...params, start, dt });
  assert.equal(out.ok, true, out.reason);
  assert.ok(out.contacts.length >= 1, 'expected floor contact');
  const endShape = { ...vessel, pose: vessel.pose, previousPose: vessel.pose };
  assert.ok(vesselSignedDistance(endShape, out.position) >= params.radius - 1e-6,
    `penetrated floor: ${vesselSignedDistance(endShape, out.position)}`);
  // Particle must leave rest and follow the moving boundary, not freeze at TOI.
  assert.ok(hypot(out.velocity) > 1e-3, `velocity ${JSON.stringify(out.velocity)}`);
  assert.ok(hypot({
    x: out.position.x - start.x,
    y: out.position.y - start.y,
    z: out.position.z - start.z,
  }) > 1e-5);
});

test('tilted wall keeps the particle on the fluid side of the actual pose', () => {
  const vessel = createGlassVessel();
  const dt = .05;
  advanceVesselPose(vessel, { angularVelocity: { x: 0, y: 0, z: Math.PI / 3 } }, dt);
  const start = { x: 0, y: .06, z: 0 };
  const out = resolveRotatingVesselContact(vessel, {
    ...params, start, velocity: { x: 0, y: 0, z: 0 }, dt,
  });
  assert.equal(out.ok, true, out.reason);
  const endLocal = queryVesselBoundary(
    { ...vessel, pose: vessel.pose, previousPose: vessel.pose }, out.position);
  // Containment: ends inside cavity or outside mouth, never deep in glass.
  assert.ok(vesselSignedDistance(
    { ...vessel, pose: vessel.pose, previousPose: vessel.pose }, out.position)
    >= params.radius - 2e-6);
  assert.ok(Number.isFinite(endLocal.distance));
});

test('mixed translation and rotation carries without wrong-side exit', () => {
  const vessel = createGlassVessel();
  const dt = 1 / 60;
  advanceVesselPose(vessel, {
    linearVelocity: { x: 3, y: 0.2, z: 0 },
    angularVelocity: { x: 0, y: 0, z: 4 },
  }, dt);
  const out = resolveRotatingVesselContact(vessel, {
    ...params, dt, start: { x: 0, y: .05, z: 0 }, velocity: { x: 0, y: 0, z: 0 },
  });
  assert.equal(out.ok, true, out.reason);
  const endShape = { ...vessel, pose: vessel.pose, previousPose: vessel.pose };
  assert.ok(vesselSignedDistance(endShape, out.position) >= params.radius - 2e-6);
  const local = queryVesselBoundary(endShape, out.position);
  // Still on the fluid side of the actual posed wall, not left behind in world space.
  assert.ok(Math.hypot(
    out.position.x - vessel.pose.position.x,
    out.position.y - vessel.pose.position.y,
    out.position.z - vessel.pose.position.z,
  ) < vessel.height);
  assert.ok(out.velocity.x > 1, `expected vessel carry, got ${out.velocity.x}`);
  assert.ok(Number.isFinite(local.distance));
});

test('open mouth preserves upward spill and separating flight', () => {
  const vessel = createGlassVessel();
  advanceVesselPose(vessel, { angularVelocity: { x: 0, y: 0, z: .5 } }, params.dt);
  const spill = resolveRotatingVesselContact(vessel, {
    ...params, start: { x: 0, y: .11, z: 0 }, velocity: { x: 0, y: 10, z: 0 },
  });
  assert.equal(spill.ok, true, spill.reason);
  near(spill.position.y, .11 + 10 * params.dt, 2e-3);
  assert.ok(spill.velocity.y > 9);
  const away = resolveRotatingVesselContact(vessel, {
    ...params, start: { x: 0, y: .02, z: 0 }, velocity: { x: 0, y: 1, z: 0 },
  });
  assert.equal(away.ok, true, away.reason);
  assert.ok(away.velocity.y > 0.5);
});

test('1e12-origin covariance matches the origin-zero response', () => {
  const origin = { x: 1e12, y: -1e12, z: 1e12 };
  const dt = .02;
  const intent = { angularVelocity: { x: 0, y: 0, z: 1.5 }, linearVelocity: { x: .1, y: 0, z: 0 } };
  const nearV = createGlassVessel();
  const farV = createGlassVessel({ position: origin });
  advanceVesselPose(nearV, intent, dt);
  advanceVesselPose(farV, intent, dt);
  const local = resolveRotatingVesselContact(nearV, { ...params, dt });
  const far = resolveRotatingVesselContact(farV, { ...params, dt, origin });
  assert.equal(local.ok, true, local.reason);
  assert.equal(far.ok, true, far.reason);
  near(far.position.x, local.position.x, 1e-9);
  near(far.position.y, local.position.y, 1e-9);
  near(far.position.z, local.position.z, 1e-9);
  near(far.velocity.x, local.velocity.x, 1e-9);
  near(far.velocity.y, local.velocity.y, 1e-9);
  near(far.velocity.z, local.velocity.z, 1e-9);
});

test('modest tilt sequence: normals and contact velocity follow actual poses', () => {
  const vessel = createGlassVessel();
  let start = { ...params.start };
  let velocity = { x: 0, y: 0, z: 0 };
  const dt = .01;
  const omega = { x: 0, y: 0, z: 1.2 };
  for (let step = 0; step < 8; step++) {
    const body = createGlassVessel({
      position: vessel.pose.position,
      orientation: vessel.pose.orientation,
    });
    advanceVesselPose(body, { angularVelocity: omega }, dt);
    const out = resolveRotatingVesselContact(body, { ...params, start, velocity, dt });
    assert.equal(out.ok, true, `step ${step}: ${out.reason}`);
    if (out.contacts.length) {
      const contact = out.contacts[out.contacts.length - 1];
      const motion = createVesselMotion(body, dt);
      const pose = motion.poseAt(contact.fraction);
      const shape = { ...body, pose, previousPose: pose,
        linearVelocity: motion.linearVelocity, angularVelocity: motion.angularVelocity };
      const boundary = queryVesselBoundary(shape, contact.surfacePoint);
      near(contact.normal.x, boundary.normal.x, 2e-5);
      near(contact.normal.y, boundary.normal.y, 2e-5);
      near(contact.normal.z, boundary.normal.z, 2e-5);
      const independent = oracleBoundaryVelocity(
        pose.position, motion.linearVelocity, motion.angularVelocity, contact.surfacePoint);
      near(contact.boundaryVelocity.x, independent.x, 1e-9);
      near(contact.boundaryVelocity.y, independent.y, 1e-9);
      near(contact.boundaryVelocity.z, independent.z, 1e-9);
      // Closed-axis check: finite difference of rotated surface offset.
      const axis = motion.angularVelocity;
      const speed = hypot(axis);
      if (speed > 0) {
        const r0 = {
          x: contact.surfacePoint.x - pose.position.x,
          y: contact.surfacePoint.y - pose.position.y,
          z: contact.surfacePoint.z - pose.position.z,
        };
        const h = 1e-7;
        const forward = rotateAboutAxis(r0, axis, h);
        const fd = {
          x: (forward.x - r0.x) / h * speed,
          y: (forward.y - r0.y) / h * speed,
          z: (forward.z - r0.z) / h * speed,
        };
        const closed = oracleBoundaryVelocity(
          { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, axis, r0);
        near(closed.x, fd.x, 2e-5);
        near(closed.y, fd.y, 2e-5);
        near(closed.z, fd.z, 2e-5);
      }
    }
    start = out.position;
    velocity = out.velocity;
    vessel.pose = body.pose;
    vessel.previousPose = body.previousPose;
  }
});

test('bounded rollback: budget/overlap failures publish no candidate state', () => {
  const vessel = createGlassVessel();
  advanceVesselPose(vessel, { angularVelocity: { x: 0, y: 0, z: 2 } }, params.dt);
  const budget = resolveRotatingVesselContact(vessel, { ...params, maxWork: 1 });
  assert.equal(budget.ok, false);
  assert.equal(budget.position, undefined);
  assert.equal(budget.velocity, undefined);
  assert.ok(budget.work <= 1);
  assert.ok(['contact-work-budget', 'unresolved'].includes(budget.reason), budget.reason);

  const spun = createGlassVessel();
  advanceVesselPose(spun, { angularVelocity: { x: 0, y: 0, z: Math.PI * 2 } }, 1);
  assert.throws(() => resolveRotatingVesselContact(spun, { ...params, dt: 1 }), /substeps/);

  const overlapping = createGlassVessel();
  const deep = resolveRotatingVesselContact(overlapping, {
    ...params, start: { x: 0, y: .002, z: 0 },
  });
  assert.equal(deep.ok, false);
  assert.equal(deep.reason, 'overlap');
  assert.equal(deep.position, undefined);
});

test('independent moving-boundary oracle matches recorded contact velocities', () => {
  const vessel = createGlassVessel();
  const dt = .03;
  advanceVesselPose(vessel, {
    linearVelocity: { x: .4, y: -.1, z: .2 },
    angularVelocity: { x: .3, y: -.5, z: .8 },
  }, dt);
  const out = resolveRotatingVesselContact(vessel, {
    ...params, dt, start: { x: .01, y: .005, z: -.005 },
  });
  assert.equal(out.ok, true, out.reason);
  assert.ok(out.contacts.length >= 1);
  const motion = createVesselMotion(vessel, dt);
  for (const contact of out.contacts) {
    const pose = motion.poseAt(contact.fraction);
    const independent = oracleBoundaryVelocity(
      pose.position, motion.linearVelocity, motion.angularVelocity, contact.surfacePoint);
    near(contact.boundaryVelocity.x, independent.x, 1e-10);
    near(contact.boundaryVelocity.y, independent.y, 1e-10);
    near(contact.boundaryVelocity.z, independent.z, 1e-10);
    // Production helper agreement is checked separately from the rigid oracle.
    const helper = motion.boundaryVelocity(contact.surfacePoint, contact.fraction);
    near(helper.x, independent.x, 1e-12);
  }
});
