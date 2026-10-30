import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createWorldDetailStore, detailTileAddress } from '../tools/world-detail-store.mjs';
import { ANNUAL_RECIPE } from '../tools/cook-worldcover-tile.mjs';

async function fixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'air-detail-store-'));
  const store = createWorldDetailStore({ root, ...options });
  t.after(async () => { store.dispose(); await rm(root, { recursive: true, force: true }); });
  return { root, store };
}
async function prepared(address, root) {
  root = address.sourceRoot ? root : join(root, 'rgbnir-v3');
  const tile = address.tile, file = `tiles/${tile.zoom}/${tile.x}/${tile.y}.png`;
  const bytes = Buffer.from('verified-test-payload');
  const receipt = { version: 1, status: 'complete-tile', recipe: ANNUAL_RECIPE,
    tile, file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  await mkdir(join(root, 'tiles', `${tile.zoom}`, `${tile.x}`), { recursive: true });
  await writeFile(join(root, file), bytes);
  await writeFile(join(root, file.replace('.png', '.json')), JSON.stringify(receipt));
  return receipt;
}
async function settled(store) {
  for (let i = 0; i < 100 && store.stats().running; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(store.stats().running, false);
}

test('canonical arbitrary output address rejects traversal, unsupported source and excessive zoom', () => {
  assert.equal(detailTileAddress(12, 4312, 989).tile.key, 'imagery/12/4312/989');
  for (const values of [[12, '../', 989], [15, 1, 1], [8, -1, 3], [8, 512, 3],
    [8, 2, 256], [8, 2, 0], [8, 2, 255]]) assert.throws(() => detailTileAddress(...values), RangeError);
});

test('deduplicates concurrent demand, serializes CPU cooks and persists verified assets', async t => {
  let count = 0, active = 0, maximum = 0;
  const { root, store } = await fixture(t, { cook: async (address, root) => {
    count++; active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => setTimeout(resolve, 10));
    await prepared(address, root); active--;
  } });
  const values = await Promise.all(Array.from({ length: 8 }, () => store.request(12, 4312, 989)));
  assert.ok(values.every(x => ['queued', 'preparing'].includes(x.status)));
  await store.request(12, 4313, 989);
  await settled(store);
  assert.equal(count, 2); assert.equal(maximum, 1);
  const ready = await store.request(12, 4312, 989);
  assert.equal(ready.status, 'ready');
  assert.equal(ready.entry.file, 'tiles/12/4312/989.png');
  const reopened = createWorldDetailStore({ root, cook: () => { throw Error('must not recook'); } });
  t.after(() => reopened.dispose());
  assert.equal((await reopened.request(12, 4312, 989)).status, 'ready');
});

test('full pending queue rejects new demand and repeated failures do not auto-retry', async t => {
  let release, calls = 0;
  let started;
  const cooking = new Promise(resolve => { started = resolve; });
  const { store } = await fixture(t, { maxJobs: 1, cook: async () => {
    calls++; await new Promise(resolve => { release = resolve; started(); }); throw Error('provider absent');
  } });
  await store.request(12, 4312, 989);
  assert.equal((await store.request(12, 4313, 989)).status, 'busy');
  await cooking;
  release(); await settled(store);
  assert.equal((await store.request(12, 4312, 989)).status, 'failed');
  assert.equal((await store.request(12, 4312, 989)).status, 'failed');
  assert.equal(calls, 1);
});

test('corrupt persistent bytes fail closed without overwriting permanent data', async t => {
  let calls = 0;
  const { root, store } = await fixture(t, { cook: () => { calls++; } });
  const receipt = await prepared(detailTileAddress(12, 4312, 989), root);
  await writeFile(join(root, 'rgbnir-v3', receipt.file), Buffer.alloc(receipt.bytes, 7));
  assert.equal((await store.request(12, 4312, 989)).status, 'failed');
  await assert.rejects(store.asset(12, 4312, 989), /integrity/);
  assert.equal(calls, 0);
});

test('failed metadata reconciles later verified publication without a restart or second admission', async t => {
  let cooks = 0, claims = 0;
  const { root, store } = await fixture(t, {
    admission: { claim: async () => { claims++; return { allowed: true }; } },
    cook: async () => { cooks++; throw Error('source timed out'); },
  });
  await store.request(12, 4312, 990); await settled(store);
  assert.equal((await store.request(12, 4312, 990)).status, 'failed');
  const receipt = await prepared(detailTileAddress(12, 4312, 990), root);
  await writeFile(join(root, 'rgbnir-v3', receipt.file), Buffer.alloc(receipt.bytes, 7));
  assert.match((await store.request(12, 4312, 990)).error, /integrity/);
  await prepared(detailTileAddress(12, 4312, 990), root);
  const ready = await store.request(12, 4312, 990);
  assert.equal(ready.status, 'ready'); assert.equal(ready.entry.sha256, receipt.sha256);
  assert.equal(cooks, 1); assert.equal(claims, 1);
});

test('deadline and disposal abort the active cooker without an automatic retry', async t => {
  const { store } = await fixture(t, { deadlineMs: 10, cook: async (_a, _r, signal) => {
    await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  await store.request(12, 4312, 989); await settled(store);
  assert.match((await store.request(12, 4312, 989)).error, /deadline/);
  store.dispose(); await assert.rejects(store.request(12, 4312, 989), /disposed/);
});

test('admission refuses preparation before the cooker touches network or disk', async t => {
  let cooks = 0, claims = 0;
  const { store } = await fixture(t, { admission: { claim: async () => {
    claims++; return { allowed: false, reason: 'storage' };
  } }, cook: async () => { cooks++; } });
  await store.request(12, 4312, 989); await settled(store);
  assert.match((await store.request(12, 4312, 989)).error, /admission: storage/);
  assert.equal(cooks, 0); assert.equal(claims, 1);
});

test('permanent verified assets remain readable when all new preparation is refused', async t => {
  const { root, store } = await fixture(t, { admission: { claim: () => assert.fail('existing asset consumed admission') },
    cook: () => assert.fail('existing asset recooked') });
  await prepared(detailTileAddress(12, 4312, 989), root);
  assert.equal((await store.request(12, 4312, 989)).status, 'ready');
  assert.ok(await store.asset(12, 4312, 989));
});

test('v3 ignores old cooked files, preserves them, and reuses raw source root', async t => {
  let cooked = 0;
  const { root, store } = await fixture(t, { cook: async (address, assetRoot) => {
    cooked++;
    assert.equal(assetRoot, join(root, 'rgbnir-v3'));
    assert.equal(address.sourceRoot, join(root, 'source'));
    assert.equal(await readFile(join(address.sourceRoot, 'raw-marker'), 'utf8'), 'existing verified raw cache');
    await prepared(address, assetRoot);
  } });
  const address = detailTileAddress(12, 4312, 989);
  // Place a plausible old asset directly in the pre-cutover cooked namespace.
  const old = await prepared({ ...address, sourceRoot: join(root, 'source') }, root);
  const oldReceiptPath = join(root, old.file.replace('.png', '.json'));
  const oldReceipt = JSON.stringify({ ...old,
    recipe: 'worldcover2021-2020-erp-overview-linear-srgb-alpha-png-v2' });
  await writeFile(oldReceiptPath, oldReceipt);
  const oldBytes = await readFile(join(root, old.file));
  await mkdir(join(root, 'source'), { recursive: true });
  await writeFile(join(root, 'source', 'raw-marker'), 'existing verified raw cache');
  assert.equal(await store.asset(12, 4312, 989), null);
  assert.ok(['queued', 'preparing'].includes((await store.request(12, 4312, 989)).status));
  await settled(store);
  assert.equal(cooked, 1);
  assert.equal((await store.request(12, 4312, 989)).status, 'ready');
  assert.equal((await store.asset(12, 4312, 989)).path, join(root, 'rgbnir-v3', old.file));
  assert.deepEqual(await readFile(join(root, old.file)), oldBytes);
  assert.equal(await readFile(oldReceiptPath, 'utf8'), oldReceipt);
  assert.throws(() => detailTileAddress(12, 4312, 989, 'worldcover-annual-v2'), /provider/);
});

test('v2 recipe cannot be served from the v3 cooked namespace', async t => {
  const { root, store } = await fixture(t, { cook: () => assert.fail('invalid generation must not recook') });
  const receipt = await prepared(detailTileAddress(12, 4312, 989), root);
  await writeFile(join(root, 'rgbnir-v3', receipt.file.replace('.png', '.json')),
    JSON.stringify({ ...receipt, recipe: 'worldcover2021-2020-erp-overview-linear-srgb-alpha-png-v2' }));
  assert.equal((await store.request(12, 4312, 989)).status, 'failed');
  await assert.rejects(store.asset(12, 4312, 989), /receipt mismatch/);
});
