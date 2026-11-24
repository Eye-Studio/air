import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import annualCatalog from '../assets/world/imagery/esa-worldcover-2021/annual-v3/preparation.json' with { type: 'json' };
import { createPlanetDetailPack } from '../env/browser/planet-detail-imagery.mjs';
import { createPlanetImagery } from '../env/browser/planet-imagery.mjs';
import { createStreamedDetailPack } from '../env/browser/streamed-detail-imagery.mjs';
import {
  detailPlanCoversView,
  detailWindowCovers,
  retainPlanetDetailPlan,
} from '../engine/world/detail-imagery-plan.mjs';
import { imageryWindowAt, imageryWindowCovers } from '../engine/world/planet-imagery-window.mjs';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';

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

/** Real WorldCover/Sentinel annual-v3 planner seam: sticky NASA parent, flipping detail key. */
const DETAIL_LAT = 46.5;
const DETAIL_HEIGHT = 3000;
const DETAIL_WEST = { latitude: DETAIL_LAT, longitude: 9.0, height: DETAIL_HEIGHT };
const DETAIL_EAST = { latitude: DETAIL_LAT, longitude: 9.02, height: DETAIL_HEIGHT };
const DETAIL_HOLD = DETAIL_WEST;
const PNG = new Uint8Array([137, 80, 78, 71]);
const PNG_SHA = createHash('sha256').update(PNG).digest('hex');

function fixtureAnnualCatalog() {
  const catalog = structuredClone(annualCatalog);
  for (const tile of catalog.tiles) {
    tile.bytes = PNG.length;
    tile.sha256 = PNG_SHA;
  }
  return catalog;
}

function discoverDetailSeam(pack) {
  const sticky = imageryWindowAt(DETAIL_WEST.latitude, DETAIL_WEST.longitude, ZOOM);
  const eastParent = imageryWindowAt(DETAIL_EAST.latitude, DETAIL_EAST.longitude, ZOOM, sticky);
  assert.equal(eastParent, sticky, 'east pose must retain sticky parent object');
  const westPlan = pack.plan(sticky, DETAIL_WEST);
  const eastPlan = pack.plan(eastParent, DETAIL_EAST);
  assert.ok(westPlan, 'west WorldCover detail plan');
  assert.ok(eastPlan, 'east WorldCover detail plan');
  assert.notEqual(westPlan.key, eastPlan.key, 'detail plan keys must differ on real planner');
  assert.equal(westPlan.parentPlan.key, sticky.key);
  assert.equal(eastPlan.parentPlan.key, sticky.key);
  assert.equal(westPlan.zoom, eastPlan.zoom);
  return { sticky, westPlan, eastPlan };
}

test('WorldCover detail seam: sticky parent retained; fresh detail keys flip; retain covers east', () => {
  const pack = createPlanetDetailPack({
    catalog: fixtureAnnualCatalog(),
    fetch: () => assert.fail('seam discovery must not fetch'),
  });
  try {
    const { sticky, westPlan, eastPlan } = discoverDetailSeam(pack);
    assert.match(sticky.key, /^imagery-window\/7\//);
    assert.match(westPlan.key, /^planet-detail-window\/\d+\//);
    assert.ok(westPlan.key.endsWith(`/${sticky.key}`));
    assert.ok(eastPlan.key.endsWith(`/${sticky.key}`));
    assert.notEqual(westPlan.key, eastPlan.key);
    assert.equal(westPlan.zoom, 10);
    assert.equal(eastPlan.zoom, 10);
    assert.ok(detailWindowCovers(westPlan.bounds, DETAIL_EAST.latitude, DETAIL_EAST.longitude));
    assert.ok(detailPlanCoversView(westPlan, DETAIL_EAST));
    assert.equal(
      retainPlanetDetailPlan(westPlan, sticky, DETAIL_EAST, { fresh: eastPlan }),
      westPlan,
      'covering same parent/LOD must retain prior detail plan',
    );
    assert.equal(pack.source.label, 'ESA WorldCover');
    assert.match(pack.source.attribution, /Sentinel/);
    assert.ok(westPlan.tiles.every(item => item.entry.file.startsWith('tiles/')));
  } finally {
    pack.dispose();
  }
});

test('detail-key jitter under sticky parent: retain completes without abort starvation', async () => {
  const spy = spyAbortReasons();
  const gates = [];
  const published = [];
  const catalog = fixtureAnnualCatalog();
  const pack = createPlanetDetailPack({
    catalog,
    fetch: (_url, init) => new Promise((resolve, reject) => {
      gates.push(() => {
        if (init?.signal?.aborted) reject(init.signal.reason || Error('aborted'));
        else resolve(new Response(PNG, { headers: { 'content-type': 'image/png' } }));
      });
    }),
    decode: async () => ({ width: 512, height: 512, close() {} }),
  });
  try {
    const { sticky, westPlan, eastPlan } = discoverDetailSeam(pack);
    const host = createPlanetImagery({
      detailPack: pack,
      localManifest: { version: 1, tiles: {} },
      fetch: (_url, init) => new Promise((resolve, reject) => {
        gates.push(() => {
          if (init?.signal?.aborted) reject(init.signal.reason || Error('aborted'));
          else resolve(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }));
        });
      }),
      decode: async () => ({ width: 512, height: 512, close() {} }),
      compose: async () => ({ width: 1024, height: 1024, close() {} }),
      composeDetail: async () => ({ width: 1024, height: 1024, close() {} }),
      onTile: tile => published.push(tile),
    });

    host.update(DETAIL_WEST);
    await waitUntil(() => gates.length >= 1 || !host.stats().pending);
    assert.equal(host.stats().pending, true);

    for (let round = 0; round < 8; round++) {
      host.update(round % 2 === 0 ? DETAIL_EAST : DETAIL_WEST);
    }
    assert.ok(!spy.reasons.includes('Imagery camera window changed'),
      'covering detail retention must not abort on local LOD10 jitter');
    assert.notEqual(westPlan.key, eastPlan.key);

    host.update(DETAIL_HOLD);
    await drainGates(host, gates, 400);

    assert.equal(host.stats().activeKey, westPlan.key);
    assert.equal(host.stats().coverageMask, 15);
    assert.equal(host.stats().pending, false);
    assert.ok(published.some(tile => tile?.key === sticky.key), 'NASA parent atlas');
    assert.ok(published.some(tile => tile?.key === westPlan.key), 'WorldCover detail atlas');
    assert.equal(westPlan.zoom, 10);
    assert.ok(westPlan.tiles.some(item => item.tile.key === 'imagery/9/538/123'));
    assert.match(pack.source.attribution, /Sentinel/);
    host.dispose();
  } finally {
    spy.restore();
    pack.dispose();
  }
});

test('detail retention: source/LOD change, real move, and late dispose publish gates', async () => {
  const spy = spyAbortReasons();
  const gates = [];
  const published = [];
  const pack = createPlanetDetailPack({
    catalog: fixtureAnnualCatalog(),
    fetch: (_url, init) => new Promise((resolve, reject) => {
      gates.push(() => {
        if (init?.signal?.aborted) reject(init.signal.reason || Error('aborted'));
        else resolve(new Response(PNG, { headers: { 'content-type': 'image/png' } }));
      });
    }),
    decode: async () => ({ width: 512, height: 512, close() {} }),
  });
  try {
    const { sticky, westPlan, eastPlan } = discoverDetailSeam(pack);
    // Source switch must not retain.
    assert.equal(
      retainPlanetDetailPlan(westPlan, sticky, DETAIL_EAST, {
        fresh: { ...eastPlan, source: { id: 'other-provider', label: 'Other' } },
      }),
      null,
    );
    // LOD mismatch must not retain (no irrelevant high-res hold).
    assert.equal(
      retainPlanetDetailPlan(westPlan, sticky, DETAIL_EAST, {
        fresh: { ...eastPlan, zoom: westPlan.zoom + 1 },
      }),
      null,
    );
    // Refresh / failure usable gates.
    assert.equal(
      retainPlanetDetailPlan(westPlan, sticky, DETAIL_EAST, { fresh: eastPlan, refresh: true }),
      null,
    );
    assert.equal(
      retainPlanetDetailPlan(westPlan, sticky, DETAIL_EAST, { fresh: eastPlan, failed: true }),
      null,
    );
    // Partial must not block a complete fresh improvement.
    assert.equal(
      retainPlanetDetailPlan(
        { ...westPlan, blocked: true, key: `${westPlan.key}/partial` },
        sticky,
        DETAIL_EAST,
        { fresh: eastPlan },
      ),
      null,
    );

    const leaveLon = westPlan.bounds.lonMax + 1e-3;
    assert.ok(!detailWindowCovers(westPlan.bounds, DETAIL_LAT, leaveLon));
    assert.equal(
      retainPlanetDetailPlan(westPlan, sticky, { ...DETAIL_WEST, longitude: leaveLon }, {
        fresh: eastPlan,
      }),
      null,
      'leave prior footprint must switch immediately',
    );

    const host = createPlanetImagery({
      detailPack: pack,
      localManifest: { version: 1, tiles: {} },
      fetch: (_url, init) => new Promise((resolve, reject) => {
        gates.push(() => {
          if (init?.signal?.aborted) reject(init.signal.reason || Error('aborted'));
          else resolve(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }));
        });
      }),
      decode: async () => ({ width: 512, height: 512, close() {} }),
      compose: async () => ({ width: 1024, height: 1024, close() {} }),
      composeDetail: async () => ({ width: 1024, height: 1024, close() {} }),
      onTile: tile => published.push(tile),
    });

    host.update(DETAIL_WEST);
    await waitUntil(() => gates.length >= 1);
    const leave = { latitude: DETAIL_LAT, longitude: leaveLon, height: DETAIL_HEIGHT };
    host.update(leave);
    assert.ok(spy.reasons.includes('Imagery camera window changed'),
      'real move outside detail footprint aborts pending');

    const beforeDispose = published.filter(Boolean).length;
    host.dispose();
    while (gates.length) gates.shift()();
    await tick();
    await tick();
    assert.equal(published.filter(Boolean).length, beforeDispose,
      'dispose must not allow late stale detail publication');
  } finally {
    spy.restore();
    pack.dispose();
  }
});

test('allowDetail===false clears sticky detail; pending cancel; re-enable republishes', async () => {
  const spy = spyAbortReasons();
  const gates = [];
  const published = [];
  const pack = createPlanetDetailPack({
    catalog: fixtureAnnualCatalog(),
    fetch: (_url, init) => new Promise((resolve, reject) => {
      gates.push(() => {
        if (init?.signal?.aborted) reject(init.signal.reason || Error('aborted'));
        else resolve(new Response(PNG, { headers: { 'content-type': 'image/png' } }));
      });
    }),
    decode: async () => ({ width: 512, height: 512, close() {} }),
  });
  try {
    const { sticky, westPlan, eastPlan } = discoverDetailSeam(pack);
    // Explicit disable must not retain even when fresh is null and footprint covers.
    assert.equal(
      retainPlanetDetailPlan(westPlan, sticky, { ...DETAIL_EAST, allowDetail: false }, {
        fresh: null,
      }),
      null,
    );
    assert.equal(
      retainPlanetDetailPlan(westPlan, sticky, { ...DETAIL_EAST, allowDetail: false }, {
        fresh: eastPlan,
      }),
      null,
    );
    // fresh=null alone is not disable: covering jitter may still retain.
    assert.equal(
      retainPlanetDetailPlan(westPlan, sticky, DETAIL_EAST, { fresh: null }),
      westPlan,
      'fresh=null without allowDetail===false may retain covering prior',
    );

    const host = createPlanetImagery({
      detailPack: pack,
      localManifest: { version: 1, tiles: {} },
      fetch: (_url, init) => new Promise((resolve, reject) => {
        gates.push(() => {
          if (init?.signal?.aborted) reject(init.signal.reason || Error('aborted'));
          else resolve(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }));
        });
      }),
      decode: async () => ({ width: 512, height: 512, close() {} }),
      compose: async () => ({ width: 1024, height: 1024, close() {} }),
      composeDetail: async () => ({ width: 1024, height: 1024, close() {} }),
      onTile: tile => published.push(tile),
    });

    // Pending detail path: disable before drain must abort and never late-publish detail.
    host.update(DETAIL_WEST);
    await waitUntil(() => gates.length >= 1 || !host.stats().pending);
    assert.equal(host.stats().pending, true);
    host.update({ ...DETAIL_WEST, allowDetail: false });
    assert.ok(spy.reasons.includes('Imagery camera window changed'),
      'explicit disable must cancel pending detail load');
    const beforeDisableDrain = published.filter(t => t?.key === westPlan.key).length;
    await drainGates(host, gates, 400);
    assert.equal(published.filter(t => t?.key === westPlan.key).length, beforeDisableDrain,
      'disabled pending detail must not late-publish');
    assert.notEqual(host.stats().activeKey, westPlan.key);

    // Install real detail, then disable → parent; re-enable → fresh detail again.
    host.update(DETAIL_WEST);
    await drainGates(host, gates, 400);
    assert.equal(host.stats().activeKey, westPlan.key);
    assert.equal(host.stats().coverageMask, 15);
    assert.ok(published.some(tile => tile?.key === westPlan.key));

    const afterInstall = published.filter(Boolean).length;
    host.update({ ...DETAIL_HOLD, allowDetail: false });
    await drainGates(host, gates, 400);
    assert.equal(host.stats().activeKey, sticky.key,
      'disabled installed detail falls back to sticky NASA parent');
    assert.equal(host.stats().coverageMask, 15);
    assert.ok(!published.slice(afterInstall).some(tile => tile?.key === westPlan.key),
      'disable must not republish stale detail atlas');

    host.update(DETAIL_WEST);
    await drainGates(host, gates, 400);
    assert.equal(host.stats().activeKey, westPlan.key,
      're-enable must freshly publish covering detail again');
    assert.ok(published.some(tile => tile?.key === westPlan.key));
    host.dispose();
  } finally {
    spy.restore();
    pack.dispose();
  }
});

test('static camera promotes streamed partial fill; 404 stays quiet; disable cancels', async () => {
  const ROOT = '/world-data/imagery-detail/worldcover-annual-v3';
  const bytes = Buffer.from('encoded-png-fixture');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const json = state => new Response(JSON.stringify(state), {
    headers: { 'Content-Type': 'application/json' },
  });
  const metadataKey = url => {
    const [, z, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
    return `imagery/${z}/${x}/${y}`;
  };
  const tile = worldcoverOutputTileAt(46.5, 9.5, 12);
  const entry = {
    latitude: 46.5, longitude: 9.5, zoom: 12, key: tile.key,
    file: `tiles/12/${tile.x}/${tile.y}.png`, bytes: bytes.length, sha256,
  };
  const span = tile.bounds.lonMax - tile.bounds.lonMin;
  const latitude = (tile.bounds.latMin + tile.bounds.latMax) / 2;
  const view = {
    latitude, longitude: tile.bounds.lonMax, height: 4500,
    footprintBounds: {
      latMin: latitude - span / 4, latMax: latitude + span / 4,
      lonMin: tile.bounds.lonMax - span / 4, lonMax: tile.bounds.lonMax + span / 4,
    },
  };

  let remoteMode = 'fail';
  let streamCalls = 0;
  const pack = createStreamedDetailPack({
    catalog: { version: 1, status: 'partial-source-integration', tiles: [entry] },
    fetch: async url => {
      if (url.startsWith('/assets/')) {
        return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
      }
      if (url.startsWith(ROOT)) {
        streamCalls++;
        if (remoteMode === 'fail') return new Response('', { status: 502 });
        if (remoteMode === 'unavailable') return new Response('', { status: 404 });
        if (url.endsWith('.json')) {
          const key = metadataKey(url);
          return json({
            status: 'ready', root: ROOT, key,
            entry: {
              key, file: url.slice(ROOT.length + 1).replace(/\.json$/, '.png'),
              bytes: bytes.length, sha256,
            },
          });
        }
        return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
      }
      return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
    },
    decode: async () => ({ width: 512, height: 512, close() {} }),
  });

  const spy = spyAbortReasons();
  const layerCounts = [];
  const published = [];
  try {
    const host = createPlanetImagery({
      detailPack: pack,
      localManifest: { version: 1, tiles: {} },
      fetch: async url => (url.includes('manifest')
        ? new Response(JSON.stringify({ version: 1, tiles: {} }), {
          headers: { 'content-type': 'application/json' },
        })
        : new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } })),
      decode: async () => ({ width: 512, height: 512, close() {} }),
      compose: async () => ({ width: 1024, height: 1024, close() {} }),
      composeDetail: async (plan, _parents, details) => {
        layerCounts.push({ key: plan.key, details: details.length,
          expected: plan.expectedLayerCount ?? plan.tiles.length });
        return { width: 1024, height: 1024, close() {} };
      },
      onTile: tile => published.push(tile?.key || null),
    });

    host.update(view);
    await host.settled();
    assert.ok(layerCounts.some(row => row.details < row.expected),
      'first settle must expose a partial streamed fill');
    assert.ok(host.stats().activeKey.includes('stream/'));
    assert.equal(host.stats().coverageMask, 15);

    // Next static frame must adopt /partial (same window identity) instead of freezing.
    host.update(view);
    await host.settled();
    const afterPartialKey = host.stats().activeKey;
    assert.ok(afterPartialKey.includes('/partial'),
      'static host must adopt the blocked partial plan key, not freeze the full stream key');
    const callsAfterPartial = streamCalls;

    // Further static frames: no per-frame repeated stream requests.
    for (let i = 0; i < 5; i++) {
      host.update(view);
      await host.settled();
    }
    assert.equal(streamCalls, callsAfterPartial,
      'stable partial must not re-request remotes every static frame');
    assert.equal(host.stats().activeKey, afterPartialKey);

    // Explicit retry recovers full visible streamed coverage under the same pose.
    assert.equal(host.retry(), true);
    remoteMode = 'ready';
    host.update(view);
    await host.settled();
    assert.ok(!host.stats().activeKey.includes('/partial'),
      'retry must promote off the partial key');
    assert.ok(layerCounts.some(row => row.details >= row.expected && !row.key.includes('/partial')),
      'retry must publish full expected streamed layers');
    assert.equal(host.stats().coverageMask, 15);
    const readyKey = host.stats().activeKey;
    const callsAfterReady = streamCalls;
    for (let i = 0; i < 4; i++) {
      host.update(view);
      await host.settled();
    }
    assert.equal(streamCalls, callsAfterReady, 'ready static pose must not repeat stream IO');
    assert.equal(host.stats().activeKey, readyKey);

    // Stable 404 unavailable on a cold uncovered view: one probe, then quiet.
    const tokyo = { latitude: 35.68, longitude: 139.76, height: 4500 };
    assert.equal(host.retry(), true);
    remoteMode = 'unavailable';
    streamCalls = 0;
    host.update(tokyo);
    await host.settled();
    const unavailableCalls = streamCalls;
    assert.ok(unavailableCalls >= 1, 'unavailable path may probe once');
    for (let i = 0; i < 5; i++) {
      host.update(tokyo);
      await host.settled();
    }
    assert.equal(streamCalls, unavailableCalls,
      'stable 404 unavailable must not hammer remotes under static camera');
    assert.equal(pack.stats().unavailable, true);

    // Leave Tokyo retention / disable cancels pending without late stream publish.
    assert.equal(host.retry(), true);
    remoteMode = 'ready';
    host.update(tokyo);
    assert.equal(host.stats().pending, true);
    const beforeDisable = published.length;
    host.update({ ...tokyo, allowDetail: false });
    assert.ok(spy.reasons.includes('Imagery camera window changed'),
      'disable must cancel pending streamed detail');
    await host.settled();
    assert.ok(!published.slice(beforeDisable).some(key => key && String(key).includes('stream/')),
      'disable must not late-publish streamed detail');
    host.dispose();
  } finally {
    spy.restore();
    pack.dispose();
  }
});
