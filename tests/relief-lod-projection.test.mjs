import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { sphericalReliefBounds, projectReliefLodError } from '../engine/terrain/relief-lod-projection.mjs';

const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), context);
const world = context.window.EngineWorld;
const identity = { frameId: 'earth-body-fixed', sourceKey: 'dem-fixture', generation: 'a'.repeat(64) };
const patch = { ...identity, radius: 6371000, south: -7, north: 11, west: -13,
  longitudeSpan: 29, heightMin: -420, heightMax: 8800 };
const axes = ['x', 'y', 'z'];
const vec = (x, y, z) => ({ x, y, z });
const add = (a, b) => vec(a.x + b.x, a.y + b.y, a.z + b.z);
const scale = (a, s) => vec(a.x * s, a.y * s, a.z * s);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a, b) => add(a, scale(b, -1));

function bodyPoint(p, lat, lon, height) {
  return world.latLonToWorld({ lat, lon, height },
    { radius: p.radius, center: vec(0, 0, 0), geodeticModel: 'sphere' });
}

function contains(bounds, point) {
  for (const axis of axes) assert.ok(point[axis] >= bounds.min[axis] && point[axis] <= bounds.max[axis],
    `${axis}=${point[axis]} outside [${bounds.min[axis]}, ${bounds.max[axis]}]`);
}

function corners(bounds) {
  return Array.from({ length: 8 }, (_, i) => vec(...axes.map((axis, j) =>
    (i & (1 << j) ? bounds.max : bounds.min)[axis])));
}

function rotatedBasis(yaw, pitch, roll = 0) {
  const rotate = p => {
    const x = p.x * Math.cos(roll) - p.y * Math.sin(roll);
    const y = p.x * Math.sin(roll) + p.y * Math.cos(roll);
    const yy = y * Math.cos(pitch) - p.z * Math.sin(pitch);
    const z = y * Math.sin(pitch) + p.z * Math.cos(pitch);
    return vec(x * Math.cos(yaw) + z * Math.sin(yaw), yy, -x * Math.sin(yaw) + z * Math.cos(yaw));
  };
  return { right: rotate(vec(1, 0, 0)), up: rotate(vec(0, 1, 0)), forward: rotate(vec(0, 0, 1)) };
}

function cameraFor(bounds, yaw = 0, pitch = 0, offAxis = 0, depth = 2e7) {
  const basis = rotatedBasis(yaw, pitch, .37);
  const center = scale(add(bounds.min, bounds.max), .5);
  return { frameId: identity.frameId, ...basis,
    position: add(sub(center, scale(basis.forward, depth)), scale(basis.right, offAxis)),
    width: 1920, height: 1080, fovYDeg: 55, near: .1 };
}

function project(point, camera) {
  const d = sub(point, camera.position), z = dot(d, camera.forward);
  // Independent direct perspective projection of two actual points, not the bound formula.
  const focal = camera.height / (2 * Math.tan(camera.fovYDeg * Math.PI / 360));
  return [camera.width / 2 + focal * dot(d, camera.right) / z,
    camera.height / 2 - focal * dot(d, camera.up) / z];
}

const directions = Array.from({ length: 41 }, (_, i) => {
  const y = 1 - 2 * (i + .5) / 41, angle = i * Math.PI * (3 - Math.sqrt(5));
  return vec(Math.sqrt(1 - y * y) * Math.cos(angle), y, Math.sqrt(1 - y * y) * Math.sin(angle));
}).concat([vec(1, 0, 0), vec(-1, 0, 0), vec(0, 1, 0), vec(0, -1, 0), vec(0, 0, 1), vec(0, 0, -1)]);

function checkDisplacements(bounds, camera, metres, extraErrorM = 0) {
  const result = projectReliefLodError({ bounds, camera, error: { ...identity, metres }, extraErrorM });
  assert.equal(result.kind, 'bounded');
  assert.equal(result.runtimeAdmitted, false);
  assert.equal(result.model, 'perspective-displacement-f64-v1');
  assert.ok(Number.isFinite(result.pixelErrorBound) && result.pixelErrorBound >= 0);
  assert.ok(result.viewErrorM + 1e-12 >= metres + extraErrorM);
  const minimum = Math.min(...corners(bounds).map(p => dot(sub(p, camera.position), camera.forward)));
  assert.ok(result.minDepthM <= minimum + 1e-8);
  assert.ok(result.minDepthM > camera.near + result.viewErrorM);
  let observed = 0;
  for (const x of [0, .23, .5, 1]) for (const y of [0, .61, 1]) for (const z of [0, .37, 1]) {
    const point = vec(...[x, y, z].map((t, i) => bounds.min[axes[i]] * (1 - t) + bounds.max[axes[i]] * t));
    const before = project(point, camera);
    for (const direction of directions) for (const fraction of [.31, 1]) {
      const after = project(add(point, scale(direction, fraction * (metres + extraErrorM))), camera);
      const actual = Math.hypot(after[0] - before[0], after[1] - before[1]);
      observed = Math.max(observed, actual);
      assert.ok(actual <= result.pixelErrorBound + 1e-9, `${actual} pixels exceeds ${result.pixelErrorBound}`);
    }
  }
  if (metres + extraErrorM > 0) assert.ok(observed > 0, 'nonzero perturbations must actually move projected points');
  return result;
}

test('spherical bounds contain dense world.js patches across extrema, poles and date line', () => {
  for (const region of [patch,
    { ...patch, south: 67, north: 90, west: 169, longitudeSpan: 37 },
    { ...patch, south: -90, north: -71, west: -211, longitudeSpan: 132 },
    { ...patch, south: -90, north: 90, west: 17, longitudeSpan: 360 },
    { ...patch, south: 90, north: 90, west: -179, longitudeSpan: 360 },
    { ...patch, south: -3, north: 4, west: 179.9, longitudeSpan: .2 },
    { ...patch, south: 0, north: 0, west: 90, longitudeSpan: 0 },
    { ...patch, south: -32, north: 28, west: 71, longitudeSpan: 210 }]) {
    const bounds = sphericalReliefBounds(region);
    assert.equal(bounds.model, 'spherical-body-fixed-f64-v1');
    assert.ok(Object.isFrozen(bounds) && Object.isFrozen(bounds.min) && Object.isFrozen(bounds.max));
    for (const key of Object.keys(identity)) assert.equal(bounds[key], identity[key]);
    assert.ok(Number.isFinite(bounds.numericGuardM) && bounds.numericGuardM > 0);
    for (let j = 0; j <= 50; j++) for (let i = 0; i <= 97; i++) for (const t of [0, .43, 1]) {
      contains(bounds, bodyPoint(region, region.south + (region.north - region.south) * j / 50,
        region.west + region.longitudeSpan * i / 97, region.heightMin + (region.heightMax - region.heightMin) * t));
    }
    for (const lat of [-90, 0, 90].filter(v => v >= region.south && v <= region.north)) {
      for (let lon = -720; lon <= 720; lon += 90) {
        if (lon >= region.west && lon <= region.west + region.longitudeSpan) {
          for (const h of [region.heightMin, region.heightMax]) contains(bounds, bodyPoint(region, lat, lon, h));
        }
      }
    }
  }
});

test('cardinal Air axes and full sphere extrema prevent vacuous oversized bounds', () => {
  for (const [lat, lon, axis, sign] of [[0, 0, 'z', 1], [0, 90, 'x', 1], [90, 0, 'y', 1],
    [0, 180, 'z', -1], [0, -90, 'x', -1], [-90, 0, 'y', -1]]) {
    const bounds = sphericalReliefBounds({ ...patch, south: lat, north: lat, west: lon,
      longitudeSpan: 0, heightMin: 0, heightMax: 0 });
    contains(bounds, bodyPoint(patch, lat, lon, 0));
    assert.ok(Math.abs(bounds.min[axis] - sign * patch.radius) < .001);
    assert.ok(Math.abs(bounds.max[axis] - sign * patch.radius) < .001);
  }
  const bounds = sphericalReliefBounds({ ...patch, south: -90, north: 90, west: 13, longitudeSpan: 360 });
  for (const axis of axes) {
    assert.ok(Math.abs(bounds.min[axis] + patch.radius + patch.heightMax) < .001);
    assert.ok(Math.abs(bounds.max[axis] - patch.radius - patch.heightMax) < .001);
  }
});

test('actual perspective displacements are bounded for rotated/offaxis and nearly orthonormal cameras', () => {
  const bounds = sphericalReliefBounds(patch);
  for (const [yaw, pitch, offset] of [[0, 0, 0], [.71, -.43, 1.7e7], [2.3, .81, -2.1e7]]) {
    const camera = cameraFor(bounds, yaw, pitch, offset);
    for (const [metres, extra] of [[0, 0], [37, 0], [11, 23], [.001, .002]]) {
      const result = checkDisplacements(bounds, camera, metres, extra);
      const wide = projectReliefLodError({ bounds, camera: { ...camera, width: 3840 }, error: { ...identity, metres }, extraErrorM: extra });
      assert.equal(wide.pixelErrorBound, result.pixelErrorBound, 'vertical FOV and square pixels: width does not change focal length');
    }
    const perturbed = { ...camera, right: scale(camera.right, 1 + 1e-8),
      up: add(camera.up, scale(camera.right, 1e-8)) };
    checkDisplacements(bounds, perturbed, 17, 9);
  }
});

test('near-plane rejection covers the whole AABB and displacement envelope, not its centre', () => {
  const bounds = sphericalReliefBounds({ ...patch, south: -1, north: 1, west: -1, longitudeSpan: 2 });
  const basis = { right: vec(1, 0, 0), up: vec(0, 1, 0), forward: vec(0, 0, 1) };
  const base = { ...cameraFor(bounds), ...basis, near: 1 };
  for (const clearance of [-10, 0, 1, 2, 10]) {
    const camera = { ...base, position: vec(0, 0, bounds.min.z - clearance) };
    const result = projectReliefLodError({ bounds, camera, error: { ...identity, metres: 10 } });
    assert.equal(result.kind, 'unbounded');
    assert.equal(result.pixelErrorBound, Infinity);
    assert.equal(result.reason, 'near-plane');
    assert.equal(result.runtimeAdmitted, false);
  }
  checkDisplacements(bounds, { ...base, position: vec(0, 0, bounds.min.z - 40) }, 10, 7);
});

test('centimetre camera-relative depths retain F64 precision at planetary coordinates', () => {
  const bounds = sphericalReliefBounds({ ...patch, south: 0, north: 0, west: 0,
    longitudeSpan: 0, heightMin: 0, heightMax: 0 });
  const camera = { ...cameraFor(bounds), right: vec(1, 0, 0), up: vec(0, 1, 0), forward: vec(0, 0, 1),
    position: vec(.003, -.002, patch.radius - .01), near: .001 };
  const result = checkDisplacements(bounds, camera, .0001, .00005);
  assert.ok(result.minDepthM > .009 && result.minDepthM < .011);
  assert.ok(result.pixelErrorBound > 1, 'submillimetre displacement is visible at centimetre depth');
});

test('front-facing point bound is useful, and portrait/wide FOV projections remain covered', () => {
  const bounds = sphericalReliefBounds({ ...patch, south: 0, north: 0, west: 0,
    longitudeSpan: 0, heightMin: 0, heightMax: 0 });
  const camera = { ...cameraFor(bounds), right: vec(1, 0, 0), up: vec(0, 1, 0), forward: vec(0, 0, 1),
    position: vec(0, 0, patch.radius - 1000) };
  const result = checkDisplacements(bounds, camera, 1);
  const origin = bodyPoint(patch, 0, 0, 0);
  const p = project(origin, camera), q = project(add(origin, camera.right), camera);
  const observed = Math.hypot(p[0] - q[0], p[1] - q[1]);
  assert.ok(result.pixelErrorBound >= observed);
  assert.ok(result.pixelErrorBound < observed * 1.01, 'front-facing fixture must not have a vacuous bound');
  checkDisplacements(bounds, { ...camera, width: 720, height: 1440, fovYDeg: 120 }, 1, .25);
  checkDisplacements(bounds, { ...camera, width: 2560, height: 720, fovYDeg: 25 }, 1, .25);
});

test('frame and source generation mismatches fail closed without runtime admission', () => {
  const bounds = sphericalReliefBounds(patch), camera = cameraFor(bounds), error = { ...identity, metres: 1 };
  for (const [change, reason] of [
    [{ camera: { ...camera, frameId: 'earth-inertial' } }, 'frame-mismatch'],
    [{ error: { ...error, sourceKey: 'other-dem' } }, 'source-mismatch'],
    [{ error: { ...error, generation: 'b'.repeat(64) } }, 'source-mismatch']]) {
    const result = projectReliefLodError({ bounds, camera, error, ...change });
    assert.equal(result.kind, 'unbounded'); assert.equal(result.pixelErrorBound, Infinity);
    assert.equal(result.reason, reason); assert.equal(result.runtimeAdmitted, false);
  }
});

test('invalid geography, identities and finite projection configuration throw', () => {
  for (const change of [{ south: -91 }, { north: 91 }, { south: 12, north: 11 },
    { longitudeSpan: -1 }, { longitudeSpan: 361 }, { radius: 0 },
    { heightMin: 9000 }, { heightMin: -patch.radius }, { generation: 'bad' }, { frameId: '' }, { sourceKey: '' }]) {
    assert.throws(() => sphericalReliefBounds({ ...patch, ...change }));
  }
  for (const key of ['radius', 'south', 'north', 'west', 'longitudeSpan', 'heightMin', 'heightMax']) {
    for (const value of [NaN, Infinity, -Infinity, undefined, null, '1']) {
      assert.throws(() => sphericalReliefBounds({ ...patch, [key]: value }), `${key}=${value}`);
    }
  }
  const bounds = sphericalReliefBounds(patch), camera = cameraFor(bounds), error = { ...identity, metres: 1 };
  for (const change of [{ width: 0 }, { height: -1 }, { fovYDeg: 0 }, { fovYDeg: 180 }, { near: 0 },
    { forward: vec(0, 0, 0) }, { right: camera.up }]) {
    assert.throws(() => projectReliefLodError({ bounds, camera: { ...camera, ...change }, error }));
  }
  for (const key of ['width', 'height', 'fovYDeg', 'near']) for (const value of [NaN, Infinity, null, '1']) {
    assert.throws(() => projectReliefLodError({ bounds, camera: { ...camera, [key]: value }, error }));
  }
  for (const key of ['position', 'forward', 'right', 'up']) for (const axis of axes) {
    assert.throws(() => projectReliefLodError({ bounds,
      camera: { ...camera, [key]: { ...camera[key], [axis]: NaN } }, error }));
  }
  for (const value of [-1, NaN, Infinity, null, '1']) {
    assert.throws(() => projectReliefLodError({ bounds, camera, error: { ...error, metres: value } }));
    assert.throws(() => projectReliefLodError({ bounds, camera, error, extraErrorM: value }));
  }
});
