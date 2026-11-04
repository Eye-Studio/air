import test from 'node:test';
import assert from 'node:assert/strict';
import { sphericalReliefBounds, classifyReliefPatch } from '../engine/terrain/relief-lod-projection.mjs';

const identity = { frameId: 'frustum-body', sourceKey: 'independent-frustum-dem', generation: 'f'.repeat(64) };
const base = { ...identity, radius: 6371000, south: -1, north: 1, west: -1,
  longitudeSpan: 2, heightMin: -120, heightMax: 900 };
const v = (x, y, z) => ({ x, y, z });
const add = (a, b) => v(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a, s) => v(a.x * s, a.y * s, a.z * s);
const sub = (a, b) => add(a, mul(b, -1));
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const rad = degrees => degrees * Math.PI / 180;

function point(domain, lat, lon, height) {
  const r = domain.radius + height, phi = rad(lat), lambda = rad(lon);
  return v(r * Math.cos(phi) * Math.sin(lambda), r * Math.sin(phi),
    r * Math.cos(phi) * Math.cos(lambda));
}

function camera(target, relative = v(0, 0, 2e7), yaw = 0, pitch = 0, roll = 0) {
  const rotate = p => {
    const x = p.x * Math.cos(roll) - p.y * Math.sin(roll);
    const y = p.x * Math.sin(roll) + p.y * Math.cos(roll);
    const yy = y * Math.cos(pitch) - p.z * Math.sin(pitch);
    const z = y * Math.sin(pitch) + p.z * Math.cos(pitch);
    return v(x * Math.cos(yaw) + z * Math.sin(yaw), yy,
      -x * Math.sin(yaw) + z * Math.cos(yaw));
  };
  return { frameId: identity.frameId, right: rotate(v(1, 0, 0)), up: rotate(v(0, 1, 0)),
    forward: rotate(v(0, 0, 1)), position: sub(target, rotate(relative)),
    width: 1080, height: 1080, fovYDeg: 90, near: 1 };
}

function classify(bounds, view, extraErrorM = 0) {
  const result = classifyReliefPatch({ bounds, camera: view, extraErrorM });
  assert.ok(Object.isFrozen(result));
  assert.equal(result.runtimeAdmitted, false);
  assert.ok(['outside', 'intersecting', 'unknown'].includes(result.kind));
  assert.equal(typeof result.reason, 'string');
  assert.ok(result.reason.length > 0);
  return result;
}

// Independent camera-space perspective tests; no production support/extrema calls.
function margins(p, view) {
  const d = sub(p, view.position), z = dot(d, view.forward);
  const x = dot(d, view.right), y = dot(d, view.up);
  const ty = Math.tan(rad(view.fovYDeg) / 2), tx = ty * view.width / view.height;
  return [z - view.near, z * tx + x, z * tx - x, z * ty + y, z * ty - y];
}

function projectedInside(p, view) {
  const d = sub(p, view.position), z = dot(d, view.forward);
  if (z < view.near) return false;
  const focal = view.height / (2 * Math.tan(rad(view.fovYDeg) / 2));
  const x = view.width / 2 + focal * dot(d, view.right) / z;
  const y = view.height / 2 - focal * dot(d, view.up) / z;
  return x >= 0 && x <= view.width && y >= 0 && y <= view.height;
}

const directions = [v(0, 0, 0), v(1, 0, 0), v(-1, 0, 0), v(0, 1, 0),
  v(0, -1, 0), v(0, 0, 1), v(0, 0, -1),
  ...Array.from({ length: 24 }, (_, i) => {
    const y = 1 - 2 * (i + .5) / 24, a = i * Math.PI * (3 - Math.sqrt(5));
    return v(Math.sqrt(1 - y * y) * Math.cos(a), y, Math.sqrt(1 - y * y) * Math.sin(a));
  })];

function denseCheck(domain, view, extra = 0) {
  const result = classify(sphericalReliefBounds(domain), view, extra);
  assert.notEqual(result.kind, 'unknown', 'supported owned domain must be classified');
  const maximum = Array(5).fill(-Infinity);
  let inside = 0;
  for (let j = 0; j <= 24; j++) for (let i = 0; i <= 48; i++) for (const t of [0, .37, 1]) {
    const p = point(domain, domain.south + (domain.north - domain.south) * j / 24,
      domain.west + domain.longitudeSpan * i / 48,
      domain.heightMin + (domain.heightMax - domain.heightMin) * t);
    for (const direction of extra ? directions : [v(0, 0, 0)]) {
      const q = add(p, mul(direction, extra)), m = margins(q, view);
      for (let k = 0; k < 5; k++) maximum[k] = Math.max(maximum[k], m[k]);
      if (projectedInside(q, view)) inside++;
    }
  }
  if (inside) assert.notEqual(result.kind, 'outside', `${inside} independently projected points are visible`);
  if (result.kind === 'outside') assert.ok(maximum.some(value => value < 0),
    `no single halfspace excludes all sampled points: ${maximum}`);
  return { result, inside };
}

test('dense polar, dateline, wide and full-sphere projection/envelope checks', () => {
  for (const region of [
    {}, { south: 70, north: 90, west: 171, longitudeSpan: 49 },
    { south: -90, north: -67, west: -240, longitudeSpan: 290 },
    { south: -4, north: 7, west: 179.7, longitudeSpan: .9 },
    { south: -42, north: 58, west: -111, longitudeSpan: 240 },
    { south: -90, north: 90, west: 17, longitudeSpan: 360 },
    { south: 90, north: 90, west: 73, longitudeSpan: 360 },
  ]) {
    const domain = { ...base, ...region };
    const target = point(domain, (domain.south + domain.north) / 2,
      domain.west + domain.longitudeSpan / 2, 0);
    for (const [yaw, pitch, roll, offset] of [[0, 0, 0, 0], [.71, -.43, .37, .8], [2.3, .81, 1.13, -1.2]]) {
      const view = camera(target, v(offset * 2e7, 0, 2e7), yaw, pitch, roll);
      const { inside } = denseCheck(domain, view, 317);
      if (offset === 0) assert.ok(inside > 0, 'visible fixture must exercise the no-false-cull assertion');
    }
  }
});

test('whole patches truly outside each side and behind the near plane are culled', () => {
  const domain = { ...base, south: -.001, north: .001, west: -.001,
    longitudeSpan: .002, heightMin: -1, heightMax: 1 };
  const target = point(domain, 0, 0, 0);
  for (const relative of [v(-4000, 0, 1000), v(4000, 0, 1000),
    v(0, -4000, 1000), v(0, 4000, 1000), v(0, 0, -1000)]) {
    for (const angles of [[0, 0, 0], [.71, -.43, .37]]) {
      const { result, inside } = denseCheck(domain, camera(target, relative, ...angles), 7);
      assert.equal(inside, 0);
      assert.equal(result.kind, 'outside');
    }
  }
});

test('boundary grazing and extra-error balls cannot be discarded on any of five planes', () => {
  const domain = { ...base, south: 0, north: 0, west: 0, longitudeSpan: 0,
    heightMin: 0, heightMax: 0 };
  const bounds = sphericalReliefBounds(domain), target = point(domain, 0, 0, 0);
  const template = camera(target), ty = Math.tan(rad(template.fovYDeg) / 2);
  for (const axis of ['left', 'right', 'top', 'bottom', 'near']) {
    for (const extra of [0, .25, 10]) {
      const side = 100 * ty + extra * Math.hypot(1, ty);
      const relative = axis === 'near' ? v(0, 0, template.near - extra)
        : axis === 'left' ? v(-side, 0, 100) : axis === 'right' ? v(side, 0, 100)
          : axis === 'top' ? v(0, side, 100) : v(0, -side, 100);
      assert.equal(classify(bounds, camera(target, relative), extra).kind, 'intersecting', `${axis}, extra=${extra}`);
      const outward = axis === 'near' ? v(0, 0, -.01)
        : axis === 'left' ? v(-.01, 0, 0) : axis === 'right' ? v(.01, 0, 0)
          : axis === 'top' ? v(0, .01, 0) : v(0, -.01, 0);
      assert.equal(classify(bounds, camera(target, add(relative, outward)), extra).kind, 'outside');
    }
  }
  const justOutside = camera(target, v(100 * ty + .1, 0, 100));
  assert.equal(classify(bounds, justOutside).kind, 'outside');
  assert.equal(classify(bounds, justOutside, .25).kind, 'intersecting');
  assert.ok(projectedInside(add(target, v(-.25, 0, 0)), justOutside));
});

test('no far-plane, horizon, occlusion or centre-only exclusion is authorized', () => {
  const domain = { ...base, south: -90, north: 90, west: 0, longitudeSpan: 360 };
  const bounds = sphericalReliefBounds(domain);
  assert.equal(classify(bounds, camera(v(0, 0, 0), v(0, 0, 0))).kind, 'intersecting');
  const p = { ...base, south: 0, north: 0, west: 0, longitudeSpan: 0, heightMin: 0, heightMax: 0 };
  const target = point(p, 0, 0, 0);
  assert.equal(classify(sphericalReliefBounds(p), { ...camera(target, v(0, 0, 1e15)), far: 10 }).kind, 'intersecting');
  const view = camera(target, v(0, 0, .01));
  view.near = .001;
  assert.equal(classify(sphericalReliefBounds(p), view, .0001).kind, 'intersecting');
});

test('unowned clones, incompatible frames and projection models return unknown', () => {
  const bounds = sphericalReliefBounds(base), view = camera(v(0, 0, 0));
  for (const clone of [{ ...bounds }, structuredClone(bounds), JSON.parse(JSON.stringify(bounds)),
    Object.freeze({ ...bounds }), Object.create(bounds)]) {
    assert.equal(classify(clone, view).kind, 'unknown');
  }
  for (const changed of [{ frameId: 'inertial' }, { projectionModel: 'orthographic' },
    { projectionModel: 'fisheye' }, { projectionModel: 'unknown-perspective-layout' }]) {
    assert.equal(classify(bounds, { ...view, ...changed }).kind, 'unknown');
  }
});

test('invalid numerics and degenerate bases cannot produce a culling certificate', () => {
  const bounds = sphericalReliefBounds(base), view = camera(v(0, 0, 0));
  const failClosed = fn => {
    let result;
    try { result = fn(); } catch (error) {
      assert.ok(error instanceof TypeError || error instanceof RangeError);
      return;
    }
    assert.equal(result.kind, 'unknown');
  };
  for (const key of ['width', 'height', 'fovYDeg', 'near']) {
    for (const value of [NaN, Infinity, -Infinity, null, '1', 0]) {
      failClosed(() => classify(bounds, { ...view, [key]: value }));
    }
  }
  for (const key of ['position', 'forward', 'right', 'up']) for (const axis of ['x', 'y', 'z']) {
    failClosed(() => classify(bounds, { ...view, [key]: { ...view[key], [axis]: NaN } }));
  }
  for (const change of [{ forward: v(0, 0, 0) }, { right: view.up }, { fovYDeg: 180 }]) {
    failClosed(() => classify(bounds, { ...view, ...change }));
  }
  for (const extra of [-1, NaN, Infinity, null, '1']) failClosed(() => classify(bounds, view, extra));
  for (const change of [{ width: Number.MAX_VALUE, height: Number.MIN_VALUE }]) {
    failClosed(() => classify(bounds, { ...view, ...change }));
  }
  assert.notEqual(classify(bounds, { ...view, fovYDeg: Number.MIN_VALUE }).kind, 'outside',
    'an axis-crossing patch remains potentially visible even when the FOV tangent underflows');
});

test('accepted near-orthonormal bases retain conservative physical envelope support', () => {
  const domain = { ...base, south: -.1, north: .1, west: -.1, longitudeSpan: .2 };
  const target = point(domain, 0, 0, 0), view = camera(target, v(2e5, 0, 2e5), .71, -.43, .37);
  view.right = mul(view.right, 1 + 2e-6);
  view.up = add(view.up, mul(view.right, -2e-6));
  view.forward = mul(view.forward, 1 - 1e-6);
  denseCheck(domain, view, 1234);
});
