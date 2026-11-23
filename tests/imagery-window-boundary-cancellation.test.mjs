import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetImagery } from '../env/browser/planet-imagery.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { pointReliefPlan } from '../engine/terrain/point-relief-demand.mjs';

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

const jpeg = new Uint8Array([255, 216, 255, 217]);

function tick() {
  return new Promise(resolve => setImmediate(resolve));
}

/** Capture abort reasons without changing planet-imagery policy. */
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

test('actual imageryWindowAt flips at adjacent realistic boundary poses; no plan hysteresis', () => {
  const west = imageryWindowAt(WEST.latitude, WEST.longitude, ZOOM);
  const east = imageryWindowAt(EAST.latitude, EAST.longitude, ZOOM);
  assert.equal(west.key, WEST_KEY);
  assert.equal(east.key, EAST_KEY);
  assert.notEqual(west.key, east.key);
  assert.equal(imageryWindowAt(WEST_HOLD.latitude, WEST_HOLD.longitude, ZOOM).key, west.key);
  assert.equal(imageryWindowAt(EAST_HOLD.latitude, EAST_HOLD.longitude, ZOOM).key, east.key);

  // Existing point-relief hysteresis retains a prior cell across a tiny boundary step.
  const point = pointReliefPlan(55.75, 37.62);
  assert.notEqual(pointReliefPlan(55.75001, 37.62).key, point.key);
  assert.equal(pointReliefPlan(55.75001, 37.62, point).key, point.key);
  // imageryWindowAt is pure (lat, lon, zoom) with no sticky previous-window argument.
  assert.equal(imageryWindowAt.length, 3);
});

test('alternating adjacent-boundary updates abort pending on plan.key change; no residency', async () => {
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

    const keysSeen = new Set();
    for (let round = 0; round < 4; round++) {
      const first = round % 2 === 0 ? WEST : EAST;
      const second = round % 2 === 0 ? EAST : WEST;
      keysSeen.add(imageryWindowAt(first.latitude, first.longitude, ZOOM).key);
      keysSeen.add(imageryWindowAt(second.latitude, second.longitude, ZOOM).key);

      const before = gates.length;
      h.host.update(first);
      await waitUntil(() => gates.length > before || !h.host.stats().pending);
      assert.equal(h.host.stats().pending, true);

      h.host.update(second);
      assert.ok(spy.reasons.includes('Imagery camera window changed'),
        'update aborts pendingAbort with camera-window reason when plan.key changes');
      assert.ok(h.host.stats().pending, 'aborted job remains owned until workers settle');

      while (gates.length) gates.shift()();
      await h.host.settled();
      assert.equal(h.published.length, 0, 'drained aborted job must not publish');
      assert.equal(h.host.stats().activeKey, '');
      assert.equal(h.host.stats().coverageMask, 0);
    }

    assert.deepEqual([...keysSeen].sort(), [WEST_KEY, EAST_KEY].sort());
    assert.ok(h.fetchAborts.length > 0, 'nested fetch controllers observe abort');
    h.host.dispose();
  } finally {
    spy.restore();
  }
});

test('hold after boundary cross reaches residency; interior hold does not churn', async () => {
  const spy = spyAbortReasons();
  try {
    const h = harness();
    h.host.update(WEST_HOLD);
    await h.host.settled();
    assert.equal(h.host.stats().activeKey, WEST_KEY);
    assert.equal(h.host.stats().coverageMask, 15);
    const afterWest = h.requests.length;

    for (let i = 0; i < 12; i++) {
      h.host.update({
        latitude: LAT,
        longitude: LON_BOUNDARY - 0.35 - i * 0.01,
        height: HEIGHT,
      });
    }
    await h.host.settled();
    assert.equal(h.requests.length, afterWest, 'same-window hold reuses residency');
    assert.ok(!spy.reasons.includes('Imagery camera window changed'));

    h.host.update(EAST);
    h.host.update(EAST_HOLD);
    await h.host.settled();
    assert.equal(h.host.stats().activeKey, EAST_KEY);
    assert.equal(h.host.stats().coverageMask, 15);
    assert.ok(h.published.some(tile => tile?.key === EAST_KEY));
    h.host.dispose();
  } finally {
    spy.restore();
  }
});

test('moving across boundary while pending aborts once; hold completes the new key', async () => {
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
    assert.equal(h.published.length, 0, 'gated children have not published yet');

    h.host.update(EAST_HOLD);
    assert.ok(spy.reasons.includes('Imagery camera window changed'));
    assert.ok(h.fetchAborts.length >= 1);
    assert.equal(h.host.stats().pending, true, 'abort is advisory until workers settle');

    while (gates.length) gates.shift()();
    await h.host.settled();
    // Stale job drained without installing the aborted window; host does not auto-restart.
    assert.equal(h.host.stats().pending, false);
    assert.equal(h.host.stats().activeKey, '');
    assert.equal(h.published.length, 0);

    h.host.update(EAST_HOLD);
    // Admit the held east window: release any newly attached child fetches.
    for (let i = 0; i < 40 && h.host.stats().pending; i++) {
      while (gates.length) gates.shift()();
      await tick();
    }
    await h.host.settled();
    assert.equal(h.host.stats().activeKey, EAST_KEY);
    assert.equal(h.host.stats().coverageMask, 15);
    h.host.dispose();
  } finally {
    spy.restore();
  }
});
