import test from 'node:test';
import assert from 'node:assert/strict';
import { rocketFollowCameraView } from '../engine/game/rocket-follow-camera.mjs';

const identity = {
  forward: { x: 0, y: 0, z: 1 },
  right: { x: 1, y: 0, z: 0 },
  up: { x: 0, y: 1, z: 0 },
};

function snapshot(xyz = [0, 0, 0]) {
  const s = new Float64Array(20);
  s[0] = 1;
  s.set(xyz, 1);
  s[8] = 1;
  s[17] = Infinity;
  return s;
}

function nearly(a, b, eps = 1e-9) {
  assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);
}

function nearlyVec(a, b, eps = 1e-9) {
  for (const k of ['x', 'y', 'z']) nearly(a[k], b[k], eps);
}

test('target centers on vehicle and distance places eye along -forward', () => {
  const body = { x: 10, y: 20, z: 30 };
  const s = snapshot([100, 200, 300]);
  const view = rocketFollowCameraView(s, body, identity, 80);
  nearlyVec(view.target, { x: 110, y: 220, z: 330 });
  nearlyVec(view.position, { x: 110, y: 220, z: 250 });
  nearlyVec(view.forward, identity.forward);
  nearly(Math.hypot(
    view.position.x - view.target.x,
    view.position.y - view.target.y,
    view.position.z - view.target.z,
  ), 80);
});

test('translation invariance at Earth and 1e12 body centers', () => {
  const local = [12.5, -3.25, 40.125];
  const s = snapshot(local);
  const earth = { x: 0, y: -6371000, z: 0 };
  const far = { x: 1e12, y: -1e12, z: 1e12 };
  for (const body of [earth, far]) {
    const view = rocketFollowCameraView(s, body, identity, 120);
    nearlyVec(view.target, {
      x: body.x + local[0],
      y: body.y + local[1],
      z: body.z + local[2],
    });
    nearlyVec(view.position, {
      x: body.x + local[0],
      y: body.y + local[1],
      z: body.z + local[2] - 120,
    });
  }
});

test('moving main vehicle updates target without lag', () => {
  const body = { x: 1e6, y: 2e6, z: -3e6 };
  const a = rocketFollowCameraView(snapshot([0, 100, 0]), body, identity, 50);
  const b = rocketFollowCameraView(snapshot([0, 250, 0]), body, identity, 50);
  nearly(b.target.y - a.target.y, 150);
  nearly(b.position.y - a.position.y, 150);
});

test('rotated camera basis orbits position while target stays vehicle center', () => {
  const body = { x: 5, y: 6, z: 7 };
  const s = snapshot([1, 2, 3]);
  const yaw90 = {
    forward: { x: 1, y: 0, z: 0 },
    right: { x: 0, y: 0, z: -1 },
    up: { x: 0, y: 1, z: 0 },
  };
  const view = rocketFollowCameraView(s, body, yaw90, 100);
  nearlyVec(view.target, { x: 6, y: 8, z: 10 });
  nearlyVec(view.position, { x: -94, y: 8, z: 10 });
  nearlyVec(view.forward, yaw90.forward);
  nearlyVec(view.right, yaw90.right);
  nearlyVec(view.up, yaw90.up);
});

test('owned output does not mutate inputs or retain aliases', () => {
  const s = snapshot([4, 5, 6]);
  const body = { x: 1, y: 2, z: 3 };
  const basis = {
    forward: { x: 0, y: 0, z: 1 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
  };
  const view = rocketFollowCameraView(s, body, basis, 40);
  view.position.x = 0;
  view.target.y = 0;
  view.forward.z = 0;
  assert.equal(s[1], 4);
  assert.equal(body.x, 1);
  assert.equal(basis.forward.z, 1);
  assert.notEqual(view.forward, basis.forward);
  assert.notEqual(view.right, basis.right);
  assert.notEqual(view.up, basis.up);
  assert.equal(s[17], Infinity);
});

test('rejects malformed snapshot, distance, bodyCenter and nonorthonormal basis', () => {
  const s = snapshot([0, 0, 0]);
  const body = { x: 0, y: 0, z: 0 };
  assert.throws(() => rocketFollowCameraView(new Float64Array(19), body, identity, 40), /ABI1/);
  const bad = snapshot();
  bad[0] = 2;
  assert.throws(() => rocketFollowCameraView(bad, body, identity, 40), /ABI1/);
  const nan = snapshot();
  nan[2] = NaN;
  assert.throws(() => rocketFollowCameraView(nan, body, identity, 40), /ABI1/);
  assert.throws(() => rocketFollowCameraView(s, { x: 0, y: NaN, z: 0 }, identity, 40), /bodyCenter/);
  assert.throws(() => rocketFollowCameraView(s, body, identity, 39.999), /distance/);
  assert.throws(() => rocketFollowCameraView(s, body, identity, 2000.001), /distance/);
  assert.throws(() => rocketFollowCameraView(s, body, identity, Infinity), /distance/);
  assert.throws(() => rocketFollowCameraView(s, body, {
    ...identity,
    forward: { x: 0, y: 0, z: 2 },
  }, 40), /Nonunit|basis/);
  assert.throws(() => rocketFollowCameraView(s, body, {
    forward: { x: 1, y: 0, z: 0 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
  }, 40), /Nonorthogonal|basis/);
  assert.throws(() => rocketFollowCameraView(s, body, {
    forward: { x: 0, y: 0, z: 1 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: -1, z: 0 },
  }, 40), /Degenerate|basis/);
  rocketFollowCameraView(s, body, identity, 40);
  rocketFollowCameraView(s, body, identity, 2000);
});
