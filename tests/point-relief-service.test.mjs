import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { createPointReliefStore } from '../tools/point-relief-store.mjs';
import { createPointReliefHandler } from '../tools/point-relief-http.mjs';
import { pointReliefPlan, POINT_RELIEF_HTTP_ROOT as ROOT, POINT_RELIEF_REGION_RECIPE } from '../engine/terrain/point-relief-demand.mjs';

const plan = pointReliefPlan(55.74, 37.62);
async function fixture(root, p = plan) {
  const bytes = new Uint8Array(513 * 513 * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < 513 * 513; i++) view.setFloat32(i * 4, 200, true);
  const entry = { ...p, version: 1, status: 'complete-point-region', recipe: POINT_RELIEF_REGION_RECIPE,
    width: 513, height: 513, dataType: 'float32-le', grid: 'PixelIsPoint', units: 'metres',
    horizontalCrs: 4326, verticalCrs: 3855, origin: [p.longitude - 256 / 3600, p.latitude + 256 / 3600],
    step: [1 / 3600, -1 / 3600], bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    minimum: 200, maximum: 200, maximumNeighborDelta: [0, 0] };
  await mkdir(dirname(join(root, p.file)), { recursive: true });
  await writeFile(join(root, p.file), bytes);
  await writeFile(join(root, p.file.replace(/\.bin$/, '.json')), JSON.stringify(entry));
  return entry;
}
async function setup(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'air-point-service-'));
  let claims = 0, preparations = 0;
  const store = createPointReliefStore({ root, admission: { async claim() { claims++; return { allowed: true }; } },
    async prepare(p, destination, signal) { preparations++; signal.throwIfAborted(); await fixture(destination, p); }, ...options });
  const handler = createPointReliefHandler(store), server = createServer(async (req, res) => {
    if (!await handler(req, res)) { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { store.dispose(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }); });
  return { root, store, origin: `http://127.0.0.1:${server.address().port}`,
    counts: () => ({ claims, preparations }) };
}

test('point HTTP HEAD/binary are read-only; metadata demand prepares once and returns verified bytes', async t => {
  const { store, origin, counts } = await setup(t);
  const path = `${ROOT}/${plan.file}`, metadata = path.replace(/\.bin$/, '.json');
  assert.equal((await fetch(origin + metadata, { method: 'HEAD' })).status, 404);
  assert.equal((await fetch(origin + path)).status, 404);
  assert.deepEqual(counts(), { claims: 0, preparations: 0 });
  const first = await fetch(origin + metadata); assert.equal(first.status, 202);
  assert.equal(first.headers.get('retry-after'), '3');
  for (let i = 0; i < 100 && store.stats().running; i++) await new Promise(r => setTimeout(r, 5));
  const response = await fetch(origin + metadata), state = await response.json();
  assert.equal(response.status, 200); assert.equal(state.root, ROOT); assert.equal(state.key, plan.key);
  assert.equal(response.headers.get('x-air-world-data'), '1');
  const binary = await fetch(origin + path), bytes = new Uint8Array(await binary.arrayBuffer());
  assert.equal(binary.status, 200); assert.equal(bytes.length, state.entry.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), state.entry.sha256);
  assert.equal((await fetch(origin + path, { headers: { 'if-none-match': binary.headers.get('etag') } })).status, 304);
  await fetch(origin + metadata); assert.deepEqual(counts(), { claims: 1, preparations: 1 });
});
test('point store warm reuse skips admission, rejects corrupt receipts and preserves assets', async t => {
  const { root, store, counts } = await setup(t);
  await fixture(root);
  assert.equal((await store.request(plan.x, plan.y)).status, 'ready');
  assert.deepEqual(counts(), { claims: 0, preparations: 0 });
  const file = join(root, plan.file), original = await readFile(file);
  await writeFile(file, new Uint8Array(original.length));
  await assert.rejects(store.asset(plan.x, plan.y), /integrity/);
  assert.deepEqual(new Uint8Array(await readFile(file)), new Uint8Array(original.length));
});
test('point route rejects foreign/cross-site/noncanonical addresses without preparing', async t => {
  const { origin, counts } = await setup(t), path = `${ROOT}/${plan.file.replace(/\.bin$/, '.json')}`;
  assert.equal((await fetch(origin + path, { method: 'POST' })).status, 405);
  assert.equal((await fetch(origin + path, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  for (const p of [`${ROOT}/regions/16/0/80.json`, `${ROOT}/regions/16/05760/81.json`, `${ROOT}/regions/16/0001/0100.json`, `${ROOT}/anything.json`]) {
    assert.equal((await fetch(origin + p)).status, 400);
  }
  assert.deepEqual(counts(), { claims: 0, preparations: 0 });
});
test('point preparation failures are retained and HTTP diagnostics never expose paths', async t => {
  const { origin, store } = await setup(t, { prepare: async () => { throw Error('C:/private/provider-secret'); } });
  const url = origin + ROOT + '/' + plan.file.replace(/\.bin$/, '.json');
  await fetch(url);
  for (let i = 0; i < 100 && store.stats().running; i++) await new Promise(r => setTimeout(r, 1));
  const response = await fetch(url), text = await response.text();
  assert.equal(response.status, 502); assert.doesNotMatch(text, /private|provider-secret/);
  assert.equal((await store.request(plan.x, plan.y)).status, 'failed');
});

test('confirmed missing source coverage is not HTTP502 or invented elevation, and verified assets can supersede it', async t => {
  let claims = 0, preparations = 0;
  const { root, origin, store } = await setup(t, {
    admission: { async claim() { claims++; return { allowed: true }; } },
    prepare: async () => {
      preparations++;
      throw Object.assign(Error('C:/private/provider-path'), { code: 'AIR_POINT_SOURCE_ABSENT' });
    },
  });
  const url = origin + ROOT + '/' + plan.file.replace(/\.bin$/, '.json');
  await fetch(url);
  for (let i = 0; i < 100 && store.stats().running; i++) await new Promise(r => setTimeout(r, 1));
  const response = await fetch(url), state = await response.json();
  assert.equal(response.status, 200);
  assert.equal(state.status, 'unavailable'); assert.equal(state.reason, 'source-coverage');
  assert.equal(state.key, plan.key); assert.equal(state.root, ROOT);
  assert.equal(response.headers.get('x-air-world-data'), '1');
  assert.equal(state.entry, undefined); assert.equal(state.error, undefined);
  assert.doesNotMatch(JSON.stringify(state), /private|provider-path/);
  assert.equal(await store.asset(plan.x, plan.y), null);
  await fetch(url); assert.equal(claims, 1); assert.equal(preparations, 1);
  await fixture(root);
  assert.equal((await (await fetch(url)).json()).status, 'ready');
  assert.equal(claims, 1); assert.equal(preparations, 1);
});

test('failed point metadata reconciles later verified permanent data without another preparation', async t => {
  let claims = 0, preparations = 0;
  const { root, store, origin } = await setup(t, {
    admission: { async claim() { claims++; return { allowed: true }; } },
    prepare: async () => { preparations++; throw Error('interrupted source'); },
  });
  const url = origin + ROOT + '/' + plan.file.replace(/\.bin$/, '.json');
  await fetch(url);
  for (let i = 0; i < 100 && store.stats().running; i++) await new Promise(r => setTimeout(r, 1));
  assert.equal((await store.request(plan.x, plan.y)).status, 'failed');
  await fixture(root);
  const binary = join(root, plan.file), original = await readFile(binary);
  await writeFile(binary, new Uint8Array(original.length));
  assert.equal((await store.request(plan.x, plan.y)).status, 'failed', 'corrupt data cannot reconcile');
  await writeFile(binary, original);
  const response = await fetch(url), state = await response.json();
  assert.equal(response.status, 200); assert.equal(state.status, 'ready');
  assert.equal(state.entry.sha256, createHash('sha256').update(original).digest('hex'));
  assert.equal(claims, 1); assert.equal(preparations, 1);
  assert.deepEqual(await readFile(binary), original);
});
