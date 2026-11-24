import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetImagery } from '../env/browser/planet-imagery.mjs';
import { imageryWindowAt, imageryWindowCovers } from '../engine/world/planet-imagery-window.mjs';

/** z7 step = 180/128. Lon window index flips when col - 0.5 crosses an integer. */
const ZOOM = 7;
const STEP = 180 / (2 ** ZOOM);
const LON_BOUNDARY = -180 + (128 + 0.5) * STEP; // 0.703125°
const LAT = 23;
const HEIGHT = 100;
const WEST = { latitude: LAT, longitude: LON_BOUNDARY - 1e-4, height: HEIGHT };
const EAST = { latitude: LAT, longitude: LON_BOUNDARY + 1e-4, height: HEIGHT };
const WEST_HOLD = { latitude: LAT, longitude: LON_BOUNDARY - 0.4, height: HEIGHT };
const EAST_HOLD = { latitude: LAT, longitude: LON_BOUNDARY + 0.4, height: HEIGHT };
const WEST_KEY = 'imagery-window/7/127/47';
const EAST_KEY = 'imagery-window/7/128/47';
const OUTSIDE_EAST = {
  latitude: LAT,
  longitude: imageryWindowAt(WEST.latitude, WEST.longitude, ZOOM).bounds.lonMax + 1e-4,
  height: HEIGHT,
};

const jpeg = new Uint8Array([255, 216, 255, 217]);

function tick() {
  return new Promise(resolve => setImmediate(resolve));
}

function spyAbortReasons() {
  const reasons = [];
  const original = AbortController.prototype.abort;
  AbortController.prototype.abort = function abort(reason) {
    reasons.push(String(reason?.message || reason || 'aborted'));
    return original.call(this, reason);
  };
  return {
    reasons,
    restore() { AbortController.prototype.abort = original; },
  };
}

function harness(options = {}) {
  const requests = [], published = [], fetchAborts = [], statuses = [];
  const host = createPlanetImagery({
    localManifest: { version: 1, tiles: {} },
    fetch: async (url, init) => {
      requests.push({ url, signal: init?.signal });
      init?.signal?.addEventListener('abort', () => {
        fetchAborts.push(String(init.signal.reason?.message || init.signal.reason || 'aborted'));
      }, { once: true });
      return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
    },
    decode: async () => ({ width: 512, height: 512, closed: 0, close() { this.closed++; } }),
    compose: async () => ({ width: 1024, height: 1024, close() {} }),
    onTile: tile => published.push(tile),
    onStatus: text => statuses.push(text),
    ...options,
  });
  return { host, requests, published, fetchAborts, statuses };
}

async function waitUntil(predicate, limit = 40) {
  for (let i = 0; i < limit; i++) {
    if (predicate()) return;
    await tick();
  }
  assert.fail('timed out waiting for host condition');
}

async function drainGates(host, gates, limit = 40) {
  for (let i = 0; i < limit && (host.stats().pending || gates.length); i++) {
    while (gates.length) gates.shift()();
    await tick();
  }
  await host.settled();
}

test('adjacent boundary poses flip without previous; sticky prior retains coverage', () => {
  const west = imageryWindowAt(WEST.latitude, WEST.longitude, ZOOM);
  const east = imageryWindowAt(EAST.latitude, EAST.longitude, ZOOM);
  assert.equal(west.key, WEST_KEY);
  assert.equal(east.key, EAST_KEY);
  assert.notEqual(west.key, east.key);
  assert.equal(imageryWindowAt(EAST.latitude, EAST.longitude, ZOOM, west), west);
  assert.ok(imageryWindowCovers(west.bounds, EAST.latitude, EAST.longitude));
  assert.equal(imageryWindowAt(OUTSIDE_EAST.latitude, OUTSIDE_EAST.longitude, ZOOM, west).key,
    imageryWindowAt(OUTSIDE_EAST.latitude, OUTSIDE_EAST.longitude, ZOOM).key);
  assert.notEqual(
    imageryWindowAt(OUTSIDE_EAST.latitude, OUTSIDE_EAST.longitude, ZOOM, west).key,
    west.key,
  );
  assert.notEqual(
    imageryWindowAt(EAST.latitude, EAST.longitude, ZOOM - 1, west).key,
    west.key,
  );
});

test('boundary settle: alternating adjacent edges keep one pending key and publish once', async () => {
  const spy = spyAbortReasons();
  const gates = [];
  try {
    const h = harness({
      fetch: (_url, init) => new Promise((resolve, reject) => {
        gates.push(() => {
          if (init?.signal?.aborted) reject(init.signal.reason || Error('aborted'));
          else resolve(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }));
        });
        init?.signal?.addEventListener('abort', () => {
          h.fetchAborts.push(String(init.signal.reason?.message || init.signal.reason || 'aborted'));
        }, { once: true });
      }),
    });

    h.host.update(WEST);
    await waitUntil(() => gates.length >= 1 || !h.host.stats().pending);
    assert.equal(h.host.stats().pending, true);

    for (let round = 0; round < 6; round++) {
      h.host.update(round % 2 === 0 ? EAST : WEST);
      assert.ok(!spy.reasons.includes('Imagery camera window changed'),
        'stable-adjacent oscillation must not abort retained window');
    }

    await drainGates(h.host, gates);
    assert.equal(h.host.stats().activeKey, WEST_KEY);
    assert.equal(h.host.stats().coverageMask, 15);
    assert.ok(h.published.some(tile => tile?.key === WEST_KEY));
    assert.equal(h.fetchAborts.length, 0);
    h.host.dispose();
  } finally {
    spy.restore();
  }
});

test('moving outside retention aborts pending and installs the new window', async () => {
  const spy = spyAbortReasons();
  const gates = [];
  try {
    const h = harness({
      fetch: (_url, init) => new Promise((resolve, reject) => {
        gates.push(() => {
          if (init?.signal?.aborted) reject(init.signal.reason || Error('aborted'));
          else resolve(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }));
        });
        init?.signal?.addEventListener('abort', () => {
          h.fetchAborts.push(String(init.signal.reason?.message || init.signal.reason || 'aborted'));
        }, { once: true });
      }),
    });

    h.host.update(WEST);
    await waitUntil(() => gates.length >= 1);
    h.host.update(OUTSIDE_EAST);
    assert.ok(spy.reasons.includes('Imagery camera window changed'));
    assert.ok(h.fetchAborts.length >= 1);

    while (gates.length) gates.shift()();
    await h.host.settled();
    assert.equal(h.published.filter(Boolean).length, 0, 'aborted west job must not publish');

    h.host.update(OUTSIDE_EAST);
    await drainGates(h.host, gates);
    const expected = imageryWindowAt(OUTSIDE_EAST.latitude, OUTSIDE_EAST.longitude, ZOOM).key;
    assert.equal(h.host.stats().activeKey, expected);
    assert.equal(h.host.stats().coverageMask, 15);
    assert.ok(!h.published.some(tile => tile?.key === WEST_KEY));
    h.host.dispose();
  } finally {
    spy.restore();
  }
});

test('antimeridian sticky retention and immediate leave across wrap', () => {
  const westDateline = imageryWindowAt(0, 179.9, ZOOM);
  assert.ok(westDateline.bounds.lonMax > 180);
  const wrappedEast = imageryWindowAt(0, -179.9, ZOOM, westDateline);
  assert.equal(wrappedEast, westDateline);
  assert.ok(imageryWindowCovers(westDateline.bounds, 0, -179.9));

  const outside = westDateline.bounds.lonMax + 0.01;
  const left = imageryWindowAt(0, outside, ZOOM, westDateline);
  assert.notEqual(left.key, westDateline.key);
  assert.equal(left.key, imageryWindowAt(0, outside, ZOOM).key);
});

test('abort/retry/dispose: no stale publish after real move, retry, or dispose', async () => {
  const spy = spyAbortReasons();
  const gates = [];
  try {
    const h = harness({
      fetch: (_url, init) => new Promise((resolve, reject) => {
        gates.push(() => {
          if (init?.signal?.aborted) reject(init.signal.reason || Error('aborted'));
          else resolve(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }));
        });
        init?.signal?.addEventListener('abort', () => {
          h.fetchAborts.push(String(init.signal.reason?.message || init.signal.reason || 'aborted'));
        }, { once: true });
      }),
    });

    h.host.update(WEST);
    await waitUntil(() => gates.length >= 1);
    assert.equal(h.host.stats().pending, true);

    // Adjacent east stays covered → no abort; leaving west.lonMax aborts.
    h.host.update(EAST);
    assert.ok(!spy.reasons.includes('Imagery camera window changed'));
    h.host.update(OUTSIDE_EAST);
    assert.ok(spy.reasons.includes('Imagery camera window changed'));

    const publishedBeforeDrain = h.published.filter(Boolean).length;
    while (gates.length) gates.shift()();
    await h.host.settled();
    assert.equal(h.published.filter(Boolean).length, publishedBeforeDrain,
      'drained aborted job publishes nothing');
    assert.equal(h.host.stats().activeKey, '');

    assert.equal(h.host.retry(), true);
    h.host.update(EAST_HOLD);
    await drainGates(h.host, gates);
    assert.equal(h.host.stats().activeKey, EAST_KEY);
    assert.equal(h.host.stats().coverageMask, 15);

    // Far teleport west of east residency leaves coverage and starts a new job.
    const farWest = { latitude: LAT, longitude: -20, height: HEIGHT };
    h.host.update(farWest);
    await waitUntil(() => gates.length >= 1);
    const beforeDispose = h.published.filter(Boolean).length;
    h.host.dispose();
    while (gates.length) gates.shift()();
    await tick();
    await tick();
    assert.equal(h.published.filter(Boolean).length, beforeDispose,
      'dispose must not allow late stale publication');
    assert.throws(() => h.host.retry(), /disposed/);
  } finally {
    spy.restore();
  }
});

test('overview clears sticky retention immediately', async () => {
  const h = harness();
  h.host.update(WEST_HOLD);
  await h.host.settled();
  assert.equal(h.host.stats().activeKey, WEST_KEY);
  h.host.update({ ...WEST_HOLD, height: 1000001 });
  await h.host.settled();
  assert.equal(h.host.stats().activeKey, '');
  assert.equal(h.host.stats().coverageMask, 0);
  h.host.update(EAST);
  await h.host.settled();
  assert.equal(h.host.stats().activeKey, EAST_KEY);
  h.host.dispose();
});
