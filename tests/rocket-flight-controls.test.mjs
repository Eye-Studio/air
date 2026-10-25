import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROCKET_CONTROL_DEFAULTS,
  stepRocketControls,
} from '../engine/game/rocket-flight-controls.mjs';

const ORTHO_TOL = 1e-9;
const ANG_TOL = 1e-9;

test('control options cannot admit nonorthogonal bases or unbounded turn rates',()=>{
  for(const options of [{maxAngularSpeed:1e308},{orthonormalTolerance:1}]){
    assert.throws(()=>stepRocketControls(verticalPad(),{pitch:0,yaw:0,throttle:0},0,options));
  }
});

function close(a, b, e = ANG_TOL) {
  assert.ok(Math.abs(a - b) <= e, `${a} != ${b} (tol ${e})`);
}

function vec(x, y, z) {
  return { x, y, z };
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function length(v) {
  return Math.hypot(v.x, v.y, v.z);
}

function assertOrthonormal(basis, tol = ORTHO_TOL) {
  const { forward: f, right: r, up: u } = basis;
  close(length(f), 1, tol);
  close(length(r), 1, tol);
  close(length(u), 1, tol);
  close(dot(f, r), 0, tol);
  close(dot(f, u), 0, tol);
  close(dot(r, u), 0, tol);
  close(dot(u, cross(f, r)), 1, tol * 10);
}

/** Nose along +Y, right +X, up = forward×right = −Z. */
function verticalPad() {
  return Object.freeze({
    forward: Object.freeze(vec(0, 1, 0)),
    right: Object.freeze(vec(1, 0, 0)),
    up: Object.freeze(vec(0, 0, -1)),
    position: Object.freeze(vec(10, 20, 30)),
    velocity: Object.freeze(vec(1, 2, 3)),
  });
}

function cloneState(state) {
  return structuredClone(state);
}

test('defaults expose bounded angular speed 0.25 rad/s', () => {
  assert.equal(Object.isFrozen(ROCKET_CONTROL_DEFAULTS), true);
  assert.equal(ROCKET_CONTROL_DEFAULTS.maxAngularSpeed, 0.25);
});

test('zero dt leaves orientation unchanged and applies throttle', () => {
  const previous = verticalPad();
  const before = cloneState(previous);
  const out = stepRocketControls(previous, { pitch: 1, yaw: -0.5, throttle: 0.4 }, 0);
  assert.deepEqual(previous, before);
  close(out.forward.x, 0);
  close(out.forward.y, 1);
  close(out.forward.z, 0);
  assert.equal(out.throttle, 0.4);
  assert.deepEqual(out.position, previous.position);
  assert.deepEqual(out.velocity, previous.velocity);
  assert.notEqual(out.forward, previous.forward);
});

test('pitch rotates about local right; yaw about local up; translation untouched', () => {
  const previous = verticalPad();
  const before = cloneState(previous);
  const dt = 0.2;
  const pitched = stepRocketControls(previous, { pitch: 1, yaw: 0, throttle: 0 }, dt);
  assert.deepEqual(previous, before);
  // Positive pitch about +right(+X): forward(+Y) → toward +Z (right-hand rule).
  assert.ok(pitched.forward.z > 0);
  close(pitched.forward.x, 0, 1e-12);
  close(Math.acos(Math.min(1, Math.max(-1, pitched.forward.y))),
    ROCKET_CONTROL_DEFAULTS.maxAngularSpeed * dt, 1e-9);
  assert.deepEqual(pitched.position, previous.position);
  assert.deepEqual(pitched.velocity, previous.velocity);

  const yawed = stepRocketControls(previous, { pitch: 0, yaw: 1, throttle: 1 }, dt);
  // Positive yaw about local up(−Z): forward(+Y) → toward +X.
  assert.ok(yawed.forward.x > 0);
  close(yawed.forward.z, 0, 1e-12);
  assert.equal(yawed.throttle, 1);
});

test('input reversals cancel net attitude change', () => {
  const previous = verticalPad();
  const dt = 0.05;
  const forwardStep = stepRocketControls(previous, { pitch: 1, yaw: 0.5, throttle: 0.2 }, dt);
  const back = stepRocketControls(forwardStep, { pitch: -1, yaw: -0.5, throttle: 0.2 }, dt);
  close(back.forward.x, previous.forward.x, 1e-9);
  close(back.forward.y, previous.forward.y, 1e-9);
  close(back.forward.z, previous.forward.z, 1e-9);
  assertOrthonormal(back);
});

test('continuous pitch passes beyond 90 degrees without locking', () => {
  let state = verticalPad();
  const dt = 0.05;
  const target = Math.PI; // past horizontal, toward inverted
  const steps = Math.ceil(target / (ROCKET_CONTROL_DEFAULTS.maxAngularSpeed * dt));
  let crossedHorizontal = false;
  for (let i = 0; i < steps; i++) {
    state = stepRocketControls(state, { pitch: 1, yaw: 0, throttle: 0.5 }, dt);
    assertOrthonormal(state, 1e-8);
    for (const k of ['x', 'y', 'z']) {
      assert.ok(Number.isFinite(state.forward[k]));
    }
    if (state.forward.y < 0) crossedHorizontal = true;
  }
  assert.equal(crossedHorizontal, true);
  assert.ok(state.forward.y < Math.cos(Math.PI / 2));
});

test('orthogonality survives 10000 integration steps', () => {
  let state = verticalPad();
  const dt = 1 / 60;
  for (let i = 0; i < 10000; i++) {
    const pitch = Math.sin(i * 0.017);
    const yaw = Math.cos(i * 0.013);
    state = stepRocketControls(state, { pitch, yaw, throttle: (i % 11) / 10 }, dt);
  }
  assertOrthonormal(state, 1e-8);
  for (const axis of [state.forward, state.right, state.up]) {
    for (const k of ['x', 'y', 'z']) assert.ok(Number.isFinite(axis[k]));
  }
});

test('finite poles: full horizontal and nose-down attitudes remain finite', () => {
  const horizontal = Object.freeze({
    forward: Object.freeze(vec(1, 0, 0)),
    right: Object.freeze(vec(0, 0, -1)),
    up: Object.freeze(vec(0, 1, 0)),
  });
  assertOrthonormal(horizontal);
  const h = stepRocketControls(horizontal, { pitch: 1, yaw: 1, throttle: 0 }, 0.1);
  assertOrthonormal(h, 1e-8);
  for (const k of ['x', 'y', 'z']) assert.ok(Number.isFinite(h.forward[k]));

  const down = Object.freeze({
    forward: Object.freeze(vec(0, -1, 0)),
    right: Object.freeze(vec(1, 0, 0)),
    up: Object.freeze(vec(0, 0, 1)), // forward × right
  });
  assertOrthonormal(down);
  const d = stepRocketControls(down, { pitch: -1, yaw: 0.25, throttle: 1 }, 0.2);
  assertOrthonormal(d, 1e-8);
  for (const k of ['x', 'y', 'z']) assert.ok(Number.isFinite(d.forward[k]));
});

test('diagonal full stick respects angular speed bound (not faster than axis)', () => {
  const previous = verticalPad();
  const dt = 0.2;
  const maxW = ROCKET_CONTROL_DEFAULTS.maxAngularSpeed;
  const axis = stepRocketControls(previous, { pitch: 1, yaw: 0, throttle: 0 }, dt);
  const diag = stepRocketControls(previous, { pitch: 1, yaw: 1, throttle: 0 }, dt);
  close(axis.angularSpeed, maxW, 1e-12);
  close(diag.angularSpeed, maxW, 1e-12);
  const axisAngle = Math.acos(Math.min(1, Math.max(-1, dot(previous.forward, axis.forward))));
  const diagAngle = Math.acos(Math.min(1, Math.max(-1, dot(previous.forward, diag.forward))));
  close(axisAngle, maxW * dt, 1e-9);
  close(diagAngle, maxW * dt, 1e-9);
  assert.ok(diagAngle <= maxW * dt + 1e-9);
});

test('invalid inputs reject without mutating caller state', () => {
  const previous = verticalPad();
  const before = cloneState(previous);
  const bad = [
    [null, { pitch: 0, yaw: 0, throttle: 0 }, 0.1],
    [previous, null, 0.1],
    [previous, { pitch: 2, yaw: 0, throttle: 0 }, 0.1],
    [previous, { pitch: 0, yaw: -1.1, throttle: 0 }, 0.1],
    [previous, { pitch: 0, yaw: 0, throttle: 1.5 }, 0.1],
    [previous, { pitch: 0, yaw: 0, throttle: -0.1 }, 0.1],
    [previous, { pitch: NaN, yaw: 0, throttle: 0 }, 0.1],
    [previous, { pitch: 0, yaw: 0, throttle: 0 }, -0.01],
    [previous, { pitch: 0, yaw: 0, throttle: 0 }, 1.01],
    [previous, { pitch: 0, yaw: 0, throttle: 0 }, Infinity],
    [previous, { pitch: 0, yaw: 0, throttle: 0 }, NaN],
    [{
      forward: vec(1, 0, 0),
      right: vec(1, 0, 0),
      up: vec(0, 0, 1),
    }, { pitch: 0, yaw: 0, throttle: 0 }, 0.1],
  ];
  for (const [prev, controls, dt] of bad) {
    assert.throws(() => stepRocketControls(prev, controls, dt));
    assert.deepEqual(previous, before);
  }
});

test('result is independently owned and frozen; direction matches forward', () => {
  const previous = verticalPad();
  const out = stepRocketControls(previous, { pitch: 0.2, yaw: -0.1, throttle: 0.7 }, 0.05);
  assert.equal(Object.isFrozen(out), true);
  assert.equal(Object.isFrozen(out.forward), true);
  assert.deepEqual(out.direction, out.forward);
  assert.throws(() => {
    out.forward.x = 99;
  });
  assert.notEqual(out.position, previous.position);
  assert.deepEqual(out.position, previous.position);
});
