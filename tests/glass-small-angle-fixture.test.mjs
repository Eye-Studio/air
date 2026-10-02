import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeGlassSmallAngleFixtures,
  probeSmallAngleContracts,
  oldInterpQuat,
  stableInterpQuat,
  vesselFromMotionParameters,
  PARTICLE25_PARAMETERS,
  PARTICLE25_POSITION,
  PARTICLE25_VELOCITY,
} from '../native/tools/glass-small-angle-fixture.mjs';
import { resolveVesselContact } from '../engine/water/contact-response.mjs';
import { createVesselMotion, normalizeVesselQuaternion } from '../engine/water/vessel-motion.mjs';

test('small-angle fixtures match motion-probe ABI and CPU contact oracles', () => {
  const fixtures = makeGlassSmallAngleFixtures();
  const probe = probeSmallAngleContracts(fixtures);
  assert.equal(probe.cases, 5);
  assert.equal(probe.particle25, 'particle25-pour-frame208');
  assert.equal(probe.tinyOldFails, true);
  assert.ok(Math.abs(probe.tinyStableUnit - 1) < 1e-12);
  for (const f of fixtures) {
    assert.equal(f.parameters.length, 28);
    assert.equal(f.limits.length, 4);
    assert.equal(f.limits[0], f.positions.length / 4);
    assert.equal(f.expected.length, f.positions.length * 2);
    assert.equal(f.expectFailure, false);
    assert.equal(f.oldGpuFailure, f.name === 'particle25-pour-frame208' ? 'numerical' : undefined);
    assert.ok(f.vesselFrame);
    assert.ok([...f.parameters, ...f.positions, ...f.velocities, ...f.expected].every(Number.isFinite));
  }
});

test('particle25 fixture preserves recorded pour words and independent CPU resolve', () => {
  const f = makeGlassSmallAngleFixtures().find(c => c.name === 'particle25-pour-frame208');
  assert.ok(f);
  assert.deepEqual(f.parameters, PARTICLE25_PARAMETERS.map(Math.fround));
  assert.deepEqual(f.positions, PARTICLE25_POSITION.map(Math.fround));
  assert.deepEqual(f.velocities, PARTICLE25_VELOCITY.map(Math.fround));
  const vessel = vesselFromMotionParameters(f.parameters);
  const motion = createVesselMotion(vessel, f.parameters[3]);
  assert.ok(motion.angle > 0 && motion.angle < Math.PI / 2);
  const start = { x: f.positions[0], y: f.positions[1], z: f.positions[2] };
  const predicted = {
    x: f.velocities[0] + f.parameters[0] * f.parameters[3],
    y: f.velocities[1] + f.parameters[1] * f.parameters[3],
    z: f.velocities[2] + f.parameters[2] * f.parameters[3],
  };
  const again = resolveVesselContact(vessel, {
    start, velocity: predicted, dt: f.parameters[3],
    radius: f.parameters[8], tolerance: f.parameters[9], maxWork: f.limits[1],
  });
  assert.equal(again.ok, true);
  assert.ok(Math.abs(again.position.x - f.expected[0]) < 1e-12);
  assert.ok(Math.abs(again.position.y - f.expected[1]) < 1e-12);
  assert.ok(Math.abs(again.position.z - f.expected[2]) < 1e-12);
});

test('stable sinc succeeds where old sin guard returns invalid', () => {
  const a = [0, 0, 0, 1];
  const half = 5e-13;
  const b = normalizeVesselQuaternion({ x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) });
  const angle = 4 * Math.asin(Math.min(1, Math.hypot(...b.map((v, i) => v - a[i])) * 0.5));
  assert.equal(oldInterpQuat(a, b, angle, 0.5), null);
  const q = stableInterpQuat(a, b, angle, 0.5);
  assert.ok(q);
  assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-12);
  // Endpoint identity: t=0 and t=1 stay on the unit sphere near a/b.
  const q0 = stableInterpQuat(a, b, angle, 0);
  const q1 = stableInterpQuat(a, b, angle, 1);
  assert.ok(Math.hypot(...q0.map((v, i) => v - a[i])) < 1e-9);
  assert.ok(Math.hypot(...q1.map((v, i) => v - b[i])) < 1e-9);
});

test('large-angle stable path matches classic sin weights', () => {
  const a = [0, 0, 0, 1];
  const half = Math.PI / 4;
  const b = normalizeVesselQuaternion({ x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) });
  const angle = 4 * Math.asin(Math.min(1, Math.hypot(...b.map((v, i) => v - a[i])) * 0.5));
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const old = oldInterpQuat(a, b, angle, t);
    const stable = stableInterpQuat(a, b, angle, t);
    assert.ok(old && stable);
    assert.ok(old.every((v, i) => Math.abs(v - stable[i]) < 1e-12));
    assert.ok(Math.abs(Math.hypot(...stable) - 1) < 1e-12);
  }
});

test('small-angle fixture variants stay clear of glass and resolve on CPU', () => {
  for (const name of [
    'small-angle-sin-guard',
    'small-angle-remaining-window',
    'large-angle-quarter-turn',
    'zero-angle-lerp',
  ]) {
    const f = makeGlassSmallAngleFixtures().find(c => c.name === name);
    assert.ok(f, name);
    const vessel = f.vesselFrame;
    const start = { x: f.positions[0], y: f.positions[1], z: f.positions[2] };
    const predicted = {
      x: f.velocities[0] + f.parameters[0] * f.parameters[3],
      y: f.velocities[1] + f.parameters[1] * f.parameters[3],
      z: f.velocities[2] + f.parameters[2] * f.parameters[3],
    };
    const result = resolveVesselContact(vessel, {
      start, velocity: predicted, dt: f.parameters[3],
      radius: f.parameters[8], tolerance: f.parameters[9], maxWork: f.limits[1],
    });
    assert.equal(result.ok, true, name);
    assert.equal(f.expected[0], result.position.x);
    assert.equal(f.expected[1], result.position.y);
    assert.equal(f.expected[2], result.position.z);
  }
});
