import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createStreamedDetailPack } from '../env/browser/streamed-detail-imagery.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';

const ROOT = '/world-data/imagery-detail/worldcover-annual-v3';
const bytes = Buffer.from('global-progressive-photo');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const tile = worldcoverOutputTileAt(35.68, 139.76, 12), span = tile.bounds.lonMax - tile.bounds.lonMin;
const latitude = (tile.bounds.latMin + tile.bounds.latMax) / 2;
const view = { latitude, longitude: tile.bounds.lonMax, height: 4500,
  footprintBounds: { latMin: latitude - span / 4, latMax: latitude + span / 4,
    lonMin: tile.bounds.lonMax - span / 4, lonMax: tile.bounds.lonMax + span / 4 } };
const parent = imageryWindowAt(view.latitude, view.longitude, 7);

function fixture(t, { status = 200, gate } = {}) {
  const calls = [];
  let failure = status !== 200, metadata = 0, failParents = false;
  const pack = createStreamedDetailPack({
    catalog: { version: 1, status: 'partial-source-integration', tiles: [] },
    fetch: async url => {
      calls.push(url);
      assert.ok(url.startsWith(ROOT), 'not a regional demonstration');
      if (!url.endsWith('.json')) return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
      const [, z, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
      metadata++;
      if (failParents && Number(z) < plan.zoom) return new Response('', { status: 502 });
      if (metadata > 1 && failure) {
        await gate;
        return new Response('', { status });
      }
      const key = `imagery/${z}/${x}/${y}`;
      return new Response(JSON.stringify({ status: 'ready', root: ROOT, key,
        entry: { key, file: `tiles/${z}/${x}/${y}.png`, bytes: bytes.length, sha256 } }),
      { headers: { 'Content-Type': 'application/json' } });
    }, decode: async () => ({ width: 512, height: 512, close() {} }),
  });
  t.after(() => pack.dispose());
  const plan = pack.plan(parent, view);
  assert.equal(plan.regional, undefined); assert.equal(plan.streamed, true);
  assert.equal(plan.tiles.filter(item => item.tile.zoom === plan.zoom).length, 2);
  assert.ok(plan.tiles.length > 2 && plan.tiles.length <= 8);
  return { pack, plan, calls, metadata: () => metadata, recover: () => { failure = false; failParents = false; },
    failParents: () => { failParents = true; } };
}

for (const status of [502, 404]) {
  test(`global source publishes and retains a verified tile before a stalled HTTP${status} neighbor`, async t => {
    let release, published;
    const gate = new Promise(resolve => { release = resolve; });
    const first = new Promise(resolve => { published = resolve; });
    const f = fixture(t, { status, gate });
    const load = f.pack.load(f.plan, new AbortController().signal, async images => {
      assert.equal(images.length, 1);
      assert.equal(f.metadata(), 1, 'verified PNG must publish before neighbor preparation');
      published();
    });
    await first; release();
    const images = await load;
    assert.equal(images.length, 1); assert.equal(f.pack.stats().failedWindows, 1);
    assert.equal(f.pack.stats().unavailable, status === 404);
    const retained = f.pack.plan(parent, view), count = f.calls.length;
    assert.equal(retained.blocked, true); assert.equal(retained.tiles.length, 1);
    assert.equal(retained.expectedLayerCount, f.plan.tiles.length);
    const kept = await f.pack.load(retained, new AbortController().signal);
    assert.equal(kept[0].image, images[0].image);
    assert.equal(f.calls.length, count, 'blocked source does not refetch or recook on every frame');
    f.recover(); f.pack.retry();
    const retry = f.pack.plan(parent, view), before = f.metadata();
    assert.notEqual(retry.blocked, true);
    assert.equal((await f.pack.load(retry, new AbortController().signal)).length, f.plan.tiles.length);
    assert.equal(f.metadata(), before + f.plan.tiles.length - 1, 'only missing photos need metadata after explicit retry');
    assert.equal(f.pack.stats().failedWindows, 0);
  });
}

test('global publication errors propagate unchanged without poisoning acquisition', async t => {
  const f = fixture(t), error = new Error('GPU rejected upload');
  await assert.rejects(f.pack.load(f.plan, new AbortController().signal, async () => { throw error; }), reason => reason === error);
  assert.equal(f.metadata(), 1); assert.equal(f.pack.stats().failedWindows, 0);
  assert.equal(f.pack.stats().unavailable, false); assert.equal(f.pack.stats().ready, 1);
});

test('global view cancellation during publication rejects before next metadata request', async t => {
  const f = fixture(t), abort = new AbortController(), error = new Error('camera moved');
  await assert.rejects(f.pack.load(f.plan, abort.signal, async () => { abort.abort(error); }), reason => reason === error);
  assert.equal(f.metadata(), 1); assert.equal(f.pack.stats().failedWindows, 0);
  assert.equal(f.pack.stats().unavailable, false);
});

test('fine photos publish before cold parents, but the final atlas remains coarse-to-fine', async t => {
  const f = fixture(t), published = [];
  const images = await f.pack.load(f.plan, new AbortController().signal, async images => {
    published.push(images.map(image => image.tile.zoom));
    assert.deepEqual(images.map(image => image.tile.key),
      f.plan.tiles.filter(item => images.some(image => image.tile.key === item.tile.key)).map(item => item.tile.key));
  });
  const requests = f.calls.filter(url => url.endsWith('.json')).map(url => Number(url.match(/tiles\/(\d+)/)[1]));
  const fineCount = f.plan.tiles.filter(item => item.tile.zoom === f.plan.zoom).length;
  assert.ok(requests.slice(0, fineCount).every(zoom => zoom === f.plan.zoom));
  assert.ok(requests.slice(fineCount).every(zoom => zoom < f.plan.zoom));
  assert.deepEqual(published[0], [f.plan.zoom]);
  assert.deepEqual(images.map(image => image.tile.key), f.plan.tiles.map(item => item.tile.key));
  assert.ok(images[0].tile.zoom < images.at(-1).tile.zoom);
});

test('a failed coarse parent retains all good fine photos and retry fetches only missing parents', async t => {
  const f = fixture(t); f.failParents();
  const images = await f.pack.load(f.plan, new AbortController().signal);
  const fineCount = f.plan.tiles.filter(item => item.tile.zoom === f.plan.zoom).length;
  assert.equal(images.length, fineCount);
  assert.ok(images.every(image => image.tile.zoom === f.plan.zoom));
  assert.equal(f.pack.stats().failedWindows, 1);
  const retained = f.pack.plan(parent, view), count = f.calls.length;
  assert.equal(retained.blocked, true);
  assert.equal((await f.pack.load(retained, new AbortController().signal)).length, fineCount);
  assert.equal(f.calls.length, count);
  f.recover(); f.pack.retry();
  const before = f.metadata();
  assert.equal((await f.pack.load(f.pack.plan(parent, view), new AbortController().signal)).length, f.plan.tiles.length);
  assert.equal(f.metadata() - before, f.plan.tiles.length - fineCount);
});
