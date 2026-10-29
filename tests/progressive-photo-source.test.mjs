import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createProgressivePhotoSource } from '../env/browser/progressive-photo-source.mjs';
import { createProgressivePhotoSource as sharedPhotoSource } from '../engine/world/progressive-photo-source.mjs';
import { createPlanetDetailPack } from '../env/browser/planet-detail-imagery.mjs';
import { planetImageryTileAt } from '../engine/world/planet-imagery-grid.mjs';

const root = '/world-data/imagery-detail/worldcover-annual-v2';
const tiles = [139.76, 139.8].map(lon => ({ tile: planetImageryTileAt(35.68, lon, 14) }));

test('browser facade exports the canonical shared acquisition policy without import-time IO', () => {
  assert.equal(createProgressivePhotoSource, sharedPhotoSource);
  const canonical = new URL('../engine/world/progressive-photo-source.mjs', import.meta.url).href;
  const facade = new URL('../env/browser/progressive-photo-source.mjs', import.meta.url).href;
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    const forbidden = () => { throw Error('Import-time host IO'); };
    for (const key of ['fetch', 'setTimeout', 'setInterval', 'requestAnimationFrame',
      'window', 'document', 'navigator', 'OffscreenCanvas', 'createImageBitmap',
      'XMLHttpRequest', 'WebSocket', 'Worker', 'localStorage', 'indexedDB']) {
      Object.defineProperty(globalThis, key, { configurable: true, get: forbidden });
    }
    const shared = await import(${JSON.stringify(canonical)});
    const browser = await import(${JSON.stringify(facade)});
    assert.equal(typeof shared.createProgressivePhotoSource, 'function');
    assert.equal(browser.createProgressivePhotoSource, shared.createProgressivePhotoSource);
  `], { stdio: 'pipe', timeout: 10000 });
});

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

const photoBytes = new Uint8Array([137, 80, 78, 71]);
const photoEntry = { key: tiles[0].tile.key,
  file: `tiles/14/${tiles[0].tile.x}/${tiles[0].tile.y}.png`, bytes: photoBytes.length,
  sha256: createHash('sha256').update(photoBytes).digest('hex') };
const marked = { 'x-air-world-data': '1', 'content-type': 'application/json' };
const metadata = () => new Response(JSON.stringify({ root, key: photoEntry.key,
  status: 'ready', entry: photoEntry }), { headers: marked });
const png = (data = photoBytes) => new Response(data, { headers: { 'content-type': 'image/png' } });
function photoFixture(options = {}) {
  const lifetime = new AbortController(); let decoded = 0;
  const pack = createPlanetDetailPack({ root, crypto: webcrypto,
    fetch: () => assert.fail('progressive transport must reach the PNG loader'),
    decode: async () => { decoded++; return { width: 512, height: 512, close() {} }; } });
  const source = createProgressivePhotoSource({ root, pack, signal: lifetime.signal,
    fetch: async url => url.endsWith('.json') ? metadata() : png(), ...options });
  return { source, pack, decoded: () => decoded, lifetime,
    close() { lifetime.abort(Error('disposed')); pack.dispose(); } };
}
function throttled({ status = 429, headers = {}, cancel = () => {} } = {}) {
  return new Response(new ReadableStream({ cancel }),
    { status, headers: { 'content-type': 'text/html', ...headers } });
}
const oneTile = (signal, extra = {}) => ({ key: 'throttled-window', tiles: [tiles[0]], signal, ...extra });

test('one adapter retries HTML429 metadata and PNG, cancels bodies and retains verified readiness', async () => {
  const calls = new Map(), delays = []; let cancelled = 0;
  const f = photoFixture({ waitForRetry: async (signal, delay) => { signal.throwIfAborted(); delays.push(delay); },
    fetch: async (url, options) => {
      assert.equal(options.credentials, 'omit');
      const count = calls.get(url) || 0; calls.set(url, count + 1);
      if (!count) return throttled({ headers: { 'retry-after': url.endsWith('.json') ? '7' : '999999' },
        cancel: () => { cancelled++; } });
      return url.endsWith('.json') ? metadata() : png();
    } });
  try {
    const signal = new AbortController().signal;
    const result = await f.source.load(oneTile(signal));
    assert.equal(result.error, null); assert.equal(result.images.length, 1);
    assert.deepEqual([...calls.values()], [2, 2]); assert.deepEqual(delays, [7000, 30000]);
    assert.equal(cancelled, 2); assert.equal(f.decoded(), 1);
    assert.deepEqual(f.source.stats(), { unavailable: false, failed: 0, ready: 1 });
    await f.source.load(oneTile(signal));
    assert.deepEqual([...calls.values()], [2, 2]); assert.equal(f.decoded(), 1);
  } finally { f.close(); }
});

test('proxy Retry-After dates, missing/invalid values and small delays stay bounded', async () => {
  for (const [value, expected] of [[null, 3000], ['invalid', 3000], ['0', 3000],
    ['1', 3000], ['999999', 30000], [new Date(Date.now() + 86400000).toUTCString(), 30000],
    ['Wed, 01 Jan 2020 00:00:00 GMT', 3000]]) {
    let calls = 0;
    const f = photoFixture({ waitForRetry: async (_signal, delay) => assert.equal(delay, expected),
      fetch: async url => ++calls === 1 ? throttled({ headers: value === null ? {} : { 'retry-after': value } })
        : url.endsWith('.json') ? metadata() : png() });
    try { assert.equal((await f.source.load(oneTile(new AbortController().signal))).error, null); }
    finally { f.close(); }
  }
});

test('repeated proxy429 hits one shared metadata/PNG deadline and cannot restart without explicit retry', async () => {
  for (const phase of ['metadata', 'png']) {
    let calls = 0, cancelled = 0;
    const f = photoFixture({ deadlineMs: 40,
      waitForRetry: async (signal) => {
        await new Promise(resolve => setTimeout(resolve, 2)); signal.throwIfAborted();
      }, fetch: async url => {
        calls++;
        if (phase === 'png' && url.endsWith('.json')) return metadata();
        return throttled({ cancel: () => { cancelled++; } });
      } });
    try {
      const signal = new AbortController().signal;
      const result = await f.source.load(oneTile(signal));
      assert.match(result.error.name, /TimeoutError/);
      assert.ok(cancelled >= 2); assert.equal(result.images.length, 0); assert.equal(f.decoded(), 0);
      assert.equal(cancelled, calls - (phase === 'png' ? 1 : 0));
      const count = calls; await f.source.load(oneTile(signal));
      assert.equal(calls, count); assert.equal(f.source.blocked('throttled-window'), true);
    } finally { f.close(); }
  }
});

test('PNG throttling shares the already-running metadata deadline, not a fresh source budget', async () => {
  let metadataSignal, pngSignal, metadataCalls = 0;
  const f = photoFixture({ deadlineMs: 40,
    waitForRetry: async signal => { await new Promise(resolve => setTimeout(resolve, 2)); signal.throwIfAborted(); },
    fetch: async (url, options) => {
      if (url.endsWith('.json')) {
        metadataSignal = options.signal;
        return ++metadataCalls === 1 ? throttled() : metadata();
      }
      pngSignal = options.signal; return throttled();
    } });
  try {
    const result = await f.source.load(oneTile(new AbortController().signal));
    assert.equal(result.error, metadataSignal.reason);
    assert.equal(pngSignal.aborted, true); assert.equal(pngSignal.reason, metadataSignal.reason);
    assert.equal(f.decoded(), 0);
  } finally { f.close(); }
});

test('camera cancellation and source disposal interrupt proxy wait even with a distinct work signal', async () => {
  for (const phase of ['metadata', 'png']) for (const dispose of [false, true]) {
    const camera = new AbortController(); let cancelled = 0, started;
    const seen = new Promise(resolve => { started = resolve; });
    const f = photoFixture({ fetch: async url => {
      if (phase === 'png' && url.endsWith('.json')) return metadata();
      return throttled({ cancel: () => { cancelled++; started(); } });
    } });
    try {
      const loading = f.source.load(oneTile(new AbortController().signal, { cancelSignal: camera.signal }));
      await seen;
      if (dispose) f.lifetime.abort(Error('photo owner disposed'));
      else camera.abort(Error('camera moved'));
      await assert.rejects(loading, dispose ? /owner disposed/ : /camera moved/);
      assert.equal(cancelled, 1); assert.equal(f.source.stats().failed, 0); assert.equal(f.decoded(), 0);
    } finally { f.close(); }
  }
});

test('marked malformed429 metadata and PNG fail closed without proxy retry', async () => {
  for (const phase of ['metadata', 'png']) for (const html of [false, true]) {
    let waits = 0, cancelled = 0;
    const f = photoFixture({ waitForRetry: async () => { waits++; },
      fetch: async url => {
        if (phase === 'png' && url.endsWith('.json')) return metadata();
        return html ? throttled({ headers: { 'x-air-world-data': '1' }, cancel: () => { cancelled++; } })
          : new Response('{}', { status: 429, headers: marked });
      } });
    try {
      const result = await f.source.load(oneTile(new AbortController().signal));
      assert.ok(result.error); assert.equal(waits, 0); assert.equal(f.decoded(), 0);
      if (html) assert.equal(cancelled, 1);
      assert.equal(f.source.stats().failed, 1);
    } finally { f.close(); }
  }
});

test('terminal502, invalid provenance and corrupt PNG still require explicit retry and never publish', async () => {
  for (const failure of ['metadata502', 'png502', 'provenance', 'sha']) {
    let broken = true, calls = 0, waits = 0;
    const f = photoFixture({ validate: () => !broken || failure !== 'provenance',
      waitForRetry: async () => { waits++; }, fetch: async url => {
        calls++;
        if (url.endsWith('.json')) return broken && failure === 'metadata502'
          ? new Response('', { status: 502 }) : metadata();
        return broken && failure === 'png502' ? new Response('', { status: 502 })
          : png(broken && failure === 'sha' ? new Uint8Array(4) : photoBytes);
      } });
    try {
      const signal = new AbortController().signal;
      const result = await f.source.load(oneTile(signal));
      assert.ok(result.error); assert.equal(result.images.length, 0); assert.equal(f.decoded(), 0);
      const count = calls; broken = false;
      await f.source.load(oneTile(signal)); assert.equal(calls, count);
      f.source.retry(); assert.equal((await f.source.load(oneTile(signal))).error, null);
      assert.equal(f.decoded(), 1); assert.equal(waits, 0);
    } finally { f.close(); }
  }
});
