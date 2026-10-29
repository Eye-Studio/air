import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefViewRayQuery } from '../engine/terrain/relief-view-query.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const radius = 6371000;
const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), scope);
const world = scope.window.EngineWorld, body = { radius, center: { x: 0, y: 0, z: 0 } };
const flat = height => {
  const relief = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(height)));
  return { radius, relief, packet: relief.gpuPacket(radius) };
};
const near = (a, b, epsilon = .051) => assert.ok(Math.abs(a - b) <= epsilon, `${a} != ${b}`);
const normalized = v => {
  const length = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / length, y: v.y / length, z: v.z / length };
};

test('actual radial sampler selects elevated and negative terrain, not reference datum', () => {
  for (const height of [2434, -400]) {
    const query = createReliefViewRayQuery(flat(height));
    const eye = { x: 0, y: 0, z: radius + height + 300 };
    const hit = world.surfaceViewInterest(eye, { x: 0, y: 0, z: -1 }, body, query);
    assert.equal(hit.target, 'surface'); near(hit.distance, 300);
    assert.ok(query.stats().samples <= 4, 'nadir is not penalized by unrelated slopes');
  }
});

test('oblique terrain query agrees with independently specified elevated endpoint', () => {
  const query = createReliefViewRayQuery(flat(2434));
  const eye = world.latLonToWorld({ lat: 46.5, lon: 9.5, height: 4500 }, body);
  const target = world.latLonToWorld({ lat: 46.502, lon: 9.505, height: 2434 }, body);
  const direction = { x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z };
  const hit = world.surfaceViewInterest(eye, direction, body, query);
  near(hit.distance, Math.hypot(direction.x, direction.y, direction.z));
  near(hit.lat, 46.502, 1e-6); near(hit.lon, 9.505, 1e-6);
});

test('bounded cache reuses exact rays only; submeter movement is never bucketed', () => {
  const query = createReliefViewRayQuery(flat(2434));
  const origin = { x: 0, y: 0, z: radius + 2500 }, direction = { x: 0, y: 0, z: -1 };
  const first = query(origin, direction), sampled = query.stats().samples;
  for (let i = 0; i < 100; i++) assert.equal(query(origin, direction), first);
  assert.equal(query.stats().samples, sampled); assert.equal(query.stats().memoHits, 100);
  near(query({ ...origin, z: origin.z + .2 }, direction), first + .2, .001);
  assert.ok(query.stats().samples > sampled);
  for (let i = 0; i < 40; i++) query({ ...origin, x: i }, direction);
  assert.equal(query.stats().resident, 16);
});

test('near-surface footprint scales with real clearance, including translated worlds', () => {
  const query = createReliefViewRayQuery(flat(2434));
  for (const center of [{ x: 0, y: 0, z: 0 }, { x: 1e12, y: -1e12, z: 1e12 }]) {
    const b = { ...body, center }, frame = world.geographicFrame({ lat: 46.5, lon: 9.5, height: 2734 }, b);
    const basis = { forward: { x: -frame.up.x, y: -frame.up.y, z: -frame.up.z }, right: frame.east, up: frame.north };
    const options = { fovDegrees: 60, aspect: 1.3 };
    const coarse = world.surfaceViewFootprint(frame.origin, basis, b, options);
    const actual = world.surfaceViewFootprint(frame.origin, basis, b, { ...options, surfaceRayQuery: query });
    assert.ok(actual);
    const ratio = (actual.latMax - actual.latMin) / (coarse.latMax - coarse.latMin);
    assert.ok(ratio > .10 && ratio < .12, `300m clearance, not 2734m: ${ratio}`);
  }
});

test('published terrain supports lower-frustum detail with a certified sky centre', () => {
  const query = createReliefViewRayQuery(flat(2434));
  const position = { x: 0, y: 0, z: radius + 2464 };
  const basis = { forward: { x: 0, y: 1, z: 0 }, right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 0, z: 1 } };
  assert.equal(query(position, basis.forward), null);
  const bounds = world.surfaceViewFootprint(position, basis, body,
    { fovDegrees: 80, aspect: 1.5, surfaceRayQuery: query });
  assert.ok(bounds);
  assert.ok(bounds.latMin > 0 && bounds.latMax < .01);
  assert.ok(bounds.lonMin < 0 && bounds.lonMax > 0);
  assert.ok(query.stats().resident <= 16);
});

test('sky/underground/limited traces never pick far-side exits; distant views keep analytic policy', () => {
  const query = createReliefViewRayQuery(flat(2434));
  assert.equal(query({ x: 0, y: 0, z: radius + 2500 }, { x: 0, y: 0, z: 1 }), null);
  assert.equal(query({ x: 0, y: 0, z: radius + 2000 }, { x: 0, y: 0, z: -1 }), null);
  assert.equal(query({ x: 0, y: 0, z: radius + 200000 }, { x: 0, y: 0, z: -1 }), undefined);
  const oneStep = createReliefViewRayQuery({ ...flat(2434), maxSteps: 1 });
  assert.equal(oneStep({ x: 0, y: 0, z: radius + 2500 }, normalized({ x: .3, y: 0, z: -1 })), null);
  assert.equal(oneStep.stats().unresolved, 1);
});

test('the finite query endpoint is reached exactly rather than approached asymptotically', () => {
  const field = flat(0);
  field.packet[5] = 1000;
  const query = createReliefViewRayQuery({ ...field, maxDistance: 800 });
  assert.equal(query({ x: 0, y: 0, z: radius + 500 }, normalized({ x: .9, y: 0, z: -.435 })), null);
  assert.equal(query.stats().unresolved, 0);
  assert.ok(query.stats().samples <= 3);
});

test('wide terrain footprint keeps photographic demand under a conservative slope bound', () => {
  const field = flat(6000);
  // A published regional bound covers steep terrain outside the sampled rays.
  field.packet[4] = -1000; field.packet[5] = 9000; field.packet[6] = 12;
  const frame = world.geographicFrame({ lat: 27.9881, lon: 86.925, height: 12000 }, body);
  const basis = { forward: { x: -frame.up.x, y: -frame.up.y, z: -frame.up.z },
    right: frame.east, up: frame.north };
  const options = { fovDegrees: 120, aspect: 1.3 };
  const old = createReliefViewRayQuery({ ...field, maxSteps: 192 });
  assert.ok(world.surfaceViewFootprint(frame.origin, basis, body,
    { ...options, surfaceRayQuery: old }), 'unfinished rays do not discard valid near terrain');
  assert.ok(old.stats().unresolved > 0);
  const query = createReliefViewRayQuery(field);
  const bounds = world.surfaceViewFootprint(frame.origin, basis, body,
    { ...options, surfaceRayQuery: query });
  assert.ok(bounds, 'one unfinished corner must not disable the whole photo layer');
  const analytic = world.surfaceViewFootprint(frame.origin, basis,
    { ...body, radius: radius + 6000 }, options);
  for (const key of ['latMin', 'latMax', 'lonMin', 'lonMax']) near(bounds[key], analytic[key], 1e-6);
  assert.equal(query.stats().unresolved, 0);
  assert.ok(query.stats().samples <= 15 * 256);
  const sampled = query.stats().samples;
  world.surfaceViewFootprint(frame.origin, basis, body, { ...options, surfaceRayQuery: query });
  assert.equal(query.stats().samples, sampled, 'unchanged views reuse exact rays');
});

test('nonflat first root is safe under a certified global slope bound', () => {
  const packet = new Float32Array(16);
  packet.set([1, 1, 16, 8, -100, 1100, 3]);
  const relief = { verticalCrs: 3855, sampleHeight: (lat, lon) => 500 + 500 * Math.cos(lon * Math.PI / 180 * 1000) };
  const query = createReliefViewRayQuery({ radius, relief, packet });
  const ro = { x: -300, y: 0, z: radius + 1500 }, rd = normalized({ x: .5, y: 0, z: -1 });
  const hit = query(ro, rd);
  assert.ok(hit > 0);
  const residual = t => {
    const x = ro.x + rd.x * t, z = ro.z + rd.z * t;
    return Math.hypot(x, z) - radius - relief.sampleHeight(0, Math.atan2(x, z) * 180 / Math.PI);
  };
  assert.ok(Math.abs(residual(hit)) <= .051);
  for (let t = 0; t < hit - .2; t += .1) assert.ok(residual(t) > 0, 'no earlier root skipped');
});

test('invalid published field, budgets, directions and bounds are explicit errors', () => {
  assert.throws(() => createReliefViewRayQuery({ ...flat(0), maxSteps: 257 }), /budget/);
  assert.throws(() => createReliefViewRayQuery({ ...flat(0), relief: {} }), /field/);
  const query = createReliefViewRayQuery(flat(0));
  assert.throws(() => query({ x: NaN, y: 0, z: radius }, { x: 0, y: 0, z: -1 }), /ray/);
  assert.throws(() => query({ x: 0, y: 0, z: radius }, { x: 0, y: 0, z: -2 }), /Normalized/);
  const invalid = createReliefViewRayQuery({ ...flat(0), relief: { verticalCrs: 3855, sampleHeight: () => 100 } });
  assert.throws(() => invalid({ x: 0, y: 0, z: radius + 10 }, { x: 0, y: 0, z: -1 }), /bounds/);
});
