import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createIndexedImageryPack, createGlobalImageryPack } from '../env/browser/indexed-imagery-pack.mjs';
import { imageryTileAt } from '../engine/world/planet-surface-source.mjs';
import { BMNG_PACK } from '../engine/world/bmng-source.mjs';
import { BMNG_PYRAMID_RECIPE } from '../engine/world/bmng-pyramid-source.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const root = '/assets/world/imagery/nasa-bmng-august/tiles-lod';
test('ordinary global factory selects the pyramid level before any IO and after cache retirement', () => {
  const pack = createGlobalImageryPack({ fetch: () => assert.fail('height selection is pure') });
  for (const [height, zoom] of [[20000, 7], [200000, 6], [1000000, 4], [6400000, 1]]) assert.equal(pack.zoomForHeight(height), zoom);
  assert.equal(pack.maximumHeight, 10000000); assert.equal(pack.stats().rootReady, false);
  pack.clear(); assert.equal(pack.zoomForHeight(200000), 6);
});
function fixture() {
  const files = new Map(), requests = [], levels = {};
  const put = (file, value) => {
    const bytes = Buffer.from(JSON.stringify(value)); files.set(`${root}/${file}`, bytes);
    return { file, bytes: bytes.length, sha256: hash(bytes) };
  };
  for (let z = 1; z <= 7; z++) {
    const columns = {}, count = 2 ** z;
    for (let x = 0; x < count * 2; x++) columns[`${z}/${x}`] = {
      file: `columns/${z}/${x}.json`, bytes: 4, sha256: 'a'.repeat(64),
    };
    for (const x of [0, count * 2 - 1]) {
      const tiles = {};
      for (let y = 0; y < count; y++) tiles[`imagery/${z}/${x}/${y}`] = {
        file: `${z}/${x}/${y}.jpg`, bytes: 4, sha256: 'b'.repeat(64),
      };
      columns[`${z}/${x}`] = put(`columns/${z}/${x}.json`, { version: 1, tiles });
    }
    levels[z] = put(`levels/${z}.json`, { version: 1, zoom: z, columns });
  }
  const manifest = { version: 3, status: 'complete', sourceSha256: BMNG_PACK.sourceSha256,
    baseManifestSha256: BMNG_PACK.sha256, recipe: BMNG_PYRAMID_RECIPE, minZoom: 1, maxZoom: 7, tileSize: 512, levels };
  put('manifest.json', manifest);
  const pack = createIndexedImageryPack({ root, maximumHeight: 10000000, fetch: async url => {
    requests.push(url); const bytes = files.get(url.split('?')[0]);
    if (!bytes) throw Error('Unexpected imagery index'); return new Response(bytes);
  } });
  return { pack, files, manifest, requests, put };
}

test('hierarchical imagery addresses all seven levels, poles and date seam with bounded metadata residency', async () => {
  const h = fixture();
  for (let z = 7; z >= 1; z--) for (const [lat, lon] of [[90, -180], [-90, 179.99]]) {
    const tile = imageryTileAt(lat, lon, z), entry = await h.pack.entry(tile);
    assert.equal(entry.file, `${z}/${tile.x}/${tile.y}.jpg`);
    assert.ok(h.pack.stats().levels <= 2); assert.ok(h.pack.stats().columns <= 4);
  }
  assert.equal(h.requests.filter(url => url.endsWith('/manifest.json')).length, 1);
  assert.equal(h.requests.length, 1 + 7 + 14);
  assert.equal(h.pack.zoomForHeight(20000), 7);
  assert.equal(h.pack.zoomForHeight(200000), 6);
  assert.equal(h.pack.zoomForHeight(1000000), 4);
  assert.equal(h.pack.zoomForHeight(10000000), 1);
  assert.equal(h.pack.maximumHeight, 10000000);
  h.pack.clear(); assert.deepEqual(h.pack.stats(), { rootReady: false, columns: 0, levels: 0 });
});

test('hierarchical catalog rejects missing levels, foreign base generation and corrupt level bytes', async () => {
  for (const mutate of [m => { delete m.levels[3]; }, m => { m.baseManifestSha256 = 'c'.repeat(64); }]) {
    const h = fixture(); mutate(h.manifest); h.put('manifest.json', h.manifest);
    await assert.rejects(h.pack.entry(imageryTileAt(0, -180, 1)), /Incomplete/);
    assert.equal(h.requests.length, 1);
  }
  const bad = fixture(); bad.files.set(`${root}/levels/1.json`, Buffer.from('{}'));
  await assert.rejects(bad.pack.entry(imageryTileAt(0, -180, 1)), /integrity/);
  assert.equal(bad.pack.stats().levels, 0); assert.equal(bad.pack.stats().columns, 0);
});

test('level schema/coverage and tile paths are checked in addition to SHA', async () => {
  for (const value of [{ version: 1, zoom: 2, columns: {} }, { version: 1, zoom: 1, columns: {} }]) {
    const h = fixture(); h.manifest.levels[1] = h.put('levels/1.json', value); h.put('manifest.json', h.manifest);
    await assert.rejects(h.pack.entry(imageryTileAt(0, -180, 1)), /level/);
  }
});
