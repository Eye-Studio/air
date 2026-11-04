import test from 'node:test';
import assert from 'node:assert/strict';
import { sphericalReliefBounds, projectReliefLodError } from '../engine/terrain/relief-lod-projection.mjs';

const identity = { frameId: 'patch-test-body', sourceKey: 'independent-dem', generation: 'c'.repeat(64) };
const base = { ...identity, radius: 6371000, south: 44.98, north: 45.02,
  west: 12.98, longitudeSpan: .04, heightMin: -100, heightMax: 100 };
const v = (x, y, z) => ({ x, y, z });
const add = (a, b) => v(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a, k) => v(a.x * k, a.y * k, a.z * k);
const sub = (a, b) => add(a, mul(b, -1));
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const rad = degrees => degrees * Math.PI / 180;

// Direct Cartesian points and two-point perspective projections, not support extrema.
function point(domain, lat, lon, height) {
  const r = domain.radius + height, phi = rad(lat), lambda = rad(lon);
  return v(r * Math.cos(phi) * Math.sin(lambda), r * Math.sin(phi),
    r * Math.cos(phi) * Math.cos(lambda));
}

function cameraAt(domain, lat, lon, altitude, roll = .37) {
  const phi = rad(lat), lambda = rad(lon);
  const east = v(Math.cos(lambda), 0, -Math.sin(lambda));
  const north = v(-Math.sin(phi) * Math.sin(lambda), Math.cos(phi), -Math.sin(phi) * Math.cos(lambda));
  return { frameId: identity.frameId, position: point(domain, lat, lon, altitude),
    forward: mul(point({ radius: 1 }, lat, lon, 0), -1),
    right: add(mul(east, Math.cos(roll)), mul(north, Math.sin(roll))),
    up: add(mul(north, Math.cos(roll)), mul(east, -Math.sin(roll))),
    width: 1920, height: 1080, fovYDeg: 55, near: .1 };
}

function project(p, camera) {
  const d = sub(p, camera.position), z = dot(d, camera.forward);
  const focal = camera.height / (2 * Math.tan(rad(camera.fovYDeg) / 2));
  return [focal * dot(d, camera.right) / z, focal * dot(d, camera.up) / z];
}

function request(bounds, camera, metres = 7, extraErrorM = 3) {
  return { bounds, camera, error: { ...identity, metres }, extraErrorM, boundsMethod: 'spherical-patch' };
}

const directions = Array.from({ length: 48 }, (_, i) => {
  const y = 1 - 2 * (i + .5) / 48, angle = i * Math.PI * (3 - Math.sqrt(5));
  return v(Math.sqrt(1 - y * y) * Math.cos(angle), y, Math.sqrt(1 - y * y) * Math.sin(angle));
}).concat([v(1, 0, 0), v(-1, 0, 0), v(0, 1, 0), v(0, -1, 0), v(0, 0, 1), v(0, 0, -1)]);

function sampleDisplacements(domain, camera, metres = 7, extra = 3) {
  const bounds = sphericalReliefBounds(domain);
  const result = projectReliefLodError(request(bounds, camera, metres, extra));
  assert.equal(result.kind, 'bounded');
  assert.equal(result.boundsMethod, 'spherical-patch');
  assert.equal(result.runtimeAdmitted, false);
  assert.ok(Object.isFrozen(result));
  assert.ok(Number.isFinite(result.pixelErrorBound) && result.pixelErrorBound >= 0);
  let sampledMinimum = Infinity, observed = 0;
  for (let j = 0; j <= 24; j++) for (let i = 0; i <= 32; i++) for (const t of [0, .41, 1]) {
    const p = point(domain, domain.south + (domain.north - domain.south) * j / 24,
      domain.west + domain.longitudeSpan * i / 32, domain.heightMin + (domain.heightMax - domain.heightMin) * t);
    const depth = dot(sub(p, camera.position), camera.forward);
    sampledMinimum = Math.min(sampledMinimum, depth);
    assert.ok(result.minDepthM <= depth + 1e-8, `depth bound ${result.minDepthM} exceeds actual ${depth}`);
    const before = project(p, camera);
    for (const direction of directions) {
      const q = add(p, mul(direction, metres + extra));
      assert.ok(dot(sub(q, camera.position), camera.forward) > camera.near);
      const after = project(q, camera);
      const displacement = Math.hypot(after[0] - before[0], after[1] - before[1]);
      observed = Math.max(observed, displacement);
      assert.ok(displacement <= result.pixelErrorBound + 1e-9,
        `sample displacement ${displacement} exceeds ${result.pixelErrorBound}`);
    }
  }
  if (metres + extra > 0) assert.ok(observed > 0);
  return { result, sampledMinimum };
}

test('45-degree low-altitude patch removes the false AABB near-plane crossing', () => {
  const bounds = sphericalReliefBounds(base), camera = cameraAt(base, 45, 13, 1500);
  const args = request(bounds, camera);
  const defaultResult = projectReliefLodError({ ...args, boundsMethod: undefined });
  const explicitAabb = projectReliefLodError({ ...args, boundsMethod: 'aabb' });
  assert.deepEqual(defaultResult, explicitAabb);
  assert.equal(explicitAabb.boundsMethod, 'aabb');
  assert.equal(explicitAabb.reason, 'near-plane');
  const { result } = sampleDisplacements(base, camera);
  assert.ok(result.minDepthM > explicitAabb.minDepthM + 1000);
  // Nadir point at maximum radius is an interior directional extremum, not a corner.
  const actualMinimum = dot(sub(point(base, 45, 13, base.heightMax), camera.position), camera.forward);
  assert.ok(result.minDepthM <= actualMinimum + 1e-8);
  assert.ok(actualMinimum - result.minDepthM < .00001, 'support must be useful to micrometres at Earth scale');
});

test('wide, polar, dateline and full-sphere volumes cover dense actual 3D displacements', () => {
  const fixtures = [
    [{ south: -42, north: 58, west: -111, longitudeSpan: 240 }, 17, 9],
    [{ south: 69, north: 90, west: 171, longitudeSpan: 49 }, 84, 190],
    [{ south: -90, north: -67, west: -240, longitudeSpan: 290 }, -81, -103],
    [{ south: -4, north: 7, west: 179.7, longitudeSpan: .9 }, 2, 180.1],
    [{ south: -90, north: 90, west: 17, longitudeSpan: 360 }, 37, -146],
    [{ south: 90, north: 90, west: -179, longitudeSpan: 360 }, 90, 28],
    [{ south: 0, north: 0, west: 90, longitudeSpan: 0 }, 0, 90],
  ];
  for (const [region, lat, lon] of fixtures) {
    const domain = { ...base, ...region, heightMin: -10000, heightMax: 9000 };
    const camera = cameraAt(domain, lat, lon, 3 * domain.radius, 1.13);
    camera.position = add(camera.position, mul(camera.right, domain.radius * .8));
    const { result } = sampleDisplacements(domain, camera, 31, 17);
    const aabb = projectReliefLodError({ ...request(sphericalReliefBounds(domain), camera, 31, 17), boundsMethod: 'aabb' });
    assert.ok(result.minDepthM >= aabb.minDepthM - .00001);
    assert.ok(result.pixelErrorBound <= aabb.pixelErrorBound * (1 + 1e-10));
  }
});

test('full sphere has interior support in arbitrary forward directions and uses outer radius', () => {
  const domain = { ...base, south: -90, north: 90, west: 37, longitudeSpan: 360,
    heightMin: -400000, heightMax: 12000 };
  for (const [lat, lon] of [[31.234, 73.456], [-61.02, -172.77], [0, 90], [90, 0]]) {
    const camera = cameraAt(domain, lat, lon, 2e7);
    const result = projectReliefLodError(request(sphericalReliefBounds(domain), camera));
    assert.equal(result.kind, 'bounded');
    const knownMinimum = 2e7 - domain.heightMax;
    assert.ok(result.minDepthM <= knownMinimum + 1e-8);
    assert.ok(knownMinimum - result.minDepthM < .00001);
  }
});

test('true near-plane intersections and displacement-only crossings still fail closed', () => {
  const bounds = sphericalReliefBounds(base);
  for (const clearance of [-1, 0, .05, .1, 2, 9.9, 10.1]) {
    const camera = cameraAt(base, 45, 13, base.heightMax + clearance);
    const result = projectReliefLodError(request(bounds, camera, 7, 3));
    assert.equal(result.kind, 'unbounded');
    assert.equal(result.reason, 'near-plane');
    assert.equal(result.pixelErrorBound, Infinity);
    assert.equal(result.boundsMethod, 'spherical-patch');
    assert.equal(result.runtimeAdmitted, false);
    if (clearance < 10) {
      const original = point(base, 45, 13, base.heightMax);
      const displaced = add(original, mul(camera.forward, -10));
      assert.ok(dot(sub(displaced, camera.position), camera.forward) <= camera.near);
    }
  }
  const safe = projectReliefLodError(request(bounds, cameraAt(base, 45, 13, base.heightMax + 10.11)));
  assert.equal(safe.kind, 'bounded');
});

test('near-orthonormal bases and centimetre planetary clearance remain conservative', () => {
  const camera = cameraAt(base, 45, 13, 1500, .91);
  camera.right = mul(camera.right, 1 + 2e-6);
  camera.up = add(camera.up, mul(camera.right, 2e-6));
  camera.forward = mul(camera.forward, 1 - 1e-6);
  sampleDisplacements(base, camera, 11, 19);
  const domain = { ...base, south: 45, north: 45, west: 13, longitudeSpan: 0, heightMin: 0, heightMax: 0 };
  const close = cameraAt(domain, 45, 13, .01);
  close.near = .001;
  const { result } = sampleDisplacements(domain, close, .0001, .00005);
  assert.ok(result.minDepthM > .00999 && result.minDepthM < .01001);
});

test('positive directional support uses inner radius for an inside-shell outward view', () => {
  const domain = { ...base, south: 45, north: 45, west: 13, longitudeSpan: 0 };
  const camera = cameraAt(domain, 45, 13, -1000);
  camera.forward = mul(camera.forward, -1);
  const { result } = sampleDisplacements(domain, camera, 4, 2);
  const inner = point(domain, 45, 13, domain.heightMin);
  const actualMinimum = dot(sub(inner, camera.position), camera.forward);
  assert.ok(result.minDepthM <= actualMinimum + 1e-8);
  assert.ok(actualMinimum - result.minDepthM < .00001);
  assert.ok(Math.abs(actualMinimum - 900) < 1e-8);
});

test('only owned bounds retain patch authority, with immutable input snapshots', () => {
  const domain = { ...base }, bounds = sphericalReliefBounds(domain), camera = cameraAt(domain, 45, 13, 1500);
  const args = request(bounds, camera), before = projectReliefLodError(args);
  Object.assign(domain, { south: -90, north: 90, west: 0, longitudeSpan: 360, heightMax: 1e9 });
  assert.deepEqual(projectReliefLodError(args), before);
  for (const clone of [{ ...bounds }, structuredClone(bounds), JSON.parse(JSON.stringify(bounds)),
    Object.freeze({ ...bounds, south: base.south, north: base.north, west: base.west, longitudeSpan: base.longitudeSpan })]) {
    const result = projectReliefLodError({ ...args, bounds: clone });
    assert.equal(result.kind, 'unbounded');
    assert.equal(result.reason, 'patch-unavailable');
    assert.equal(result.pixelErrorBound, Infinity);
    assert.equal(result.runtimeAdmitted, false);
    assert.equal(result.boundsMethod, 'spherical-patch');
    assert.deepEqual(projectReliefLodError({ ...args, bounds: clone, boundsMethod: 'aabb' }),
      projectReliefLodError({ ...args, boundsMethod: 'aabb' }));
  }
});

test('method selection, frame/source/projection failures and zero error preserve the contract', () => {
  const args = request(sphericalReliefBounds(base), cameraAt(base, 45, 13, 1500));
  for (const method of ['sphere', '', null, 0, {}, 'AABB']) {
    assert.throws(() => projectReliefLodError({ ...args, boundsMethod: method }), RangeError);
  }
  for (const [change, reason] of [
    [{ camera: { ...args.camera, frameId: 'inertial' } }, 'frame-mismatch'],
    [{ error: { ...args.error, sourceKey: 'other' } }, 'source-mismatch'],
    [{ error: { ...args.error, generation: 'd'.repeat(64) } }, 'source-mismatch'],
    [{ camera: { ...args.camera, projectionModel: 'orthographic' } }, 'projection-model'],
  ]) {
    const result = projectReliefLodError({ ...args, ...change });
    assert.equal(result.reason, reason);
    assert.equal(result.kind, 'unbounded');
    assert.equal(result.boundsMethod, 'spherical-patch');
    assert.equal(result.runtimeAdmitted, false);
  }
  const zero = projectReliefLodError({ ...args, error: { ...args.error, metres: 0 }, extraErrorM: 0 });
  assert.equal(zero.kind, 'bounded');
  assert.equal(zero.pixelErrorBound, 0);
  assert.equal(zero.runtimeAdmitted, false);
});
