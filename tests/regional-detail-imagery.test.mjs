import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createStreamedDetailPack } from '../env/browser/streamed-detail-imagery.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { SWISSIMAGE_SOURCE } from '../engine/world/swissimage-source.mjs';

const ROOT = '/world-data/imagery-detail/swissimage-v1';
const ROOT_WC = '/world-data/imagery-detail/worldcover-annual-v3';
const PREPARED_ROOT = '/assets/world/imagery/esa-worldcover-2021/annual-v3/';
const bytes = Buffer.from('regional-photo-test');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const view = { latitude: 46.502, longitude: 9.5, height: 300, metresPerPixel: 1.3 };
const parent = imageryWindowAt(view.latitude, view.longitude, 7);
const SEAM = { latitude: 46.5, longitude: 9.0, height: 3000 };
const seamRegional = { ...SEAM, metresPerPixel: 1.3 };
const seamParent = imageryWindowAt(SEAM.latitude, SEAM.longitude, 7);
const json = state => new Response(JSON.stringify(state), { headers: { 'Content-Type': 'application/json' } });
const metadataKey = url => {
  const [, z, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
  return `imagery/${z}/${x}/${y}`;
};

function seamRegionalPack({ allowStreamRef }) {
  return createStreamedDetailPack({
    fetch: async url => {
      if (url.startsWith(ROOT)) {
        if (!url.endsWith('.json')) return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
        const key = metadataKey(url);
        return json({
          status: 'ready', root: ROOT, key,
          entry: {
            key, file: url.slice(ROOT.length + 1).replace(/\.json$/, '.png'),
            bytes: bytes.length, sha256, coveredPixels: 512 ** 2, source: { ...SWISSIMAGE_SOURCE },
          },
        });
      }
      if (url.startsWith(ROOT_WC)) {
        if (!allowStreamRef.allow) return new Response('', { status: 404 });
        if (url.endsWith('.json')) {
          const key = metadataKey(url);
          return json({
            status: 'ready', root: ROOT_WC, key,
            entry: { key, file: url.slice(ROOT_WC.length + 1).replace(/\.json$/, '.png'),
              bytes: bytes.length, sha256 },
          });
        }
        return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
      }
      if (url.startsWith(PREPARED_ROOT)) {
        const file = url.slice(PREPARED_ROOT.length).split('?')[0];
        const body = readFileSync(new URL('../assets/world/imagery/esa-worldcover-2021/annual-v3/' + file,
          import.meta.url));
        return new Response(body, { headers: { 'Content-Type': 'image/png' } });
      }
      return new Response('', { status: 404 });
    },
    decode: async () => ({ width: 512, height: 512, close() {} }),
  });
}

function fixture({ fail = false, corruptSource = false, busy = false, failRegionalAt = Infinity } = {}) {
  const calls = [], delays = [];
  let closes = 0, waiting = busy, regionalRequests = 0;
  const pack = createStreamedDetailPack({
    catalog: { version: 1, status: 'partial-source-integration', tiles: [] },
    fetch: async url => {
    calls.push(url);
    if (!url.endsWith('.json')) return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
    if (url.startsWith(ROOT) && ++regionalRequests >= failRegionalAt) return new Response('', { status: 502 });
    if (fail && url.startsWith(ROOT)) return new Response('', { status: 502 });
    const [, z, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
    const root = url.slice(0, url.indexOf('/tiles/')), key = `imagery/${z}/${x}/${y}`;
    if (waiting && root === ROOT) {
      waiting = false;
      return new Response(JSON.stringify({ status: 'busy', root, key }),
        { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '90' } });
    }
    return json({ status: 'ready', root, key, entry: { key, file: `tiles/${z}/${x}/${y}.png`,
      bytes: bytes.length, sha256, coveredPixels: 512 ** 2,
      source: { ...SWISSIMAGE_SOURCE, ...(corruptSource ? { id: 'wrong-provider' } : {}) } } });
  }, decode: async () => ({ width: 512, height: 512, close() { closes++; } }),
  waitForRetry: async (signal, delay) => { signal.throwIfAborted(); delays.push(delay); } });
  return { pack, calls, delays, closes: () => closes };
}

test('ordinary coordinates refine the same planetary atlas with real parents below regional photos', async () => {
  const f = fixture(), plan = f.pack.plan(parent, view);
  assert.equal(plan.regional, true);
  assert.equal(plan.parentPlan, parent);
  assert.equal(plan.width, 1024);
  assert.ok(plan.tiles.length <= 8);
  assert.ok(plan.tiles.filter(item => !item.fallback).length <= 4);
  assert.ok(plan.tiles.some(item => item.fallback));
  const images = await f.pack.load(plan, new AbortController().signal);
  assert.equal(images.length, plan.tiles.length);
  const fineIndex = images.findIndex(item => item.source.id === 'swissimage');
  assert.ok(fineIndex > 0, 'genuine global imagery precedes fine imagery for transparent pixels');
  assert.ok(images.slice(0, fineIndex).every(item => item.source.id !== 'swissimage'));
  const source = f.pack.sourceFor(plan, images);
  assert.match(source.label, /SWISSIMAGE/);
  assert.match(source.attribution, /swisstopo/);
  assert.ok(source.atlasMetresPerPixel > source.sourceResolutionMeters, 'nominal source is not output resolution');
  assert.ok(f.calls.some(url => url.startsWith(ROOT)));
  f.pack.dispose(); assert.equal(f.closes(), images.length);
});

test('regional failure retains genuine global photos and never labels them Swiss', async () => {
  const f = fixture({ fail: true }), plan = f.pack.plan(parent, view);
  const images = await f.pack.load(plan, new AbortController().signal);
  assert.ok(images.length > 0);
  assert.ok(images.every(item => item.source.id !== 'swissimage'));
  assert.doesNotMatch(f.pack.sourceFor(plan, images).label, /SWISSIMAGE/);
  assert.equal(f.pack.stats().regionalFailures, 1);
  assert.notEqual(f.pack.plan(parent, view).regional, true, 'no frame-by-frame failed cook retry');
  f.pack.retry(); assert.equal(f.pack.plan(parent, view).regional, true);
  f.pack.dispose();
});

test('regional provenance mismatch cannot publish or decode the regional photo', async () => {
  const f = fixture({ corruptSource: true }), plan = f.pack.plan(parent, view);
  const images = await f.pack.load(plan, new AbortController().signal);
  assert.ok(images.every(item => item.source.id !== 'swissimage'));
  assert.equal(f.calls.filter(url => url.startsWith(ROOT) && url.includes('.png')).length, 0);
  f.pack.dispose();
});

test('regional admission honors bounded backpressure', async () => {
  const f = fixture({ busy: true }), plan = f.pack.plan(parent, view);
  await f.pack.load(plan, new AbortController().signal);
  assert.deepEqual(f.delays, [30000]);
  f.pack.dispose();
});

test('camera cancellation never installs fallback photos for the abandoned view', async () => {
  const f = fixture(), plan = f.pack.plan(parent, view), abort = new AbortController();
  abort.abort(new Error('camera moved'));
  await assert.rejects(f.pack.load(plan, abort.signal), /camera moved/);
  assert.equal(f.pack.stats().regionalFailures, 0);
  f.pack.dispose();
});

test('provider selection is coordinate/footprint driven, not tied to a scene or fixed demonstration', () => {
  const f = fixture();
  for (const v of [{ ...view, longitude: 37.62 }, { ...view, metresPerPixel: 10 },
    { ...view, allowDetail: false }, { ...view, height: 200001 }]) {
    const plan = f.pack.plan(imageryWindowAt(v.latitude, v.longitude, 7), v);
    assert.notEqual(plan?.regional, true);
  }
  assert.equal(f.calls.length, 0, 'planning has no IO');
  f.pack.dispose();
});

test('same ERP tile key in two providers remains two distinct decoded sources', async () => {
  const f = fixture();
  const v = { ...view, height: 4500, metresPerPixel: 7.9,
    footprintBounds: { latMin: 46.49, latMax: 46.51, lonMin: 9.48, lonMax: 9.52 } };
  const plan = f.pack.plan(parent, v);
  assert.equal(plan.regional, true);
  const images = await f.pack.load(plan, new AbortController().signal);
  const keys = new Map();
  let sharedKey = false;
  for (const image of images) {
    const previous = keys.get(image.tile.key);
    if (previous && previous.source.id !== image.source.id) {
      sharedKey = true; assert.notEqual(previous.image, image.image);
    }
    keys.set(image.tile.key, image);
  }
  assert.equal(sharedKey, true);
  assert.ok(f.pack.stats().regional.resident <= 16);
  const count = new Set(images.map(item => item.image)).size;
  f.pack.dispose(); assert.equal(f.closes(), count);
});

test('fully nodata regional receipt is never advertised as installed fine photography', () => {
  const f = fixture();
  const plan = f.pack.plan(parent, view);
  const source = f.pack.sourceFor(plan, [{ source: SWISSIMAGE_SOURCE, entry: { coveredPixels: 0 } }]);
  assert.doesNotMatch(source.label, /SWISSIMAGE/);
  f.pack.dispose();
});

test('verified global parents publish before any cold regional preparation request', async () => {
  const f = fixture(), plan = f.pack.plan(parent, view);
  let published = false;
  await f.pack.load(plan, new AbortController().signal, async images => {
    assert.ok(images.length > 0);
    assert.ok(images.every(image => image.source.id !== 'swissimage'));
    assert.ok(!f.calls.some(url => url.startsWith(ROOT)), 'cold source cannot hide ready parent imagery');
    published = true;
  });
  assert.equal(published, true);
  assert.ok(f.calls.some(url => url.startsWith(ROOT)));
  f.pack.dispose();
});

test('one slow/failed neighbor cannot hide a verified fine photo or cause recook loops', async () => {
  const f = fixture({ failRegionalAt: 2 });
  const v = { ...view, height: 4500, metresPerPixel: 7.9,
    footprintBounds: { latMin: 46.49, latMax: 46.51, lonMin: 9.48, lonMax: 9.52 } };
  const plan = f.pack.plan(parent, v), partial = [];
  const images = await f.pack.load(plan, new AbortController().signal, async layers => partial.push([...layers]));
  assert.ok(partial[0].every(image => image.source.id !== 'swissimage'));
  assert.equal(partial[1].filter(image => image.source.id === 'swissimage').length, 1,
    'first verified fine tile publishes before waiting on its neighbor');
  assert.equal(images.filter(image => image.source.id === 'swissimage').length, 1);
  const retained = f.pack.plan(parent, v), count = f.calls.filter(url => url.startsWith(ROOT)).length;
  assert.equal(retained.regional, true); assert.equal(retained.blocked, true);
  assert.ok(retained.expectedLayerCount > retained.tiles.length, 'partial cannot be reported as complete');
  const reloaded = await f.pack.load(retained, new AbortController().signal);
  assert.equal(f.calls.filter(url => url.startsWith(ROOT)).length, count,
    'failed neighbor is not requested again; bitmap/metadata reused');
  assert.equal(reloaded.filter(image => image.source.id === 'swissimage').length, 1);
  f.pack.retry(); assert.notEqual(f.pack.plan(parent, v).blocked, true);
  f.pack.dispose();
});

test('stable regional identity refreshes WorldCover fallback when base await-stream becomes ready', async () => {
  const allowStreamRef = { allow: false };
  const pack = seamRegionalPack({ allowStreamRef });
  const cold = pack.plan(seamParent, seamRegional);
  assert.equal(cold.regional, true);
  assert.equal(cold.fallbackPlan?.awaitStream, true);
  assert.match(cold.fallbackPlan.key, /\/await-stream$/);
  const coldKey = cold.key;
  const coldFbKey = cold.fallbackPlan.key;

  // Same pose / unchanged base: sticky keeps identity and fallback membership.
  const same = pack.plan(seamParent, seamRegional);
  assert.equal(same, cold);
  assert.equal(same.key, coldKey);
  assert.equal(same.fallbackPlan.key, coldFbKey);

  allowStreamRef.allow = true;
  // Warm remotes under the sticky regional epoch without clearing regional identity.
  await pack.load({ ...cold.fallbackPlan, regional: undefined }, new AbortController().signal);
  assert.ok(pack.stats().ready > 0);

  const promoted = pack.plan(seamParent, seamRegional);
  assert.equal(promoted.regional, true);
  assert.notEqual(promoted, cold);
  assert.notEqual(promoted.key, coldKey, 'fallback membership must change publication key');
  assert.notEqual(promoted.fallbackPlan?.awaitStream, true);
  assert.ok(promoted.fallbackPlan?.key.startsWith('stream/'), 'fallback tracks ready WorldCover stream');
  assert.notEqual(promoted.fallbackPlan.key, coldFbKey);
  assert.deepEqual(
    promoted.tiles.filter(item => item.fallback).map(item => item.tile.key),
    promoted.fallbackPlan.tiles.map(item => item.tile.key),
  );

  // Unchanged ready base: sticky retains without churn.
  const again = pack.plan(seamParent, seamRegional);
  assert.equal(again, promoted);
  pack.dispose();
});

test('regional fallback refresh still honors camera cancellation', async () => {
  const allowStreamRef = { allow: false };
  const pack = seamRegionalPack({ allowStreamRef });
  const cold = pack.plan(seamParent, seamRegional);
  assert.equal(cold.fallbackPlan?.awaitStream, true);
  const abort = new AbortController();
  abort.abort(new Error('camera moved'));
  await assert.rejects(pack.load(cold, abort.signal), /camera moved/);
  assert.equal(pack.stats().regionalFailures, 0);

  allowStreamRef.allow = true;
  await pack.load({ ...cold.fallbackPlan, regional: undefined }, new AbortController().signal);
  const promoted = pack.plan(seamParent, seamRegional);
  assert.ok(promoted.fallbackPlan?.key.startsWith('stream/'));
  const moved = new AbortController();
  moved.abort(new Error('camera moved'));
  await assert.rejects(pack.load(promoted, moved.signal), /camera moved/);
  assert.equal(pack.stats().regionalFailures, 0);
  pack.dispose();
});
