import test from 'node:test';
import assert from 'node:assert/strict';
import { createProgressivePhotoSource } from '../env/browser/progressive-photo-source.mjs';
import { planetImageryTileAt } from '../engine/world/planet-imagery-grid.mjs';

const root = '/world-data/imagery-detail/worldcover-annual-v2';
const tiles = [139.76, 139.8].map(lon => ({ tile: planetImageryTileAt(35.68, lon, 14) }));
function fixture() {
  const lifetime = new AbortController();
  let requests = 0, status = 200, badImage = null;
  const source = createProgressivePhotoSource({ root, signal: lifetime.signal,
    pack: { load: async plan => plan.tiles.map(item => {
      if (item.tile.key === badImage) throw Error('cached PNG integrity');
      return { tile: item.tile, image: {} };
    }) },
    fetch: async url => {
      requests++;
      if (status !== 200) return new Response('', { status });
      const [, z, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
      const key = `imagery/${z}/${x}/${y}`;
      return new Response(JSON.stringify({ root, key, status: 'ready', entry: { key } }),
        { headers: { 'Content-Type': 'application/json' } });
    } });
  return { source, lifetime, requests: () => requests, fail: () => { status = 502; },
    corrupt: key => { badImage = key; } };
}

test('view work deadline retains acquired photos; it is distinct from camera cancellation', async () => {
  const f = fixture(), work = new AbortController(), camera = new AbortController();
  const timeout = new DOMException('view work budget', 'TimeoutError');
  const result = await f.source.load({ key: 'window', tiles, signal: work.signal,
    cancelSignal: camera.signal, onProgress: async () => work.abort(timeout) });
  assert.equal(result.error, timeout); assert.equal(result.images.length, 1);
  assert.equal(f.requests(), 1); assert.equal(f.source.stats().ready, 1);
  assert.equal(f.source.stats().failed, 1); assert.equal(f.source.blocked('window'), true);
  assert.equal(camera.signal.aborted, false);
});

test('true cancellation is not converted to a partial success or failed provider', async () => {
  const f = fixture(), camera = new AbortController(), error = new Error('camera moved');
  await assert.rejects(f.source.load({ key: 'window', tiles, signal: camera.signal,
    onProgress: async () => camera.abort(error) }), reason => reason === error);
  assert.equal(f.requests(), 1); assert.equal(f.source.stats().failed, 0);
});

test('metadata and failed-window state are bounded independently of image residency', async () => {
  const f = fixture(), signal = new AbortController().signal;
  for (let i = 0; i < 80; i++) {
    const item = { tile: planetImageryTileAt(35.68, i, 14) };
    await f.source.load({ key: `ready/${i}`, tiles: [item], signal });
  }
  assert.equal(f.source.stats().ready, 64);
  f.fail();
  for (let i = 0; i < 80; i++) await f.source.load({ key: `failed/${i}`, tiles, signal });
  assert.equal(f.source.stats().failed, 64);
  f.source.retry(); assert.equal(f.source.stats().failed, 0);
  assert.ok(f.source.stats().ready <= 64);
  f.source.clear(); assert.equal(f.source.stats().ready, 0);
  await assert.rejects(f.source.load({ key: 'too many', tiles: Array(9).fill(tiles[0]), signal }), /budget/);
  f.lifetime.abort(new Error('owner disposed'));
  await assert.rejects(f.source.load({ key: 'empty', tiles: [], signal }), /owner disposed/);
});

test('cached visible edge publishes before an earlier missing tile is requested', async () => {
  const f = fixture(), signal = new AbortController().signal;
  await f.source.load({ key: 'old-view', tiles: [tiles[1]], signal });
  const count = f.requests(); f.fail();
  let published = false;
  const result = await f.source.load({ key: 'moved-view', tiles, signal,
    onProgress: async images => {
      assert.equal(f.requests(), count, 'known visible photo precedes all missing metadata');
      assert.equal(images[0].tile.key, tiles[1].tile.key); published = true;
    } });
  assert.equal(published, true); assert.equal(result.images[0].tile.key, tiles[1].tile.key);
  assert.match(result.error.message, /502/);
});

test('cached-first scheduling still returns the original geographic layer order', async () => {
  const f = fixture(), signal = new AbortController().signal;
  await f.source.load({ key: 'old-view', tiles: [tiles[1]], signal });
  const result = await f.source.load({ key: 'new-view', tiles, signal });
  assert.deepEqual(result.images.map(image => image.tile.key), tiles.map(item => item.tile.key));
});

test('one corrupt cached image does not hide another verified resident neighbor', async () => {
  const f = fixture(), signal = new AbortController().signal;
  await f.source.load({ key: 'warm', tiles, signal });
  const count = f.requests(); f.corrupt(tiles[0].tile.key);
  const result = await f.source.load({ key: 'revisit', tiles, signal });
  assert.equal(f.requests(), count, 'no recook when checking known entries');
  assert.equal(result.images.length, 1); assert.equal(result.images[0].tile.key, tiles[1].tile.key);
  assert.match(result.error.message, /integrity/);
  assert.equal(f.source.stats().ready, 1); assert.equal(f.source.stats().failed, 1);
});
