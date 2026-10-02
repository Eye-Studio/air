import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel, advanceVesselPose, fromVesselLocal } from '../engine/water/vessel.mjs';
import {
  mapVesselControls, VESSEL_CONTROL_DEFAULTS,
} from '../engine/water/vessel-controls.mjs';

const close = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);
const hypot3 = (v) => Math.hypot(v.x, v.y, v.z);
const identity = { x: 0, y: 0, z: 0, w: 1 };

test('right control physically moves the top rim toward positive X', () => {
  const vessel = createGlassVessel();
  const input = mapVesselControls({ active: true, dt: .01, keys: { ArrowRight: true } });
  advanceVesselPose(vessel, input, .01);
  const top = fromVesselLocal(vessel, { x: 0, y: vessel.height, z: 0 });
  assert.ok(top.x > 0);
});
test('stale released drag deltas are ignored and implicit dual drag is rejected', () => {
  const stopped = mapVesselControls({ active: true, dt: .01,
    primaryPointer: { dx: 10, dragging: false }, alternatePointer: { dy: 10, active: false } });
  assert.deepEqual(stopped.angularVelocity, { x: 0, y: 0, z: 0 });
  assert.deepEqual(stopped.linearVelocity, { x: 0, y: 0, z: 0 });
  assert.throws(() => mapVesselControls({ active: true, dt: .01,
    primaryPointer: { dx: 1 }, alternatePointer: { dx: 1 } }), /mutually exclusive/);
});

function integrate(keys, hz, seconds, options = {}) {
  const dt = 1 / hz;
  let ax = 0, ay = 0, az = 0, lx = 0, ly = 0, lz = 0;
  const steps = Math.round(seconds * hz);
  for (let i = 0; i < steps; i++) {
    const out = mapVesselControls({
      active: true, dt, keys, orientation: identity,
    }, options);
    ax += out.angularVelocity.x * dt;
    ay += out.angularVelocity.y * dt;
    az += out.angularVelocity.z * dt;
    lx += out.linearVelocity.x * dt;
    ly += out.linearVelocity.y * dt;
    lz += out.linearVelocity.z * dt;
  }
  return {
    angular: { x: ax, y: ay, z: az },
    linear: { x: lx, y: ly, z: lz },
  };
}

test('frozen defaults document finite positive rates and CCD-safe angular cap', () => {
  assert.equal(Object.isFrozen(VESSEL_CONTROL_DEFAULTS), true);
  for (const [k, v] of Object.entries(VESSEL_CONTROL_DEFAULTS)) {
    assert.ok(Number.isFinite(v) && v > 0, k);
  }
  assert.ok(VESSEL_CONTROL_DEFAULTS.maxAngularSpeed <= Math.PI / 2 + 1e-15);
});

test('inactive grab ignores keys, pointers, release, reset and does not consume camera', () => {
  const out = mapVesselControls({
    active: false,
    dt: 1 / 60,
    keys: { ArrowRight: true, Shift: true, ArrowUp: true },
    primaryPointer: { dx: 40, dy: -10 },
    alternatePointer: { dx: 5, dy: 5 },
    wheel: { dy: -20 },
    release: true,
    reset: true,
  });
  assert.deepEqual(out.linearVelocity, { x: 0, y: 0, z: 0 });
  assert.deepEqual(out.angularVelocity, { x: 0, y: 0, z: 0 });
  assert.equal(out.cameraConsumed, false);
  assert.equal(out.release, false);
  assert.equal(out.reset, false);
  assert.equal(out.active, false);
});

test('arrow tilt uses world Z for left/right and world X for up/down with documented signs', () => {
  const dt = 1 / 60;
  const right = mapVesselControls({
    active: true, dt, keys: { ArrowRight: true }, orientation: identity,
  });
  const left = mapVesselControls({
    active: true, dt, keys: { ArrowLeft: true }, orientation: identity,
  });
  const down = mapVesselControls({
    active: true, dt, keys: { ArrowDown: true }, orientation: identity,
  });
  const up = mapVesselControls({
    active: true, dt, keys: { ArrowUp: true }, orientation: identity,
  });
  close(right.angularVelocity.z, -VESSEL_CONTROL_DEFAULTS.tiltRate);
  close(left.angularVelocity.z, VESSEL_CONTROL_DEFAULTS.tiltRate);
  close(down.angularVelocity.x, VESSEL_CONTROL_DEFAULTS.tiltRate);
  close(up.angularVelocity.x, -VESSEL_CONTROL_DEFAULTS.tiltRate);
  assert.equal(right.cameraConsumed, true);
  assert.deepEqual(right.linearVelocity, { x: 0, y: 0, z: 0 });
});

test('Shift+Up/Down lift and lower without tilting', () => {
  const dt = 1 / 60;
  const lift = mapVesselControls({
    active: true, dt,
    keys: { Shift: true, ArrowUp: true }, orientation: identity,
  });
  const lower = mapVesselControls({
    active: true, dt,
    keys: { Shift: true, ArrowDown: true }, orientation: identity,
  });
  close(lift.linearVelocity.y, VESSEL_CONTROL_DEFAULTS.liftRate);
  close(lower.linearVelocity.y, -VESSEL_CONTROL_DEFAULTS.liftRate);
  assert.deepEqual(lift.angularVelocity, { x: 0, y: 0, z: 0 });
  assert.deepEqual(lower.angularVelocity, { x: 0, y: 0, z: 0 });
});

test('primary pointer delta tilts; alternate translates local X/Z; wheel lifts', () => {
  const dt = 1 / 60;
  const opts = { maxAngularSpeed: 10, maxLinearSpeed: 10 };
  const tilt = mapVesselControls({
    active: true, dt,
    primaryPointer: { dx: 10, dy: -5 },
    orientation: identity,
  }, opts);
  close(tilt.angularVelocity.z, -(10 * VESSEL_CONTROL_DEFAULTS.primaryTiltGain) / dt);
  close(tilt.angularVelocity.x, (-5 * VESSEL_CONTROL_DEFAULTS.primaryTiltGain) / dt);

  const move = mapVesselControls({
    active: true, dt,
    alternatePointer: { dx: 8, dy: -4 },
    orientation: identity,
  }, opts);
  close(move.linearVelocity.x, (8 * VESSEL_CONTROL_DEFAULTS.alternateTranslateGain) / dt);
  close(move.linearVelocity.z, (-4 * VESSEL_CONTROL_DEFAULTS.alternateTranslateGain) / dt);
  close(move.linearVelocity.y, 0);

  const wheel = mapVesselControls({
    active: true, dt, wheel: { dy: -15 }, orientation: identity,
  }, opts);
  close(wheel.linearVelocity.y, (15 * VESSEL_CONTROL_DEFAULTS.wheelLiftGain) / dt);
});

test('alternate translate rotates by vessel orientation into world', () => {
  // 90° about +Y: local +X → world -Z, local +Z → world +X
  const q = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
  const dt = 1 / 60;
  const out = mapVesselControls({
    active: true, dt,
    alternatePointer: { dx: 10, dy: 0 },
    orientation: q,
  });
  const expected = (10 * VESSEL_CONTROL_DEFAULTS.alternateTranslateGain) / dt;
  close(out.linearVelocity.x, 0, 1e-9);
  close(out.linearVelocity.z, -expected, 1e-9);
});

test('explicit release and reset only fire while active; reset clears motion intent', () => {
  const released = mapVesselControls({
    active: true, dt: 1 / 60, release: true,
    keys: { ArrowRight: true }, orientation: identity,
  });
  assert.equal(released.release, true);
  assert.equal(released.reset, false);
  assert.equal(released.cameraConsumed, true);
  close(released.angularVelocity.z, -VESSEL_CONTROL_DEFAULTS.tiltRate);

  const reset = mapVesselControls({
    active: true, dt: 1 / 60, reset: true,
    keys: { ArrowRight: true, Shift: true, ArrowUp: true },
    primaryPointer: { dx: 20, dy: 10 },
    wheel: { dy: -8 },
    orientation: identity,
  });
  assert.equal(reset.reset, true);
  assert.deepEqual(reset.linearVelocity, { x: 0, y: 0, z: 0 });
  assert.deepEqual(reset.angularVelocity, { x: 0, y: 0, z: 0 });
  assert.equal(reset.cameraConsumed, true);
});

test('mutually exclusive primary and alternate drags are rejected', () => {
  assert.throws(() => mapVesselControls({
    active: true, dt: 1 / 60,
    primaryPointer: { dx: 1, dy: 0, dragging: true },
    alternatePointer: { dx: 1, dy: 0, dragging: true },
    orientation: identity,
  }), /mutually exclusive/);
});

test('diagonal key tilt is vector-capped, not per-axis', () => {
  const dt = 1 / 60;
  const out = mapVesselControls({
    active: true, dt,
    keys: { ArrowRight: true, ArrowDown: true },
    orientation: identity,
  }, { maxAngularSpeed: VESSEL_CONTROL_DEFAULTS.tiltRate });
  close(hypot3(out.angularVelocity), VESSEL_CONTROL_DEFAULTS.tiltRate, 1e-12);
  close(out.angularVelocity.x, -out.angularVelocity.z, 1e-12);
  assert.ok(Math.abs(out.angularVelocity.x) < VESSEL_CONTROL_DEFAULTS.tiltRate);
});

test('30/60/120Hz keyboard integration matches for equal duration', () => {
  const seconds = 0.5;
  const keys = { ArrowRight: true, ArrowDown: true };
  const a = integrate(keys, 30, seconds);
  const b = integrate(keys, 60, seconds);
  const c = integrate(keys, 120, seconds);
  close(a.angular.x, b.angular.x, 1e-9);
  close(a.angular.z, b.angular.z, 1e-9);
  close(b.angular.x, c.angular.x, 1e-9);
  close(b.angular.z, c.angular.z, 1e-9);
  const liftKeys = { Shift: true, ArrowUp: true };
  const l30 = integrate(liftKeys, 30, seconds);
  const l60 = integrate(liftKeys, 60, seconds);
  const l120 = integrate(liftKeys, 120, seconds);
  close(l30.linear.y, l60.linear.y, 1e-9);
  close(l60.linear.y, l120.linear.y, 1e-9);
  close(l60.linear.y, VESSEL_CONTROL_DEFAULTS.liftRate * seconds, 1e-9);
});

test('paused dt=0 yields zero velocities without NaNs and no pointer teleport', () => {
  const out = mapVesselControls({
    active: true,
    dt: 0,
    keys: { ArrowRight: true, Shift: true, ArrowUp: true },
    primaryPointer: { dx: 100, dy: -50 },
    alternatePointer: { dx: 40, dy: 20 },
    wheel: { dy: -30 },
    release: true,
    orientation: identity,
  });
  assert.deepEqual(out.linearVelocity, { x: 0, y: 0, z: 0 });
  assert.deepEqual(out.angularVelocity, { x: 0, y: 0, z: 0 });
  assert.equal(out.cameraConsumed, true);
  assert.equal(out.release, true);
  for (const v of [out.linearVelocity, out.angularVelocity]) {
    for (const k of ['x', 'y', 'z']) assert.equal(Number.isFinite(v[k]), true);
  }
});

test('invalid dt, deltas, options and excessive CCD dt are rejected', () => {
  assert.throws(() => mapVesselControls({ active: true, dt: -0.01 }), /nonnegative/);
  assert.throws(() => mapVesselControls({ active: true, dt: NaN }), /finite/);
  assert.throws(() => mapVesselControls({
    active: true, dt: 1 / 60, primaryPointer: { dx: Infinity, dy: 0 },
  }), /finite/);
  assert.throws(() => mapVesselControls({
    active: true, dt: 1 / 60, wheel: { dy: Number.NaN },
  }), /finite/);
  assert.throws(() => mapVesselControls({
    active: true, dt: 1 / 60, keys: { ArrowRight: true }, orientation: identity,
  }, { tiltRate: 0 }), /positive/);
  assert.throws(() => mapVesselControls({
    active: true, dt: 2, keys: { ArrowRight: true }, orientation: identity,
  }, { maxAngularSpeed: Math.PI / 2 }), /CCD angular interval/);
});

test('linear diagonal translate+lift is magnitude-capped as one vector', () => {
  const dt = 1 / 60;
  const out = mapVesselControls({
    active: true, dt,
    keys: { Shift: true, ArrowUp: true },
    alternatePointer: { dx: 1000, dy: 1000 },
    orientation: identity,
  }, { maxLinearSpeed: 0.5, alternateTranslateGain: 0.01, liftRate: 0.5 });
  close(hypot3(out.linearVelocity), 0.5, 1e-12);
});
