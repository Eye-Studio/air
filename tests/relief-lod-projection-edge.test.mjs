import test from 'node:test';
import assert from 'node:assert/strict';
import { sphericalReliefBounds, projectReliefLodError } from '../engine/terrain/relief-lod-projection.mjs';

const identity = { frameId: 'edge-body', sourceKey: 'edge-dem', generation: 'e'.repeat(64) };
const vec = (x, y, z) => ({ x, y, z });
const camera = { frameId: identity.frameId, position: vec(0, 0, 0),
  right: vec(1, 0, 0), up: vec(0, 1, 0), forward: vec(0, 0, 1),
  width: 1, height: 1, fovYDeg: 178, near: 1e-12 };

function pointBounds(radius = 1) {
  return sphericalReliefBounds({ ...identity, radius, south: 0, north: 0,
    west: 0, longitudeSpan: 0, heightMin: 0, heightMax: 0 });
}

function evaluate(bounds, metres, changes = {}) {
  return projectReliefLodError({ bounds, camera, error: { ...identity, metres }, ...changes });
}

function assertClosed(result) {
  assert.equal(result.kind, 'unbounded');
  assert.equal(result.pixelErrorBound, Infinity);
  assert.equal(result.runtimeAdmitted, false);
}

test('subnormal nonzero displacements must not receive a zero pixel bound', () => {
  const depth = 1e-10, displacement = 1e-322;
  const result = evaluate(pointBounds(depth), displacement);
  assert.equal(result.kind, 'bounded');
  // Actual points (0,0,depth) and (displacement,0,depth), not the bound formula.
  // Divide before scaling so an intermediate subnormal product cannot erase motion.
  const observed = (displacement / depth) / (2 * Math.tan(camera.fovYDeg * Math.PI / 360));
  assert.ok(observed > 0);
  assert.ok(result.pixelErrorBound >= observed,
    `actual ${observed} pixels exceeds reported ${result.pixelErrorBound}`);
});

test('explicit incompatible projection layouts cannot silently receive perspective bounds', () => {
  for (const projectionModel of ['orthographic', 'fisheye', 'unknown-perspective-layout']) {
    let result;
    try {
      result = evaluate(pointBounds(), .01, { camera: { ...camera, projectionModel } });
    } catch (error) {
      assert.ok(error instanceof TypeError || error instanceof RangeError);
      continue;
    }
    assertClosed(result);
  }
});

test('finite error addition overflow fails closed rather than producing a bounded NaN', () => {
  const result = evaluate(pointBounds(), Number.MAX_VALUE, { extraErrorM: Number.MAX_VALUE });
  assertClosed(result);
  assert.equal(result.reason, 'numeric-range');
});

test('finite AABB subtraction overflow fails closed', () => {
  const bounds = { ...pointBounds(), min: vec(0, 0, Number.MAX_VALUE),
    max: vec(1, 1, Number.MAX_VALUE) };
  const result = evaluate(bounds, 1, { camera: { ...camera, position: vec(0, 0, -Number.MAX_VALUE) } });
  assertClosed(result);
  assert.equal(result.reason, 'numeric-range');
});

test('a positive finite FOV whose focal length overflows fails closed', () => {
  const result = evaluate(pointBounds(), .01, { camera: { ...camera, fovYDeg: Number.MIN_VALUE } });
  assertClosed(result);
  assert.equal(result.reason, 'numeric-range');
});

test('finite spherical radii whose expanded AABB overflows are rejected', () => {
  assert.throws(() => pointBounds(Number.MAX_VALUE), RangeError);
});

test('opposite-sign near-orthonormal shear covers a diagonal physical displacement', () => {
  const depth = 10, metres = .01;
  const sheared = { ...camera, height: 1000, fovYDeg: 60,
    right: vec(1, -4e-6, 0), up: vec(-4e-6, 1, 0) };
  const result = evaluate(pointBounds(depth), metres, { camera: sheared });
  assert.equal(result.kind, 'bounded');
  const dx = metres / Math.sqrt(2), dy = -dx;
  const focal = sheared.height / (2 * Math.tan(sheared.fovYDeg * Math.PI / 360));
  const observed = focal * Math.hypot(dx - 4e-6 * dy, dy - 4e-6 * dx) / depth;
  assert.ok(observed <= result.pixelErrorBound);
  assert.equal(result.runtimeAdmitted, false);
});
