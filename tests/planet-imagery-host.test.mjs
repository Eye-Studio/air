import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createPlanetImagery, composeImageryWindow, adjacentBmngImageryZoom, bmngImageryBoundsOverlap } from '../env/browser/planet-imagery.mjs';
import { imageryTileAt, imageryTileUrl } from '../engine/world/planet-surface-source.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { bmngAdjacentBlendBandMeters } from '../engine/world/bmng-footprint-lod.mjs';

const jpeg = new Uint8Array([255, 216, 255, 217]);
const position = (latitude = 23, longitude = 0, height = 100) => ({ latitude, longitude, height });
test('whole-planet pack resolves permanent children without external WMS requests', async () => {
  const requested = [], entries = [];
  const h = harness({ indexedPack: { entry: async tile => {
    entries.push(tile.key);
    return { root: '/assets/world/imagery/nasa-bmng-august/tiles',
      file: `${tile.zoom}/${tile.x}/${tile.y}.jpg`, bytes: jpeg.length,
      sha256: createHash('sha256').update(jpeg).digest('hex') };
  } }, fetch: async url => {
    requested.push(url); assert.ok(url.startsWith('/assets/world/imagery/nasa-bmng-august/tiles/7/'));
    return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
  } });
  h.host.update(position()); await h.host.settled();
  assert.equal(entries.length, 4); assert.equal(requested.length, 4);
  assert.equal(h.host.stats().coverageMask, 15); h.host.dispose();
});
test('permanent pack at orbital height still uses bounded local z7, no legacy manifest or WMS', async () => {
  let cleared = 0;
  const h = harness({ localManifest: undefined, indexedPack: { entry: async tile => {
    assert.equal(tile.zoom, 7);
    return { root: '/assets/world/imagery/nasa-bmng-august/tiles', file: `7/${tile.x}/${tile.y}.jpg`,
      bytes: jpeg.length, sha256: createHash('sha256').update(jpeg).digest('hex') };
  }, clear: () => cleared++ } });
  h.host.update(position(10, 179.9, 200000)); await h.host.settled();
  assert.equal(h.requests.length, 4);
  assert.ok(h.requests.every(url => url.startsWith('/assets/world/imagery/nasa-bmng-august/tiles/7/')));
  assert.equal(h.host.stats().coverageMask, 15);
  h.host.update(position(10, 179.9, 1000001)); await h.host.settled();
  assert.equal(h.requests.length, 4); assert.equal(h.host.stats().coverageMask, 0);
  h.host.dispose(); assert.equal(cleared, 1);
});
function harness(options = {}) {
  const requests = [], published = [], images = [], statuses = [];
  const host = createPlanetImagery({
    localManifest: { version: 1, tiles: {} },
    fetch: async url => { requests.push(url); return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }); },
    decode: async () => {
      const image = { width: 512, height: 512, closed: 0, close() { this.closed++; } };
      images.push(image); return image;
    },
    compose: async () => ({ width: 1024, height: 1024, close() {} }),
    onTile: tile => published.push(tile), onStatus: text => statuses.push(text), ...options,
  });
  return { host, requests, published, images, statuses };
}

test('progressive detail uses one publication owner and truthful parent/fine source status', async () => {
  let finish;
  const coarse = { label: 'verified global photos', sourceResolutionMeters: 10 };
  const fine = { label: 'verified regional photos', sourceResolutionMeters: .1 };
  const parentImage = { source: coarse }, fineImage = { source: fine };
  const h = harness({ detailPack: {
    source: fine,
    plan: parentPlan => ({ ...parentPlan, key: 'detail/progressive', parentPlan,
      tiles: [1, 2], zoom: 15 }),
    async load(plan, signal, publishParents) {
      await publishParents([parentImage]);
      await new Promise(resolve => { finish = resolve; });
      signal.throwIfAborted(); return [parentImage, fineImage];
    },
    sourceFor: (plan, images) => images.at(-1).source,
  }, composeDetail: async () => ({ width: 1024, height: 1024, close() {} }) });
  h.host.update(position());
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.published.length, 2, 'NASA then ready global detail while regional source is pending');
  assert.equal(h.published.at(-1).source, coarse);
  assert.match(h.statuses.at(-1), /verified global photos.*preparing finer photos/);
  assert.equal(h.host.stats().activeKey, 'detail/progressive/parents');
  finish(); await h.host.settled();
  assert.equal(h.published.length, 3); assert.equal(h.published.at(-1).source, fine);
  assert.equal(h.host.stats().activeKey, 'detail/progressive');
  assert.match(h.statuses.at(-1), /verified regional photos/);
  h.host.dispose();
});

test('partial regional failure remains visible to explicit geographic recovery UI', () => {
  let failed = true;
  const h = harness({ detailPack: { plan: () => null,
    stats: () => ({ unavailable: false, regionalFailures: failed ? 1 : 0 }),
    retry: () => { failed = false; } } });
  assert.equal(h.host.stats().sourceUnavailable, true);
  assert.equal(h.host.retry(), true);
  assert.equal(h.host.stats().sourceUnavailable, false);
  h.host.dispose();
});

test('explicit retry recovers a latched missing child without discarding verified bitmaps', async () => {
  const missing = imageryWindowAt(23, 0, 7).tiles[0].tile;
  let unavailable = true, clears = 0;
  const calls = [];
  const h = harness({ indexedPack: { entry: async tile => ({
    root: '/assets/world/imagery/test-pack', file: `${tile.zoom}/${tile.x}/${tile.y}.jpg`,
    bytes: jpeg.length, sha256: createHash('sha256').update(jpeg).digest('hex') }), clear: () => clears++ },
    fetch: async url => {
      calls.push(url);
      return unavailable && url.split('?')[0].endsWith(`/${missing.x}/${missing.y}.jpg`)
        ? new Response('', { status: 404 }) : new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
    } });
  for (let i = 0; i < 2; i++) { h.host.update(position()); await h.host.settled(); }
  assert.equal(h.host.stats().failedWindows, 1);
  assert.equal(h.host.stats().coverageMask, 14);
  const count = calls.length, accepted = h.images.slice();
  for (let i = 0; i < 100; i++) h.host.update(position());
  assert.equal(calls.length, count, 'no per-frame retries after the failure budget');
  unavailable = false;
  assert.equal(h.host.retry(), true);
  assert.equal(h.host.stats().coverageMask, 14, 'accepted coverage stays visible during retry');
  h.host.update(position()); await h.host.settled();
  assert.equal(calls.length, count + 1, 'only the missing child is read again');
  assert.equal(h.host.stats().coverageMask, 15);
  assert.equal(h.host.stats().failedWindows, 0);
  assert.equal(clears, 0);
  assert.ok(accepted.every(image => image.closed === 0));
  h.host.dispose(); assert.equal(clears, 1);
  assert.throws(() => h.host.retry(), /disposed/);
});

test('retry cannot reset the source underneath live IO or start its own request', async () => {
  let release, reopened = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const h = harness({ detailPack: { plan: () => null, retry: () => reopened++ },
    fetch: async () => { await gate; return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }); } });
  h.host.update(position());
  assert.equal(h.host.retry(), false); assert.equal(reopened, 0);
  release(); await h.host.settled();
  assert.equal(h.host.retry(), true); assert.equal(reopened, 1);
  assert.equal(h.host.stats().pending, false);
  assert.equal(h.host.stats().coverageMask, 15);
  h.host.dispose();
});

test('retry refreshes a complete fallback atlas when the detailed source recovers', async () => {
  let loads = 0, unavailable = true;
  const h = harness({ detailPack: {
    plan: parentPlan => ({ ...parentPlan, key: 'detail/recoverable', parentPlan }),
    load: async () => { loads++; return []; },
    stats: () => ({ unavailable }), retry: () => { unavailable = false; },
  }, composeDetail: async () => ({ width: 1024, height: 1024, close() {} }) });
  h.host.update(position()); await h.host.settled();
  assert.equal(h.host.stats().sourceUnavailable, true);
  assert.equal(h.host.stats().coverageMask, 15);
  assert.equal(h.host.stats().failedWindows, 0, 'fallback succeeded despite unavailable remote source');
  for (let i = 0; i < 100; i++) h.host.update(position());
  assert.equal(loads, 1);
  assert.equal(h.host.retry(), true);
  assert.equal(h.host.stats().sourceUnavailable, false);
  h.host.update(position()); await h.host.settled();
  assert.equal(loads, 2, 'same-key complete coverage cannot suppress the explicit source retry');
  assert.equal(h.requests.length, 4, 'verified parent tiles remain cached');
  h.host.dispose();
});

test('permanent children publish before remote IO and preserve parent coverage on failure', async () => {
  const plan = imageryWindowAt(46.5, 9.5, 7);
  const entries = {};
  for (const i of [1, 2]) {
    const tile = plan.tiles[i].tile;
    entries[tile.key] = { file: `${tile.zoom}/${tile.x}/${tile.y}.jpg`, bytes: jpeg.length,
      sha256: createHash('sha256').update(jpeg).digest('hex') };
  }
  const rejectRemote = [];
  const h = harness({ localManifest: { version: 1, tiles: entries },
    fetch: url => url.startsWith('/assets/')
      ? Promise.resolve(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }))
      : new Promise((_, reject) => { rejectRemote.push(reject); }),
    compose: async (_plan, images) => {
      assert.deepEqual(images.map(Boolean), [false, true, true, false]);
      return { width: 1024, height: 1024, close() {} };
    },
  });
  h.host.update(position(46.5, 9.5));
  while (rejectRemote.length !== 2) await new Promise(done => setImmediate(done));
  assert.equal(h.published.length, 1, 'local details visible while remote request is still pending');
  assert.equal(h.published[0].coverageMask, 6);
  rejectRemote.forEach(reject => reject(Error('offline')));
  await h.host.settled();
  assert.equal(h.host.stats().coverageMask, 6);
  assert.equal(h.published.length, 1);
  h.host.dispose();
});

test('one stalled child does not hide three good neighbors; uploads remain serialized', async () => {
  const plan = imageryWindowAt(23, 0, 7);
  let release, active = 0, maximum = 0, uploading = 0, maxUploads = 0;
  const h = harness({ fetch: async url => {
    active++; maximum = Math.max(maximum, active);
    try {
      const first = new URL(url).searchParams.get('BBOX') === new URL(
        imageryTileUrl(plan.tiles[0].tile)).searchParams.get('BBOX');
      if (first) await new Promise(resolve => { release = resolve; });
      return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
    } finally { active--; }
  }, onTile: async sample => {
    uploading++; maxUploads = Math.max(maxUploads, uploading);
    await new Promise(resolve => setImmediate(resolve));
    h.published.push(sample); uploading--;
  } });
  h.host.update(position());
  while (h.host.stats().coverageMask !== 14) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.host.stats().pending, true, 'slow child is still owned');
  assert.equal(maximum, 2); assert.equal(maxUploads, 1);
  assert.ok(h.published.length <= 3);
  release(); await h.host.settled();
  assert.equal(h.host.stats().coverageMask, 15);
  assert.ok(h.published.length <= 4);
  h.host.dispose();
});

test('imagery host is lazy, publishes geographic photos and reuses bounded residency', async () => {
  const h = harness({ maxResident: 8 });
  assert.equal(h.requests.length, 0);
  h.host.update(position()); await h.host.settled();
  assert.equal(h.published[0].kind, 'satellite-imagery');
  assert.deepEqual(h.published[0].bounds, imageryWindowAt(23, 0, 7).bounds);
  assert.equal(h.published[0].source.sourceResolutionMeters, 500);
  h.host.update(position(-23, 20)); await h.host.settled();
  assert.ok(h.published.at(-1).bounds.latMax < 0);
  h.host.update(position()); await h.host.settled();
  assert.equal(h.requests.length, 8);
  h.host.update(position(40, 50)); await h.host.settled();
  assert.equal(h.host.stats().resident, 8);
  assert.equal(h.images[4].closed, 1);
  h.host.dispose();
  assert.ok(h.images.every(image => image.closed === 1));
});

test('only two child requests run and stale camera jobs drain before the next window', async () => {
  const resolves = [];
  const h = harness({ fetch: () => new Promise(done => { resolves.push(done); }) });
  h.host.update(position());
  while (resolves.length !== 2) await new Promise(done => setImmediate(done));
  h.host.update(position(-23, 80));
  resolves[0](new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }));
  await new Promise(done => setImmediate(done));
  assert.equal(h.host.stats().pending, true, 'ignored abort does not release the second actual worker');
  assert.equal(resolves.length, 2);
  resolves[1](new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }));
  await h.host.settled();
  assert.equal(h.published.length, 0);
  h.host.dispose();
});

test('dispose aborts both IO workers and closes late decodes without publishing', async () => {
  const finishes = [], signals = [];
  const h = harness({
    fetch: async (_url, options) => { signals.push(options.signal); return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }); },
    decode: () => new Promise(resolve => { finishes.push(resolve); }),
  });
  h.host.update(position());
  while (finishes.length !== 2) await new Promise(resolve => setImmediate(resolve));
  h.host.dispose();
  const images = finishes.map(() => ({ width: 512, height: 512, closed: false, close() { this.closed = true; } }));
  finishes.forEach((finish, i) => finish(images[i])); await h.host.settled();
  assert.ok(signals.every(signal => signal.aborted));
  assert.ok(images.every(image => image.closed));
  assert.equal(h.published.length, 0);
});

test('failures are bounded, never replace the globe and reject malformed images', async () => {
  for (const fetch of [
    async () => new Response('failure', { status: 503 }),
    async () => new Response(jpeg, { headers: { 'content-type': 'text/html' } }),
    async () => new Response(new Uint8Array([0, 0]), { headers: { 'content-type': 'image/jpeg' } }),
    async () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg', 'content-length': '3000000' } }),
  ]) {
    let calls = 0;
    const h = harness({ fetch: (...args) => { calls++; return fetch(...args); } });
    for (let i = 0; i < 5; i++) { h.host.update(position()); await h.host.settled(); }
    assert.equal(calls, 8, 'at most two attempts per four independent children');
    assert.equal(h.published.length, 0);
    assert.match(h.statuses.at(-1), /previous surface retained/);
    h.host.dispose();
  }
});

test('permanent assets verify SHA and never silently substitute corrupt data', async () => {
  const tile = imageryTileAt(23, 0, 7);
  const entry = { file: '7/128/47.jpg', bytes: jpeg.length, sha256: createHash('sha256').update(jpeg).digest('hex') };
  for (const valid of [true, false]) {
    const h = harness({ localManifest: { version: 1, tiles: { [tile.key]: { ...entry, sha256: valid ? entry.sha256 : '0'.repeat(64) } } } });
    h.host.update(position()); await h.host.settled();
    assert.ok(h.requests.some(url=>url.startsWith('/assets/world/imagery/nasa-blue-marble/7/128/47.jpg?sha256=')));
    assert.ok(h.published.length <= 4, 'one bounded publication per completed child');
    if (valid) assert.equal(h.published.at(-1).coverageMask, 15);
    else assert.ok(h.published.every(sample => !(sample.coverageMask & 2)), 'corrupt child never enters the atlas');
    h.host.dispose();
  }
});

test('far orbit clears detail and does not fetch a huge overview WMS request', async () => {
  const h = harness();
  h.host.update(position(23, 0, 2000000)); await h.host.settled();
  assert.equal(h.requests.length, 0);
  h.host.update(position()); await h.host.settled();
  h.host.update(position(23, 0, 2000000)); await h.host.settled();
  assert.equal(h.published.at(-1), null);
  assert.equal(h.host.stats().activeKey, '');
  assert.equal(h.requests.length, 4);
  h.host.dispose();
});

test('compositor draws all four unscaled source tiles in exact geographic order', async () => {
  const old = globalThis.OffscreenCanvas, draws = [];
  const plan = imageryWindowAt(23, 0, 7), images = [0, 1, 2, 3].map(id => ({ id }));
  let extent;
  globalThis.OffscreenCanvas = class {
    constructor(width, height) { extent = [width, height]; }
    getContext(kind, options) {
      assert.equal(kind, '2d'); assert.equal(options.colorSpace, 'srgb');
      return { drawImage: (...args) => draws.push(args) };
    }
    transferToImageBitmap() { return { width: 1024, height: 1024 }; }
  };
  try {
    await composeImageryWindow(plan, images);
    assert.deepEqual(extent, [1024, 1024]);
    assert.deepEqual(draws, [[images[0],0,0],[images[1],512,0],[images[2],0,512],[images[3],512,512]]);
  } finally { globalThis.OffscreenCanvas = old; }
});

test('a failed new window retains the last complete atlas and closes rejected composites', async () => {
  let fail = false;
  const h = harness({ fetch: async () => fail ? new Response('', { status: 503 })
    : new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }) });
  h.host.update(position()); await h.host.settled();
  const active = h.host.stats().activeKey;
  const acceptedPublications = h.published.length;
  fail = true; h.host.update(position(30, 40)); await h.host.settled();
  assert.equal(h.host.stats().activeKey, active); assert.equal(h.published.length, acceptedPublications);
  h.host.dispose();
  let closed = 0;
  const bad = harness({ compose: async () => ({ width: 512, height: 512, close() { closed++; } }) });
  bad.host.update(position()); await bad.host.settled();
  assert.equal(closed, 1); assert.equal(bad.published.length, 0);
  bad.host.dispose();
});

test('one atlas remains alive through awaited GPU upload and closes after lifetime cancellation', async () => {
  let finish, closed = 0;
  const h = harness({
    compose: async () => ({ width: 1024, height: 1024, close() { closed++; } }),
    onTile: () => new Promise(resolve => { finish = resolve; }),
  });
  h.host.update(position());
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, 0); h.host.dispose(); finish(); await h.host.settled();
  assert.equal(closed, 1); assert.equal(h.host.stats().activeKey, '');
});
test('adjacent bmng zoom predicate matches production residency gate', () => {
  assert.equal(adjacentBmngImageryZoom(7, 6), true);
  assert.equal(adjacentBmngImageryZoom(7, 5), false);
});

test('bmng imagery bounds overlap aligns unwrapped dateline intervals with strict positive area', () => {
  const antimeridianZ7 = imageryWindowAt(28, -179, 7).bounds;
  const antimeridianZ6 = imageryWindowAt(28, -179, 6).bounds;
  assert.deepEqual([antimeridianZ7.lonMin, antimeridianZ7.lonMax], [-180, -177.1875]);
  assert.deepEqual([antimeridianZ6.lonMin, antimeridianZ6.lonMax], [177.1875, 182.8125]);
  assert.equal(bmngImageryBoundsOverlap(antimeridianZ7, antimeridianZ6), true);
  assert.equal(bmngImageryBoundsOverlap(antimeridianZ6, antimeridianZ7), true);
  const normalizedZ6 = {
    ...antimeridianZ6,
    lonMin: antimeridianZ6.lonMin - 360,
    lonMax: antimeridianZ6.lonMax - 360,
  };
  assert.equal(bmngImageryBoundsOverlap(antimeridianZ7, normalizedZ6), true);
  const inlandZ7 = imageryWindowAt(23, 0, 7).bounds;
  const inlandZ6 = imageryWindowAt(23, 0, 6).bounds;
  assert.equal(bmngImageryBoundsOverlap(inlandZ7, inlandZ6), true);
  const farZ6 = imageryWindowAt(23, 90, 6).bounds;
  assert.equal(bmngImageryBoundsOverlap(inlandZ7, farZ6), false);
  const touchLon = { latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 };
  const touchLonB = { latMin: 0, latMax: 1, lonMin: 1, lonMax: 2 };
  assert.equal(bmngImageryBoundsOverlap(touchLon, touchLonB), false);
  assert.equal(bmngImageryBoundsOverlap(null, inlandZ7), false);
  assert.equal(bmngImageryBoundsOverlap(
    { latMin: 0, latMax: 1, lonMin: 10, lonMax: 10 }, inlandZ7), false);
});

test('antimeridian adjacent bmng zoom admits cross-level standby without manual lon shift', async () => {
  const planZ7 = imageryWindowAt(28, -179, 7);
  const planZ6 = imageryWindowAt(28, -179, 6);
  assert.equal(bmngImageryBoundsOverlap(planZ7.bounds, planZ6.bounds), true);
  let nextTransitionId = 0;
  const samples = [];
  const h = harness({
    bmngCrossLevelBlend: true,
    indexedPack: {
      zoomForHeight: height => (height < 100_000 ? 7 : 6),
      entry: async tile => ({
        root: '/assets/world/imagery/nasa-bmng-august/tiles',
        file: `${tile.zoom}/${tile.x}/${tile.y}.jpg`,
        bytes: jpeg.length,
        sha256: createHash('sha256').update(jpeg).digest('hex'),
      }),
    },
    onTile: async sample => {
      const witness = sample?.bmngCrossLevelInactive
        ? { crossStandby: true, transitionId: ++nextTransitionId, sessionKey: `1:${sample.key}:${sample.zoom}` }
        : sample ? { transitionId: nextTransitionId } : undefined;
      samples.push({ witness, sample });
      h.published.push(sample);
      return witness;
    },
  });
  h.host.update(position(28, -179, 20000));
  await h.host.settled();
  assert.equal(h.host.stats().coverageMask, 15);
  assert.equal(h.host.stats().activeKey, planZ7.key);
  h.host.update(position(28, -179, 200000));
  await h.host.settled();
  assert.equal(h.host.stats().crossHandoffKey, planZ6.key);
  assert.equal(h.host.stats().activeKey, planZ7.key);
  const standby = samples.find(entry => entry.sample?.bmngCrossLevelInactive);
  assert.ok(standby?.witness?.crossStandby);
  assert.equal(standby.sample.zoom, 6);
  h.host.dispose();
});

test('indexed footprint demand on QA 26/35 km feet loads z6 cross standby from published z7', async () => {
  const radius = 6_371_000;
  const planZ7 = imageryWindowAt(28, -179, 7);
  const samples = [];
  const h = harness({
    bmngCrossLevelBlend: true,
    bmngFootprintLodOptIn: true,
    indexedPack: { entry: async tile => ({
      root: '/assets/world/imagery/nasa-bmng-august/tiles',
      file: `${tile.zoom}/${tile.x}/${tile.y}.jpg`,
      bytes: jpeg.length,
      sha256: createHash('sha256').update(jpeg).digest('hex'),
    }) },
    onTile: async sample => {
      const witness = sample?.bmngCrossLevelInactive
        ? { crossStandby: true, transitionId: 1, sessionKey: `1:${sample.key}:${sample.zoom}` }
        : undefined;
      samples.push({ witness, sample });
      h.published.push(sample);
      return witness;
    },
  });
  const { footFiner } = bmngAdjacentBlendBandMeters(radius, 7, 6);
  h.host.update({ latitude: 28, longitude: -179, height: 20_000, nadirFootprintMeters: footFiner * 0.25, bodyRadiusMeters: radius });
  await h.host.settled();
  assert.equal(h.host.stats().activeKey, planZ7.key);
  for (const [foot, height] of [[372, 26_000], [501, 35_000]]) {
    h.host.update({ latitude: 28, longitude: -179, height, nadirFootprintMeters: foot, bodyRadiusMeters: radius });
    await h.host.settled();
    assert.equal(h.host.stats().crossHandoffKey, imageryWindowAt(28, -179, 6).key);
    assert.equal(h.host.stats().activeKey, planZ7.key);
    const standby = samples.find(entry => entry.sample?.bmngCrossLevelInactive);
    assert.ok(standby?.witness?.crossStandby);
    assert.equal(standby.sample.zoom, 6);
  }
  h.host.dispose();
});

test('after z6 terminal promote descent at 372m and 501m requests z7 standby on same host', async () => {
  const radius = 6_371_000;
  const planZ6 = imageryWindowAt(23, 0, 6);
  const planZ7 = imageryWindowAt(23, 0, 7);
  const { footFiner, footCoarser } = bmngAdjacentBlendBandMeters(radius, 7, 6);
  const interior = Math.sqrt(footFiner * footCoarser);
  let crossInactiveUploads = 0;
  const h = harness({
    bmngCrossLevelBlend: true,
    bmngFootprintLodOptIn: true,
    indexedPack: { entry: async tile => ({
      root: '/assets/world/imagery/nasa-bmng-august/tiles',
      file: `${tile.zoom}/${tile.x}/${tile.y}.jpg`,
      bytes: jpeg.length,
      sha256: createHash('sha256').update(jpeg).digest('hex'),
    }) },
    onTile: async sample => {
      if (sample?.bmngCrossLevelInactive) crossInactiveUploads++;
      h.published.push(sample);
      return sample?.bmngCrossLevelInactive
        ? { crossStandby: true, transitionId: 1, sessionKey: `1:${sample.key}:${sample.zoom}` }
        : undefined;
    },
  });
  h.host.update({ latitude: 23, longitude: 0, height: 20_000, nadirFootprintMeters: footFiner * 0.25, bodyRadiusMeters: radius });
  await h.host.settled();
  assert.equal(h.host.stats().activeKey, planZ7.key);
  h.host.update({ latitude: 23, longitude: 0, height: 120_000, nadirFootprintMeters: interior, bodyRadiusMeters: radius });
  await h.host.settled();
  assert.equal(h.host.stats().crossHandoffKey, planZ6.key);
  assert.ok(h.host.completeTransition({
    sessionKey: `1:${planZ6.key}:6`,
    planKey: planZ6.key,
    transitionId: 1,
    terminal: 'promote',
    zoom: 6,
  }));
  assert.equal(h.host.stats().activeKey, planZ6.key);
  crossInactiveUploads = 0;
  h.host.update({ latitude: 23, longitude: 0, height: 80_000, nadirFootprintMeters: 610.5, bodyRadiusMeters: radius });
  await h.host.settled();
  assert.equal(crossInactiveUploads, 0);
  assert.equal(h.host.stats().activeKey, planZ6.key);
  for (const [index, foot] of [501, 372].entries()) {
    crossInactiveUploads = 0;
    h.host.update({ latitude: 23, longitude: 0, height: 35_000, nadirFootprintMeters: foot, bodyRadiusMeters: radius });
    await h.host.settled();
    assert.equal(h.host.stats().crossHandoffKey, planZ7.key, `foot ${foot}m standby`);
    assert.equal(h.host.stats().activeKey, planZ6.key);
    if (index === 0) assert.ok(crossInactiveUploads >= 1, `foot ${foot}m cross-inactive`);
  }
  h.host.dispose();
});

test('indexed footprint demand promotes coarser primary without cross-inactive when past blend edge', async () => {
  const radius = 6_371_000;
  const { footCoarser } = bmngAdjacentBlendBandMeters(radius, 7, 6);
  const planZ7 = imageryWindowAt(23, 0, 7);
  let crossInactiveUploads = 0;
  const packEntry = async tile => ({
    root: '/assets/world/imagery/nasa-bmng-august/tiles',
    file: `${tile.zoom}/${tile.x}/${tile.y}.jpg`,
    bytes: jpeg.length,
    sha256: createHash('sha256').update(jpeg).digest('hex'),
  });
  const h = harness({
    bmngCrossLevelBlend: true,
    bmngFootprintLodOptIn: true,
    indexedPack: { entry: packEntry },
    onTile: async sample => {
      if (sample?.bmngCrossLevelInactive) crossInactiveUploads++;
      h.published.push(sample);
    },
  });
  h.host.update({ ...position(23, 0, 20_000), nadirFootprintMeters: 120, bodyRadiusMeters: radius });
  await h.host.settled();
  assert.equal(h.host.stats().activeKey, planZ7.key);
  h.host.update({
    ...position(23, 0, 170_000),
    nadirFootprintMeters: footCoarser * 2,
    bodyRadiusMeters: radius,
  });
  await h.host.settled();
  assert.equal(crossInactiveUploads, 0);
  assert.equal(h.host.stats().activeKey, imageryWindowAt(23, 0, 6).key);
  h.host.dispose();
});

test('indexed bmng transition terminal promote commits host active before adjacent zoom admission', async () => {
  const planZ7 = imageryWindowAt(23, 0, 7);
  const planZ6 = imageryWindowAt(23, 0, 6);
  let nextTransitionId = 0;
  let uploads = 0;
  const h = harness({
    bmngCrossLevelBlend: true,
    indexedPack: {
      zoomForHeight: height => (height < 100_000 ? 7 : 6),
      entry: async tile => ({
        root: '/assets/world/imagery/nasa-bmng-august/tiles',
        file: `${tile.zoom}/${tile.x}/${tile.y}.jpg`,
        bytes: jpeg.length,
        sha256: createHash('sha256').update(jpeg).digest('hex'),
      }),
    },
    onTile: async sample => {
      uploads++;
      const witness = sample?.bmngCrossLevelInactive
        ? { crossStandby: true, transitionId: ++nextTransitionId, sessionKey: `1:${sample.key}:${sample.zoom}` }
        : sample ? { transitionId: nextTransitionId } : undefined;
      h.published.push(sample);
      return witness;
    },
  });
  h.host.update(position(23, 0, 20000));
  await h.host.settled();
  assert.equal(h.host.stats().coverageMask, 15);
  assert.equal(h.host.stats().activeKey, planZ7.key);
  h.host.update(position(23, 0, 200000));
  await h.host.settled();
  assert.equal(h.host.stats().crossHandoffKey, planZ6.key);
  assert.equal(h.host.stats().activeKey, planZ7.key);
  assert.equal(h.host.completeTransition({
    sessionKey: `1:${planZ6.key}:6`,
    planKey: planZ6.key,
    transitionId: 1,
    terminal: 'promote',
    zoom: 6,
  }), true);
  assert.equal(h.host.stats().activeKey, planZ6.key);
  assert.ok(uploads >= 2);
  h.host.dispose();
});

test('a new release revalidates the manifest rather than pinning an obsolete tile directory in HTTP cache', async () => {
  const requests=[];
  const h=harness({localManifest:undefined,fetch:async(url,options)=>{
    requests.push({url,options});
    return new Response(JSON.stringify({version:1,tiles:{}}),{headers:{'content-type':'application/json'}});
  }});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(requests[0].url,/manifest.json$/);
  assert.equal(requests[0].options.cache,'no-cache');
  h.host.dispose();
});
