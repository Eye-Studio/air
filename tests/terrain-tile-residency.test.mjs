import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const context = vm.createContext({ module: { exports: {} }, Uint8Array, AbortController });
vm.runInContext(readFileSync(new URL('../engine/terrain/tile-residency.js', import.meta.url), 'utf8'), context);
const { create } = context.module.exports;
const size = 256 * 256 * 4;
const tile = () => ({ width: 256, height: 256, channels: 4, data: new Uint8Array(size) });
const coord = (x) => ({ z: 2, x, y: 1 });
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('deduplicates shared loads and owns bounded backing allocations', async () => {
  let calls = 0;
  const backing = new Uint8Array(size * 10);
  const cache = create({ loadTile: async () => { calls++; return { ...tile(), data: backing.subarray(0, size) }; } });
  const [a, b] = await Promise.all([cache.get(coord(0)), cache.get(coord(0))]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  assert.equal(a.data.buffer.byteLength, size);
  assert.equal(cache.stats().bytes, size);
});

test('LRU evicts within byte budget and cache hits refresh age', async () => {
  const calls = [];
  const cache = create({ maxBytes: size * 2, loadTile: async ({ x }) => { calls.push(x); return tile(); } });
  await cache.get(coord(0)); await cache.get(coord(1)); await cache.get(coord(0));
  await cache.get(coord(2)); await cache.get(coord(0)); await cache.get(coord(1));
  assert.deepEqual(calls, [0, 1, 2, 1]);
  assert.equal(cache.stats().bytes, size * 2);
});

test('one cancelled subscriber does not cancel another', async () => {
  let done, hostSignal;
  const cache = create({ loadTile: ({ signal }) => { hostSignal = signal; return new Promise((r) => { done = r; }); } });
  const controller = new AbortController();
  const a = cache.get({ ...coord(0), signal: controller.signal });
  const b = cache.get(coord(0));
  const rejected = assert.rejects(a, { name: 'AbortError' });
  await tick(); controller.abort(); await rejected;
  assert.equal(hostSignal.aborted, false);
  done(tile()); await b;
});

test('clear prevents stale completion from replacing new generation', async () => {
  const resolvers = [];
  const cache = create({ loadTile: () => new Promise((r) => resolvers.push(r)) });
  const old = cache.get(coord(0));
  const rejected = assert.rejects(old, { name: 'AbortError' });
  await tick(); cache.clear(); await rejected;
  const fresh = cache.get(coord(0)); await tick();
  const newer = tile(); newer.data[0] = 9;
  resolvers[1](newer); const result = await fresh;
  resolvers[0](tile()); await tick();
  assert.equal((await cache.get(coord(0))).data[0], 9);
  assert.equal(cache.stats().bytes, result.data.byteLength);
});

test('queue obeys concurrency and cancelled queued request never loads', async () => {
  const resolvers = []; const calls = [];
  const cache = create({ concurrency: 1, loadTile: ({ x }) => { calls.push(x); return new Promise((r) => resolvers.push(r)); } });
  const a = cache.get(coord(0)); const controller = new AbortController();
  const b = cache.get({ ...coord(1), signal: controller.signal });
  const rejected = assert.rejects(b, { name: 'AbortError' });
  const c = cache.get(coord(2)); await tick(); controller.abort(); await rejected;
  assert.deepEqual(calls, [0]); resolvers[0](tile()); await a; await tick();
  assert.deepEqual(calls, [0, 2]); resolvers[1](tile()); await c;
});

test('errors do not poison retry and oversized tiles are never resident', async () => {
  let attempts = 0;
  const cache = create({ loadTile: async () => { if (!attempts++) throw new Error('offline'); return tile(); } });
  await assert.rejects(cache.get(coord(0)), /offline/); await cache.get(coord(0));
  const tiny = create({ maxBytes: size - 1, loadTile: async () => tile() });
  await assert.rejects(tiny.get(coord(0)), /budget/);
  assert.equal(tiny.stats().bytes, 0);
});

test('malformed inputs, preabort and disposal fail observably', async () => {
  const cache = create({ loadTile: async () => ({ ...tile(), data: new Uint8Array(1) }) });
  await assert.rejects(cache.get(coord(0)), /numeric terrain/);
  await assert.rejects(cache.get({ z: 2, x: -1, y: 0 }), /coordinates/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(cache.get({ ...coord(0), signal: controller.signal }), { name: 'AbortError' });
  cache.dispose(); await assert.rejects(cache.get(coord(0)), /disposed/);
  assert.throws(() => create({ loadTile: () => {}, concurrency: 0 }), /concurrency/);
});

test('pending budget is bounded while duplicate subscribers share a slot', async () => {
  let resolve;
  const cache = create({ maxPending: 1, loadTile: () => new Promise((r) => { resolve = r; }) });
  const a = cache.get(coord(0)); const b = cache.get(coord(0));
  await assert.rejects(cache.get(coord(1)), /pending budget/);
  await tick(); resolve(tile()); await Promise.all([a, b]);
  assert.equal(cache.stats().pending, 0);
});

test('cancellation before host invocation prevents any load', async () => {
  let calls = 0;
  const cache = create({ loadTile: async () => { calls++; return tile(); } });
  const controller = new AbortController();
  const pending = cache.get({ ...coord(0), signal: controller.signal });
  const rejected = assert.rejects(pending, { name: 'AbortError' });
  controller.abort(); await rejected; await tick();
  assert.equal(calls, 0);
  assert.equal(cache.stats().tiles, 0);
  assert.equal(cache.stats().running, 0);
});

test('Buffer subviews are copied into owned plain arrays', async () => {
  const backing = Buffer.alloc(size * 10, 7);
  const cache = create({ loadTile: async () => ({ ...tile(), data: backing.subarray(0, size) }) });
  const result = await cache.get(coord(0));
  assert.equal(result.data.buffer.byteLength, size);
  backing[0] = 9;
  assert.equal(result.data[0], 7);
});

test('subscriber budget and malformed signal leave lifecycle usable', async () => {
  let resolve;
  const cache = create({ maxSubscribers: 2, loadTile: () => new Promise((r) => { resolve = r; }) });
  await assert.rejects(cache.get({ ...coord(0), signal: {} }), /AbortSignal/);
  assert.equal(cache.stats().pending, 0);
  const a = cache.get(coord(0)); const b = cache.get(coord(0));
  await assert.rejects(cache.get(coord(0)), /subscriber budget/);
  await tick(); resolve(tile()); await Promise.all([a, b]);
  assert.equal(cache.stats().subscribers, 0);
  cache.dispose();
});

test('host typed arrays are accepted across a VM realm without constructor injection', async () => {
  const realm = vm.createContext({ module: { exports: {} }, AbortController });
  vm.runInContext(readFileSync(new URL('../engine/terrain/tile-residency.js', import.meta.url), 'utf8'), realm);
  const cache = realm.module.exports.create({ loadTile: async () => tile() });
  const result = await cache.get(coord(0));
  assert.equal(result.data.byteLength, size);
  assert.equal(result.data.buffer.byteLength, size);
});
