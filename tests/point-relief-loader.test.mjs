import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { createPointReliefLoader } from '../env/browser/point-relief.mjs';
import { pointReliefPlan, POINT_RELIEF_HTTP_ROOT as ROOT, POINT_RELIEF_REGION_RECIPE } from '../engine/terrain/point-relief-demand.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';

const plan = pointReliefPlan(55.74, 37.62), radius = 6371000;
const parent = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
const bytes = new Uint8Array(513 * 513 * 4), view = new DataView(bytes.buffer);
for (let i = 0; i < bytes.length / 4; i++) view.setFloat32(i * 4, 200, true);
const entry = { ...plan, version: 1, status: 'complete-point-region', recipe: POINT_RELIEF_REGION_RECIPE,
  grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres',
  origin: [plan.longitude - 256 / 3600, plan.latitude + 256 / 3600], step: [1 / 3600, -1 / 3600],
  bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), minimum: 200, maximum: 200,
  maximumNeighborDelta: [0, 0] };
const headers = { 'x-air-world-data': '1', 'content-type': 'application/json' };
const ready = changed => new Response(JSON.stringify({ root: ROOT, key: plan.key, status: 'ready', entry: { ...entry, ...changed } }), { headers });
const asset = data => new Response(data || bytes, { headers: { ...headers, 'content-type': 'application/octet-stream' } });

test('point loader polls bounded preparation, checks identity and applies the same radial sampler', async () => {
  const calls = [], statuses = []; let polls = 0;
  const loader = createPointReliefLoader({ crypto: webcrypto, pollMs: 1,
    onStatus: s => statuses.push(s.status), fetch: async (url, options) => {
      calls.push(url); assert.equal(options.redirect, 'error'); assert.equal(options.credentials, 'omit');
      if (url.endsWith('.bin')) return asset();
      return polls++ ? ready() : new Response(JSON.stringify({ root: ROOT, key: plan.key, status: 'preparing' }), { status: 202, headers });
    } });
  const result = await loader.load(parent, { plan, radius, required: true });
  assert.equal(result.sampleHeight(plan.latitude, plan.longitude), 200);
  assert.equal(result.sampleHeight(0, 0), 100); assert.equal(result.gpuPacket(radius)[0], 3);
  assert.equal(result.pointRegion.key, plan.key); assert.equal(calls.length, 3);
  assert.equal((await loader.load(parent, { plan, radius })).pointField, result.pointField);
  assert.equal(calls.length, 3); assert.equal(statuses.at(-1), 'ready'); loader.dispose();
});
test('absent service retains the genuine parent and disables request storms for the scene', async () => {
  let calls = 0;
  const loader = createPointReliefLoader({ crypto: webcrypto, fetch: async () => { calls++; return new Response('', { status: 404 }); } });
  assert.equal(await loader.load(parent, { plan, radius }), parent);
  assert.equal(await loader.load(parent, { plan: pointReliefPlan(46.5, 9.5), radius }), parent);
  await assert.rejects(loader.load(parent, { plan, radius, required: true }), /retain the live surface/);
  await assert.rejects(loader.load(parent, { lat: 90, lon: 0, radius, required: true }), /retain the live surface/);
  assert.equal(calls, 1); assert.equal(loader.stats().unavailable, true); loader.dispose();
});

test('proxy HTML rate limits retry metadata and binary within the existing job deadline', async () => {
  const attempts = new Map(); let cancelled = 0;
  const loader = createPointReliefLoader({ crypto: webcrypto, pollMs: 1,
    fetch: async url => {
      const count = attempts.get(url) || 0; attempts.set(url, count + 1);
      if (!count) return new Response(new ReadableStream({
        cancel() { cancelled++; },
      }), { status: 429, headers: { 'content-type': 'text/html' } });
      return url.endsWith('.bin') ? asset() : ready();
    } });
  try {
    const result = await loader.load(parent, { plan, radius, required: true });
    assert.equal(result.sampleHeight(plan.latitude, plan.longitude), 200);
    assert.deepEqual([...attempts.values()], [2, 2]);
    assert.equal(cancelled, 2); assert.equal(loader.stats().status, 'ready');
  } finally { loader.dispose(); }
});

test('persistent proxy throttling settles at the deadline and external cancellation stops retries', async () => {
  const loader = createPointReliefLoader({ crypto: webcrypto, pollMs: 1, deadlineMs: 20,
    fetch: async () => new Response('rate limited', { status: 429 }) });
  try {
    await assert.rejects(loader.load(parent, { plan, radius, required: true }), /timeout|aborted/i);
    assert.equal(loader.stats().resident, 0);
    assert.equal(loader.stats().unavailable, false, 'throttling is not a missing host');
  } finally { loader.dispose(); }
  const stop = new AbortController(); let calls = 0;
  const cancelled = createPointReliefLoader({ crypto: webcrypto, pollMs: 1,
    fetch: async () => { calls++; stop.abort(Error('camera moved')); return new Response('', { status: 429 }); } });
  try {
    await assert.rejects(cancelled.load(parent, { plan, radius, signal: stop.signal }), /camera moved/);
    assert.equal(calls, 1); assert.equal(cancelled.stats().resident, 0);
  } finally { cancelled.dispose(); }
});

test('service-marked malformed busy state and non-429 proxy errors still fail closed', async () => {
  for (const response of [
    () => new Response('{}', { status: 429, headers }),
    () => new Response('bad gateway', { status: 502 }),
  ]) {
    let calls = 0;
    const loader = createPointReliefLoader({ crypto: webcrypto, pollMs: 1,
      fetch: async () => { calls++; return response(); } });
    try {
      await assert.rejects(loader.load(parent, { plan, radius, required: true }));
      assert.equal(calls, 1); assert.equal(loader.stats().resident, 0);
    } finally { loader.dispose(); }
  }
});
test('explicit retry recovers a restored service without automatic requests or losing resident data', async () => {
  let offline = true, calls = 0;
  const loader = createPointReliefLoader({ crypto: webcrypto, fetch: async url => {
    calls++;
    if (offline) return new Response('', { status: 404 });
    return url.endsWith('.bin') ? asset() : ready();
  } });
  assert.equal(await loader.load(parent, { plan, radius }), parent);
  offline = false;
  assert.equal(await loader.load(parent, { plan, radius }), parent);
  assert.equal(calls, 1, 'service restoration alone must not cause request storms');
  loader.retry();
  assert.deepEqual(loader.stats(), { status: 'idle', error: null, unavailable: false, resident: 0 });
  const restored = await loader.load(parent, { plan, radius, required: true });
  assert.equal(restored.sampleHeight(plan.latitude, plan.longitude), 200);
  assert.equal(calls, 3);
  loader.retry();
  assert.equal((await loader.load(parent, { plan, radius, required: true })).pointField, restored.pointField);
  assert.equal(calls, 3, 'explicit retry retains verified immutable samples');
  loader.dispose();
  assert.throws(() => loader.retry(), /disposed/);
});

test('foreign metadata, wrong geometry and corrupted bytes never publish a point field', async () => {
  for (const [change, data] of [[{ file: '../escape.bin' }], [{ key: 'terrain/16/0/81' }],
    [{ width: 1025 }], [{ origin: [0, 0] }], [{ minimum: -999 }], [{ verticalCrs: 0 }], [{}, bytes.slice(4)],
    [{}, new Uint8Array(bytes.length)]]) {
    const loader = createPointReliefLoader({ crypto: webcrypto, fetch: async url => url.endsWith('.bin') ? asset(data) : ready(change) });
    await assert.rejects(loader.load(parent, { plan, radius, required: true }));
    assert.equal(loader.stats().status, 'unavailable'); loader.dispose();
  }
});
test('parent cancellation, disposal and pending deadline settle without publishing', async () => {
  const response = () => new Response(JSON.stringify({ root: ROOT, key: plan.key, status: 'preparing' }), { status: 202, headers });
  const loader = createPointReliefLoader({ crypto: webcrypto, pollMs: 1, deadlineMs: 20, fetch: async () => response() });
  await assert.rejects(loader.load(parent, { plan, radius, required: true }), /timeout|aborted/i);
  const stop = new AbortController(); stop.abort(Error('scene closed'));
  await assert.rejects(loader.load(parent, { plan, radius, signal: stop.signal }), /scene closed/);
  loader.dispose(); await assert.rejects(loader.load(parent, { plan, radius }), /disposed/);
});
