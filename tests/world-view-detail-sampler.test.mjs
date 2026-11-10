import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function world() {
  const context = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), context);
  return context.window.EngineWorld;
}

function fixture() {
  const api = world();
  const position = { x: 0, y: 0, z: 6371100 };
  const basis = { forward: { x: 0, y: 0, z: -1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } };
  const body = { center: { x: 0, y: 0, z: 0 }, radius: 6371000 };
  let rayCalls = 0;
  const query = (origin, direction) => { rayCalls++; return (6371000 - origin.z) / direction.z; };
  const options = { timeMs: 0, fovDegrees: 60, aspect: 1.5, surfaceRayQuery: query };
  const sampler = api.createSurfaceViewDetailSampler();
  return { api, position, basis, body, options, sampler,
    sample: () => sampler.sample(position, basis, body, options),
    rayCalls: () => rayCalls,
    exact: () => api.surfaceViewDetailInterest(position, basis, body,
      { ...options, surfaceRayQuery: options.surfaceRayQuery === query
        ? (origin, direction) => (6371000 - origin.z) / direction.z : options.surfaceRayQuery }) };
}

for (const moving of [false, true]) {
  test(`100 Hz ${moving ? 'small moving' : 'repeated'} camera uses ten fifteen-ray queries per second`, () => {
    const f = fixture();
    let lastValue, freshTime = -Infinity, refreshes = 0;
    for (let frame = 0; frame < 300; frame++) {
      f.options.timeMs = frame * 10;
      if (moving) f.position.x = frame * .001;
      const before = f.rayCalls();
      const value = f.sample();
      if (f.rayCalls() !== before) {
        assert.equal(f.rayCalls() - before, 15);
        assert.notEqual(value, lastValue);
        assert.deepEqual(value, f.exact());
        freshTime = f.options.timeMs;
        refreshes++;
      } else {
        assert.equal(value, lastValue);
      }
      assert.ok(value, 'a valid area hint is required, not a cached null');
      assert.ok(f.options.timeMs - freshTime < 100, 'IO hint age must stay below 100 ms');
      assert.equal(refreshes, Math.floor(frame / 10) + 1);
      lastValue = value;
    }
    assert.equal(refreshes, 30);
    assert.equal(f.rayCalls(), 30 * 15);
    assert.deepEqual({ ...f.sampler.stats() }, { requests: 300, queries: 30, reused: 270, intervalMs: 100 });
  });
}

test('slow rotation and unit-length roundoff retain the IO sampling cadence', () => {
  const f=fixture();
  for(let i=0;i<300;i++){
    const angle=i*.0001,c=Math.cos(angle),s=Math.sin(angle);
    const roundoff=1+((i%3)-1)*Number.EPSILON;
    f.basis.forward={x:s*roundoff,y:0,z:-c*roundoff};
    f.basis.right={x:c,y:0,z:s};f.options.timeMs=i*10;
    f.sample();assert.equal(f.sampler.stats().queries,Math.floor(i/10)+1);
  }
  assert.equal(f.rayCalls(),450);
});

test('meaningful small projection scale changes still invalidate immediately', () => {
  const f=fixture();f.sample();
  f.basis.right.x*=1+1e-8;f.options.timeMs=1;f.sample();
  assert.equal(f.sampler.stats().queries,2);
});

test('100 ms boundary refreshes without a sliding cache deadline', () => {
  const f = fixture(), first = f.sample();
  for (const time of [1, 50, 99.999]) {
    f.options.timeMs = time;
    assert.equal(f.sample(), first);
  }
  f.options.timeMs = 100;
  const next = f.sample();
  assert.notEqual(next, first);
  assert.deepEqual(next, f.exact());
  assert.equal(f.sampler.stats().queries, 2);
});

const invalidations = {
  'packet query replacement': f => { f.options.surfaceRayQuery = (origin, direction) => (6371000 - origin.z) / direction.z; },
  'query removed': f => { delete f.options.surfaceRayQuery; },
  FOV: f => { f.options.fovDegrees++; },
  aspect: f => { f.options.aspect += .1; },
  'body center': f => { f.body.center.x++; },
  'reference radius': f => { f.body.radius++; },
  'reference ellipsoid': f => { f.body.geodeticModel = 'wgs84'; },
  'forward basis scale': f => { f.basis.forward.z *= 2; },
  'right basis scale': f => { f.basis.right.x *= 2; },
  'up basis scale': f => { f.basis.up.y *= 2; },
  'camera jump': f => { f.position.x += 11; },
  'nine degree yaw': f => {
    const a = 9 * Math.PI / 180;
    f.basis.forward = { x: Math.sin(a), y: 0, z: -Math.cos(a) };
    f.basis.right = { x: Math.cos(a), y: 0, z: Math.sin(a) };
  },
  'nine degree roll': f => {
    const a = 9 * Math.PI / 180;
    f.basis.right = { x: Math.cos(a), y: Math.sin(a), z: 0 };
    f.basis.up = { x: -Math.sin(a), y: Math.cos(a), z: 0 };
  },
};
for (const [name, mutate] of Object.entries(invalidations)) {
  test(`${name} invalidates immediately before the next timer tick`, () => {
    const f = fixture(), first = f.sample();
    f.options.timeMs = 1;
    mutate(f);
    const next = f.sample();
    assert.notEqual(next, first);
    assert.equal(f.sampler.stats().queries, 2);
    assert.deepEqual(next, f.exact());
    assert.equal(f.sample(), next);
  });
}

test('equivalent object replacements reuse the cache and cached hints are deeply frozen', () => {
  const f = fixture(), first = f.sample();
  const next = f.sampler.sample({ ...f.position }, structuredClone(f.basis), structuredClone(f.body), { ...f.options, timeMs: 1 });
  assert.equal(next, first);
  assert.equal(f.rayCalls(), 15);
  for (const value of [first, first.bounds, first.interest]) assert.equal(Object.isFrozen(value), true);
  assert.throws(() => { first.bounds.latMin = 0; }, /read only|Cannot assign/);
});

test('backwards clock and reset force fresh queries while retaining lifetime counters', () => {
  const f = fixture();
  f.options.timeMs = 200;
  const first = f.sample();
  f.options.timeMs = 199;
  const second = f.sample();
  assert.notEqual(second, first);
  assert.equal(f.sample(), second);
  f.sampler.reset();
  const third = f.sample();
  assert.notEqual(third, second);
  assert.deepEqual(third, f.exact());
  assert.deepEqual({ ...f.sampler.stats() }, { requests: 4, queries: 3, reused: 1, intervalMs: 100 });
});

test('null misses are cached until expiry, query replacement or reset', () => {
  const f = fixture();
  let calls = 0;
  f.options.surfaceRayQuery = () => { calls++; return null; };
  assert.equal(f.sample(), null);
  assert.equal(calls, 15);
  f.options.timeMs = 99;
  assert.equal(f.sample(), null);
  assert.equal(calls, 15);
  f.options.timeMs = 100;
  assert.equal(f.sample(), null);
  assert.equal(calls, 30);
  f.sampler.reset();
  assert.equal(f.sample(), null);
  assert.equal(calls, 45);
  f.options.surfaceRayQuery = (origin, direction) => (6371000 - origin.z) / direction.z;
  assert.ok(f.sample());
  assert.equal(f.sampler.stats().queries, 4);
});

test('invalid interval settings are rejected and custom intervals are respected', () => {
  const api = world();
  for (const intervalMs of [0, -1, 1001, NaN, Infinity, '100']) {
    assert.throws(() => api.createSurfaceViewDetailSampler({ intervalMs }), /view sampling interval/);
  }
  const f = fixture(), sampler = api.createSurfaceViewDetailSampler({ intervalMs: 25 });
  const sample = timeMs => sampler.sample(f.position, f.basis, f.body, { ...f.options, timeMs });
  const first = sample(0);
  assert.equal(sample(24), first);
  assert.notEqual(sample(25), first);
});

const invalidInputs = [
  ...[NaN, Infinity, -Infinity, undefined, '1'].map(value => f => { f.options.timeMs = value; }),
  ...[0, 179, NaN, Infinity].map(value => f => { f.options.fovDegrees = value; }),
  ...[0, -1, NaN, Infinity].map(value => f => { f.options.aspect = value; }),
  ...[null, 1, {}].map(value => f => { f.options.surfaceRayQuery = value; }),
  ...['forward', 'right', 'up'].flatMap(name => [
    f => { f.basis[name] = { x: 0, y: 0, z: 0 }; },
    f => { f.basis[name].x = NaN; },
    f => { f.basis[name] = null; },
  ]),
  f => { f.basis.up = { ...f.basis.right }; },
  f => { f.basis.forward = { x: Number.MAX_VALUE, y: Number.MAX_VALUE, z: Number.MAX_VALUE }; },
  f => { f.position.z = Infinity; },
  f => { f.body.center.x = NaN; },
  f => { f.body.radius = 0; },
];
test('invalid basis/time/projection/query inputs are rejected even on an otherwise reusable cache', () => {
  for (const mutate of invalidInputs) {
    const f = fixture();
    f.sample();
    const before = f.rayCalls();
    mutate(f);
    assert.throws(() => f.sample(), /view sampling|view footprint basis|surface ray query|radius/);
    assert.equal(f.rayCalls(), before);
    assert.equal(f.sampler.stats().requests, 1);
  }
});

test('invalid query distances fail fresh queries without poisoning the previous cache', () => {
  for (const distance of [-1, NaN, Infinity]) {
    const f = fixture(), first = f.sample(), originalQuery = f.options.surfaceRayQuery;
    f.options.surfaceRayQuery = () => distance;
    assert.throws(() => f.sample(), /surface ray query distance/);
    f.options.surfaceRayQuery = originalQuery;
    assert.equal(f.sample(), first);
    assert.deepEqual({ ...f.sampler.stats() }, { requests: 3, queries: 2, reused: 1, intervalMs: 100 });
  }
});
