import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
const context = vm.createContext({ window: {}, Uint8Array, AbortController, setTimeout, clearTimeout });
vm.runInContext(readFileSync(new URL('../env/browser/terrain-tile-port.js', import.meta.url), 'utf8'), context);
const { create } = context.window.EngineTerrainBrowserTilePort;
const bytes = new Uint8Array([1, 2, 3]);
const sha = createHash('sha256').update(bytes).digest('hex');
const coordinate = { z: 2, x: 1, y: 1 };
function options(extra = {}) {
  return { rootUrl: '/assets/terrain', expectedSha: () => sha, crypto: webcrypto,
    fetch: async () => new Response(bytes), decode: async (b) => b, ...extra };
}

test('tile port verifies SHA before numeric decode with bounded URL coordinates', async () => {
  let url;
  const port = create(options({ fetch: async (u) => { url = u; return new Response(bytes); } }));
  assert.deepEqual(await port.loadTile(coordinate), bytes);
  assert.equal(url, '/assets/terrain/2/1/1.png');
  await assert.rejects(port.loadTile({ ...coordinate, x: '../' }), /coordinates/);
});

test('integrity and HTTP failures never invoke decoder', async () => {
  let decoded = 0;
  const port = create(options({ expectedSha: () => '0'.repeat(64), decode: async () => decoded++ }));
  await assert.rejects(port.loadTile(coordinate), /SHA256 mismatch/);
  assert.equal(decoded, 0);
  await assert.rejects(create(options({ fetch: async () => new Response(null, { status: 404 }) })).loadTile(coordinate), /404/);
  await assert.rejects(create(options({ expectedSha: () => null })).loadTile(coordinate), /SHA256 missing/);
});

test('encoded budget cancels both header overflow and streamed overflow', async () => {
  let cancelled = 0;
  for (const withHeader of [false, true]) {
    const stream = new ReadableStream({ start(c) { if (!withHeader) c.enqueue(new Uint8Array(1024 * 1024 + 1)); },
      cancel() { cancelled++; } });
    const port = create(options({ fetch: async () => new Response(stream, {
      headers: withHeader ? { 'content-length': '1048577' } : {},
    }) }));
    await assert.rejects(port.loadTile(coordinate), /byte budget/);
  }
  assert.equal(cancelled, 2);
});

test('timeout and external cancellation release a stalled body read', async () => {
  for (const external of [false, true]) {
    let cancelled = false;
    const controller = new AbortController();
    const stream = new ReadableStream({ cancel() { cancelled = true; } });
    const port = create(options({ timeoutMs: external ? 1000 : 10, fetch: async () => new Response(stream) }));
    const pending = port.loadTile({ ...coordinate, signal: controller.signal });
    const rejected = assert.rejects(pending, external ? /stop/ : /timeout/);
    if (external) setTimeout(() => controller.abort(new Error('stop')), 5);
    await rejected;
    assert.equal(cancelled, true);
  }
});

test('preabort and invalid signal never fetch', async () => {
  let calls = 0;
  const port = create(options({ fetch: async () => calls++ }));
  const controller = new AbortController(); controller.abort(new Error('stopped'));
  await assert.rejects(port.loadTile({ ...coordinate, signal: controller.signal }), /stopped/);
  await assert.rejects(port.loadTile({ ...coordinate, signal: {} }), /signal/);
  assert.equal(calls, 0);
});

test('HTTP and overflow rejection do not await a stuck stream cancellation', async () => {
  for (const status of [200, 404]) {
    let cancelled = false;
    const stream = new ReadableStream({ cancel() { cancelled = true; return new Promise(() => {}); } });
    const port = create(options({ timeoutMs: 50, fetch: async () => new Response(stream, {
      status, headers: { 'content-length': '1048577' },
    }) }));
    await assert.rejects(port.loadTile(coordinate), status === 404 ? /404/ : /byte budget/);
    assert.equal(cancelled, true);
  }
});

test('stalled decoder returns timeout but holds host slots until actual terminal', async () => {
  const resolutions = [];
  const port = create(options({ timeoutMs: 10, decode: () => new Promise((r) => resolutions.push(r)) }));
  await Promise.all([assert.rejects(port.loadTile(coordinate), /timeout/),
    assert.rejects(port.loadTile(coordinate), /timeout/)]);
  await assert.rejects(create(options()).loadTile(coordinate), /concurrency exhausted/);
  for (const resolve of resolutions) resolve(bytes);
  await new Promise((r) => setImmediate(r));
  const pending = port.loadTile(coordinate);
  const rejected = assert.rejects(pending, /timeout/);
  await rejected;
  resolutions.at(-1)(bytes);
});

test('empty chunk churn is bounded', async () => {
  let cancelled = false;
  const stream = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(0)); }, cancel() { cancelled = true; } });
  const port = create(options({ fetch: async () => new Response(stream) }));
  await assert.rejects(port.loadTile(coordinate), /chunk budget/);
  assert.equal(cancelled, true);
});
