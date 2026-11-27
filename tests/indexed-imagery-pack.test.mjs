import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createIndexedImageryPack } from '../env/browser/indexed-imagery-pack.mjs';
import { imageryTileAt } from '../engine/world/planet-surface-source.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const root = '/assets/world/imagery/nasa-bmng-august/tiles';
function fixture(options = {}) {
  const requests = [], files = new Map(), columns = {};
  for (let x = 0; x < 256; x++) {
    const tiles = {};
    for (let y = 0; y < 128; y++) tiles[`imagery/7/${x}/${y}`] = {
      file: `7/${x}/${y}.jpg`, bytes: 4, sha256: 'a'.repeat(64),
    };
    const file = `columns/7/${x}.json`, bytes = Buffer.from(JSON.stringify({ version: 1, tiles }, null, 2) + '\n');
    assert.ok(bytes.length <= 65536);
    files.set(`${root}/${file}`, bytes);
    columns[`7/${x}`] = { file, bytes: bytes.length, sha256: hash(bytes) };
  }
  const manifest = { version: 2, status: 'complete', zoom: 7, tileSize: 512,
    recipe: 'bmng-erp7-linear-bilinear-v1', sourceSha256: 'b'.repeat(64), columns };
  const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  assert.ok(bytes.length <= 65536, 'actual pretty-printed global index fits browser budget');
  files.set(`${root}/manifest.json`, bytes);
  const pack = createIndexedImageryPack({ root, maxColumns: 2, fetch: async (url, init) => {
    requests.push({ url, init });
    const file = files.get(url.split('?')[0]);
    if (!file) throw Error('Unexpected external request');
    return new Response(file);
  }, ...options });
  return { pack, files, requests, manifest };
}

test('global indexed pack lazily loads bounded columns across poles/date line and evicts by LRU', async () => {
  const { pack, requests } = fixture();
  assert.equal(requests.length, 0);
  for (const [lat, lon] of [[90, -180], [-90, 179.99], [0, 0], [1, 1]]) {
    const tile = imageryTileAt(lat, lon, 7), entry = await pack.entry(tile);
    assert.equal(entry.file, `7/${tile.x}/${tile.y}.jpg`); assert.equal(entry.root, root);
    assert.ok(pack.stats().columns <= 2);
  }
  assert.equal(requests.filter(r => r.url.endsWith('manifest.json')).length, 1);
  assert.equal(requests.length, 4, 'last two positions share a column');
  assert.equal(requests[0].init.cache, 'no-cache');
  assert.equal(requests[1].init.cache, 'force-cache');
  await pack.entry(imageryTileAt(90, -180, 7));
  assert.equal(requests.length, 5, 'evicted column is revalidated');
  pack.clear(); assert.deepEqual(pack.stats(), { columns: 0, levels: 0, rootReady: false });
});

test('partial global generations and foreign paths reject without tile IO', async () => {
  const h = fixture(); h.manifest.status = 'partial';
  h.files.set(`${root}/manifest.json`, Buffer.from(JSON.stringify(h.manifest)));
  await assert.rejects(h.pack.entry(imageryTileAt(0, 0, 7)), /Incomplete/);
  assert.equal(h.requests.length, 1);
  const bad = fixture(); bad.manifest.columns['7/0'].file = '../outside.json';
  bad.files.set(`${root}/manifest.json`, Buffer.from(JSON.stringify(bad.manifest)));
  await assert.rejects(bad.pack.entry(imageryTileAt(0, 0, 7)), /column entry/);
  assert.throws(() => createIndexedImageryPack({ root: 'https://other.example' }), /root/);
});

test('column SHA and exact coverage are verified before caching', async () => {
  const h = fixture(), tile = imageryTileAt(0, 0, 7);
  const path = `${root}/columns/7/${tile.x}.json`;
  h.files.set(path, Buffer.from('{}'));
  await assert.rejects(h.pack.entry(tile), /integrity/);
  assert.equal(h.pack.stats().columns, 0);
  const sparse = fixture();
  const bytes = Buffer.from(JSON.stringify({ version: 1, tiles: {} }));
  sparse.files.set(path, bytes);
  sparse.manifest.columns[`7/${tile.x}`] = { file: `columns/7/${tile.x}.json`, bytes: bytes.length, sha256: hash(bytes) };
  sparse.files.set(`${root}/manifest.json`, Buffer.from(JSON.stringify(sparse.manifest)));
  await assert.rejects(sparse.pack.entry(tile), /Invalid imagery column/);
});

test('metadata budgets, cancellation and unsupported zoom never start unbounded IO', async () => {
  const h = fixture(), abort = new AbortController(); abort.abort(Error('cancelled'));
  await assert.rejects(h.pack.entry(imageryTileAt(0, 0, 7), abort.signal), /cancelled/);
  assert.equal(await h.pack.entry(imageryTileAt(0, 0, 6)), null);
  assert.equal(h.requests.length, 1, 'catalog determines whether the level exists');
  h.pack.clear();
  h.files.set(`${root}/manifest.json`, Buffer.alloc(65537, 32));
  await assert.rejects(h.pack.entry(imageryTileAt(0, 0, 7)), /budget/);
});

test('failed index fetch reports relative path, status and cache mode without host or query', async () => {
  const h = fixture(), tile = imageryTileAt(46.5, 9.5, 7);
  const columnPath = `columns/7/${tile.x}.json`;
  const pack = createIndexedImageryPack({ root, fetch: async url => {
    if (url.split('?')[0].endsWith(columnPath)) return new Response('', { status: 404 });
    const file = h.files.get(url.split('?')[0]);
    if (!file) throw Error('Unexpected external request');
    return new Response(file);
  } });
  await assert.rejects(pack.entry(tile), error => {
    assert.match(error.message, /Imagery index HTTP 404 · columns\/7\/\d+\.json · cache reload/);
    assert.doesNotMatch(error.message, /https?:\/\/|sha256=|localhost/i);
    return true;
  });
});

test('pinned hash index retries stale HTTP-cache 404 once with reload then validates', async () => {
  const h = fixture(), bytes = h.files.get(`${root}/manifest.json`), requests = [];
  const expectedManifest = { bytes: bytes.length, sha256: hash(bytes) };
  let manifestAttempts = 0;
  const pack = createIndexedImageryPack({ root, expectedManifest, fetch: async (url, init) => {
    requests.push({ url, init });
    if (!url.split('?')[0].endsWith('manifest.json')) {
      const file = h.files.get(url.split('?')[0]);
      if (!file) throw Error('Unexpected external request');
      return new Response(file);
    }
    manifestAttempts += 1;
    if (init.cache === 'force-cache') return new Response('', { status: 404 });
    return new Response(bytes);
  } });
  await pack.entry(imageryTileAt(0, 0, 7));
  assert.equal(manifestAttempts, 2);
  assert.deepEqual(requests.slice(0, 2).map(r => r.init.cache), ['force-cache', 'reload']);
  assert.match(requests[0].url, /manifest\.json\?sha256=/);
  assert.equal(requests[1].url, requests[0].url, 'reload keeps the signed URL unchanged');
});

test('pinned hash index treats reload 404 as terminal without further IO', async () => {
  const h = fixture(), bytes = h.files.get(`${root}/manifest.json`), requests = [];
  const expectedManifest = { bytes: bytes.length, sha256: hash(bytes) };
  const pack = createIndexedImageryPack({ root, expectedManifest, fetch: async (url, init) => {
    requests.push({ url, init });
    if (url.split('?')[0].endsWith('manifest.json')) return new Response('', { status: 404 });
    const file = h.files.get(url.split('?')[0]);
    if (!file) throw Error('Unexpected external request');
    return new Response(file);
  } });
  await assert.rejects(pack.entry(imageryTileAt(0, 0, 7)), /Imagery index HTTP 404 · manifest\.json · cache reload/);
  assert.equal(requests.filter(r => r.url.includes('manifest.json')).length, 2);
  assert.equal(requests.filter(r => r.init.cache === 'reload').length, 1);
});

test('pinned hash index recovery honors abort before reload fetch', async () => {
  const h = fixture(), bytes = h.files.get(`${root}/manifest.json`), requests = [];
  const expectedManifest = { bytes: bytes.length, sha256: hash(bytes) };
  const abort = new AbortController();
  const pack = createIndexedImageryPack({ root, expectedManifest, fetch: async (url, init) => {
    requests.push({ url, init });
    if (url.split('?')[0].endsWith('manifest.json')) {
      if (init.cache === 'force-cache') {
        abort.abort(Error('cancelled'));
        return new Response('', { status: 404 });
      }
    }
    const file = h.files.get(url.split('?')[0]);
    if (!file) throw Error('Unexpected external request');
    return new Response(file);
  } });
  await assert.rejects(pack.entry(imageryTileAt(0, 0, 7), abort.signal), /cancelled/);
  assert.equal(requests.filter(r => r.url.includes('manifest.json')).length, 1);
  assert.equal(requests[0].init.cache, 'force-cache');
});

test('pinned hash index rejects corrupt reload bytes without another fetch', async () => {
  const h = fixture(), bytes = h.files.get(`${root}/manifest.json`), requests = [];
  const expectedManifest = { bytes: bytes.length, sha256: hash(bytes) };
  const corrupt = Buffer.from(bytes); corrupt[0] ^= 1;
  const pack = createIndexedImageryPack({ root, expectedManifest, fetch: async (url, init) => {
    requests.push({ url, init });
    if (!url.split('?')[0].endsWith('manifest.json')) {
      const file = h.files.get(url.split('?')[0]);
      if (!file) throw Error('Unexpected external request');
      return new Response(file);
    }
    if (init.cache === 'force-cache') return new Response('', { status: 404 });
    return new Response(corrupt);
  } });
  await assert.rejects(pack.entry(imageryTileAt(0, 0, 7)), /Imagery index integrity/);
  assert.equal(requests.filter(r => r.url.includes('manifest.json')).length, 2);
});

test('pinned release roots use hash-addressed URLs and reject stale HTTP cache bytes', async () => {
  const h = fixture(), bytes = h.files.get(`${root}/manifest.json`), requests = [];
  const expectedManifest = { bytes: bytes.length, sha256: hash(bytes) };
  const pack = createIndexedImageryPack({ root, expectedManifest, fetch: async url => {
    requests.push(url); return new Response(h.files.get(url.split('?')[0]));
  } });
  await pack.entry(imageryTileAt(0, 0, 7));
  assert.equal(requests[0], `${root}/manifest.json?sha256=${expectedManifest.sha256}`);
  pack.clear();
  const stale = Buffer.from(bytes); stale[stale.length - 1] = 32;
  h.files.set(`${root}/manifest.json`, stale);
  await assert.rejects(pack.entry(imageryTileAt(0, 0, 7)), /integrity/);
  assert.equal(pack.stats().columns, 0);
});
