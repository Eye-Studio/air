import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createFineReliefLoader, loadFineRelief } from '../env/browser/fine-relief.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { fineReliefPlan } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_BYTES, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';

const root = new URL('../assets/world/terrain/global/', import.meta.url);
const available = existsSync(new URL('tiles-60s/manifest.json', root));
const base = () => decodeGlobalRelief(readFileSync(new URL('relief-10min.airdem', root)));
const read = url => readFileSync(new URL(`..${url}`, import.meta.url));
const location = (lon = 9.5) => ({ lat: 46.5, lon, radius: 6371000 });
const parentGlobal = () => decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
const digest = async bytes => {
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, value => value.toString(16).padStart(2, '0')).join('');
};
const encodedWindow = plan => plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
  values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) => {
    const gx = ((x * 300 + n % TILE_SIZE - 1) % 21600 + 21600) % 21600;
    const gy = y * 300 + Math.floor(n / TILE_SIZE) - 1;
    return 1500 + Math.sin(gx / 23) * 400 + Math.cos(gy / 17) * 300;
  }) }));
async function manifestFor(plan, bytes) {
  const tiles = {};
  for (let i = 0; i < plan.tiles.length; i++) {
    const { x, y } = plan.tiles[i];
    const file = `${x}/${y}.airtile`;
    tiles[`relief60/${x}/${y}`] = { file, bytes: TILE_BYTES, sha256: await digest(bytes[i]) };
  }
  return { tiles };
}

test('cached HTTP 404 on verified tile reloads once then validates', async () => {
  const requests = [];
  const plan = fineReliefPlan(46.5, 9.5);
  const windowBytes = encodedWindow(plan);
  const manifest = await manifestFor(plan, windowBytes);
  const first = plan.tiles[0];
  let tileReads = 0;
  const fetchPort = async (url, init) => {
    requests.push({ url, init });
    const path = url.split('/tiles-60s/')[1];
    if (path === `${first.x}/${first.y}.airtile`) {
      tileReads += 1;
      if (init.cache === 'force-cache') return new Response('', { status: 404 });
      return new Response(windowBytes[0]);
    }
    const idx = plan.tiles.findIndex(({ x, y }) => path === `${x}/${y}.airtile`);
    if (idx !== -1) return new Response(windowBytes[idx]);
    throw Error(`Unexpected fine relief fetch ${url}`);
  };
  await loadFineRelief(parentGlobal(), { ...location(), fetch: fetchPort, residency: {
    getManifest: () => manifest, setManifest: () => {}, getTile: () => undefined, setTile: () => {},
  } });
  assert.equal(tileReads, 2);
  const tileRequests = requests.filter(entry => entry.url.endsWith(`${first.x}/${first.y}.airtile`));
  assert.deepEqual(tileRequests.map(entry => entry.init.cache), ['force-cache', 'reload']);
  assert.equal(tileRequests[0].url, tileRequests[1].url);
});

test('persistent HTTP 404 on manifest is terminal after one reload', async () => {
  const requests = [];
  await assert.rejects(loadFineRelief(parentGlobal(), { ...location(), fetch: async (url, init) => {
    requests.push({ url, init });
    if (url.endsWith('manifest.json')) return new Response('', { status: 404 });
    throw Error('Unexpected fetch after terminal manifest 404');
  } }), /Fine relief HTTP 404 · manifest\.json · cache reload/);
  assert.equal(requests.filter(entry => entry.url.endsWith('manifest.json')).length, 2);
  assert.equal(requests.filter(entry => entry.init.cache === 'reload').length, 1);
});

test('integrity failure after reload does not fetch again', async () => {
  const plan = fineReliefPlan(46.5, 9.5);
  const bytes = encodedWindow(plan);
  const corrupt = Uint8Array.from(bytes[0]); corrupt[corrupt.length - 1] ^= 1;
  const manifest = await manifestFor(plan, bytes);
  const requests = [];
  const first = plan.tiles[0];
  await assert.rejects(loadFineRelief(parentGlobal(), { ...location(), fetch: async (url, init) => {
    requests.push({ url, init });
    if (url.endsWith(`${first.x}/${first.y}.airtile`)) {
      if (init.cache === 'force-cache') return new Response('', { status: 404 });
      return new Response(corrupt);
    }
    const idx = plan.tiles.findIndex(({ x, y }) => url.endsWith(`${x}/${y}.airtile`));
    if (idx !== -1) return new Response(bytes[idx]);
    throw Error(`Unexpected fetch ${url}`);
  }, residency: {
    getManifest: () => manifest, setManifest: () => {}, getTile: () => undefined, setTile: () => {},
  } }), /integrity/);
  assert.equal(requests.filter(entry => entry.url.includes('.airtile')).length, 2);
});

test('non-404 HTTP errors are not retried', async () => {
  const requests = [];
  await assert.rejects(loadFineRelief(parentGlobal(), { ...location(), fetch: async (url, init) => {
    requests.push({ url, init });
    return new Response('', { status: 503 });
  } }), /Fine relief HTTP 503 · manifest\.json · cache force-cache/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].init.cache, 'force-cache');
});

test('moving fine residency reuses verified shared tiles and bounds retained memory',
  { skip: !available && 'Permanent global60s pack absent' }, async () => {
    const requests = [];
    const loader = createFineReliefLoader({ fetch: async url => {
      requests.push(url); return new Response(read(url));
    } });
    const parent = base();
    const first = await loader.load(parent, location());
    assert.equal(requests.length, 5);
    const same = await loader.load(parent, location());
    assert.equal(requests.length, 5);
    assert.equal(first.sampleHeight(46.5, 9.5), same.sampleHeight(46.5, 9.5));
    const next = await loader.load(parent, location(14.5));
    assert.equal(requests.length, 7, 'only two entering tiles, no manifest reread');
    assert.notEqual(first.detail.x, next.detail.x);
    for (const lon of [19.5, 24.5, 29.5, 34.5]) {
      await loader.load(parent, location(lon));
      assert.ok(loader.residentTileCount <= 8);
    }
    assert.equal(requests.filter(url => url.endsWith('manifest.json')).length, 1);
    assert.equal(await loader.load(parent, { ...location(), lat: 90 }), parent);
    loader.dispose();
    assert.equal(loader.residentTileCount, 0);
    await assert.rejects(loader.load(parent, location()), /disposed/);
  });

test('failed integrity is never retained and a later explicit retry can succeed',
  { skip: !available && 'Permanent global60s pack absent' }, async () => {
    let corrupt = true, reads = 0;
    const loader = createFineReliefLoader({ fetch: async url => {
      const bytes = read(url);
      if (url.endsWith('.airtile')) {
        reads++;
        if (corrupt) bytes[bytes.length - 1] ^= 1;
      }
      return new Response(bytes);
    } });
    await assert.rejects(loader.load(base(), location()), /integrity/);
    assert.equal(loader.residentTileCount, 0);
    corrupt = false;
    await loader.load(base(), location());
    assert.equal(reads, 5);
    loader.dispose();
  });

test('concurrent callers are rejected and disposal aborts the owned transfer', async () => {
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const loader = createFineReliefLoader({ fetch: async (_url, { signal }) => {
    entered();
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  } });
  const pending = loader.load({}, location());
  await started;
  await assert.rejects(loader.load({}, location()), /already in progress/);
  loader.dispose();
  await assert.rejects(pending, /disposed/);
  assert.equal(loader.residentTileCount, 0);
});
