import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), scope);
const world = scope.window.EngineWorld;
const body = { radius: 6371000, center: { x: 0, y: 0, z: 0 } };
const near = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);

test('nadir view retains camera geographic interest and physical range', () => {
  for (const [lat, lon] of [[46.5, 9.5], [-32.6, -70], [0, 179.99], [90, 0], [-90, 0]]) {
    const frame = world.geographicFrame({ lat, lon, height: 200000 }, body);
    const interest = world.surfaceViewInterest(frame.origin,
      { x: -frame.up.x, y: -frame.up.y, z: -frame.up.z }, body);
    assert.equal(interest.target, 'surface');
    near(interest.lat, lat); near(interest.lon, lon); near(interest.distance, 200000, 1e-6);
  }
});

test('oblique view requests the visible ground rather than the camera subpoint', () => {
  const position = { x: 0, y: 0, z: body.radius + 200000 };
  const groundAngle = 0.05;
  const target = { x: body.radius * Math.sin(groundAngle), y: 0,
    z: body.radius * Math.cos(groundAngle) };
  const forward = { x: target.x, y: 0, z: target.z - position.z };
  const result = world.surfaceViewInterest(position, forward, body);
  near(result.lat, 0); near(result.lon, groundAngle * 180 / Math.PI);
  near(result.distance, Math.hypot(forward.x, forward.z), 1e-6);
  assert.ok(result.distance > 200000);
  assert.ok(Math.abs(result.lon) > 2, 'old subpoint selection would remain at longitude zero');
});

test('sky and below-datum cameras retain local fallback instead of far-side detail', () => {
  for (const [height, direction] of [[200000, { x: 0, y: 0, z: 1 }],
    [200000, { x: 1, y: 0, z: 0 }], [-100, { x: 0, y: 0, z: -1 }]]) {
    const result = world.surfaceViewInterest({ x: 0, y: 0, z: body.radius + height }, direction, body);
    assert.equal(result.target, 'camera'); near(result.lat, 0); near(result.lon, 0);
    near(result.distance, Math.max(0, height));
  }
});

test('body-local selection remains stable at astronomical centers and supports WGS84', () => {
  for (const geodeticModel of ['sphere', 'wgs84']) {
    const translated = { ...body, geodeticModel, center: { x: 1e12, y: -1e12, z: 1e12 } };
    const base = { ...body, geodeticModel };
    const geo = { lat: 48, lon: 12, height: 100000 };
    const a = world.geographicFrame(geo, base), b = world.geographicFrame(geo, translated);
    const forward = { x: a.east.x * 0.5 - a.up.x, y: a.east.y * 0.5 - a.up.y,
      z: a.east.z * 0.5 - a.up.z };
    const expected = world.surfaceViewInterest(a.origin, forward, base);
    const actual = world.surfaceViewInterest(b.origin, forward, translated);
    near(actual.lat, expected.lat, 1e-8); near(actual.lon, expected.lon, 1e-8);
    near(actual.distance, expected.distance, 0.001);
  }
});

test('oblique WGS84 interest agrees with an independently specified surface target', () => {
  const earth = { ...body, geodeticModel: 'wgs84' };
  const eye = world.latLonToWorld({ lat: 44, lon: 178, height: 250000 }, earth);
  const target = world.latLonToWorld({ lat: 45, lon: -179, height: 0 }, earth);
  const forward = { x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z };
  const actual = world.surfaceViewInterest(eye, forward, earth);
  near(actual.lat, 45); near(actual.lon, -179);
  near(actual.distance, Math.hypot(forward.x, forward.y, forward.z), 1e-6);
});

test('invalid directions are rejected without poisoning residency coordinates', () => {
  for (const forward of [{ x: 0, y: 0, z: 0 }, { x: NaN, y: 0, z: -1 }, { x: Infinity, y: 1, z: 0 }]) {
    assert.throws(() => world.surfaceViewInterest({ x: 0, y: 0, z: body.radius + 10 }, forward, body), /direction/);
  }
});

test('production half-NDC footprint contains independently traced corner rays', () => {
  const frame = world.geographicFrame({ lat: 46.5, lon: 9.5, height: 4500 }, body);
  const basis = { forward: { x: -frame.up.x, y: -frame.up.y, z: -frame.up.z }, right: frame.east, up: frame.north };
  const fovDegrees = 120, aspect = 1.3;
  const bounds = world.surfaceViewFootprint(frame.origin, basis, body, { fovDegrees, aspect });
  assert.ok(bounds);
  const scale = Math.tan(Math.PI / 3);
  for (const x of [-.5, .5]) for (const y of [-.5, .5]) {
    const ray = {};
    for (const axis of ['x', 'y', 'z']) ray[axis] = basis.forward[axis] + x * aspect * scale * basis.right[axis] + y * scale * basis.up[axis];
    const point = world.surfaceViewInterest(frame.origin, ray, body);
    assert.ok(point.lat >= bounds.latMin - 1e-10 && point.lat <= bounds.latMax + 1e-10);
    assert.ok(point.lon >= bounds.lonMin - 1e-10 && point.lon <= bounds.lonMax + 1e-10);
  }
  assert.equal(world.surfaceViewFootprint(frame.origin, { ...basis, forward: frame.up }, body, { fovDegrees, aspect }), null);
});
