import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createWorldDetailStore, detailTileAddress } from '../tools/world-detail-store.mjs';
import { SWISSIMAGE_SOURCE, SWISSIMAGE_RECIPE, swissimageOutputTileAt } from '../engine/world/swissimage-source.mjs';
import { createWorldDetailHandler } from '../tools/world-detail-http.mjs';
import { createSharedPermanentDataJobs } from '../tools/permanent-data-jobs.mjs';

const provider = 'swissimage-v1', rootUrl = '/world-data/imagery-detail/swissimage-v1';
const tile = swissimageOutputTileAt(46.5, 9.5, 18);

test('regional addresses use shared ERP at high zoom without expanding global provider coverage', () => {
  assert.deepEqual(detailTileAddress(tile.zoom, tile.x, tile.y, provider).tile, tile);
  assert.throws(() => detailTileAddress(tile.zoom, tile.x, tile.y), /address/);
  for (const args of [[18, 0, 0, provider], [19, 1, 1, provider], [18, tile.x, tile.y, 'arbitrary-url']])
    assert.throws(() => detailTileAddress(...args), /address|coverage|provider/);
});

test('regional store retains provider provenance and never treats WorldCover receipts as Swiss photos', async t => {
  const root = await mkdtemp(join(tmpdir(), 'air-regional-detail-'));
  t.after(() => { assert.equal(dirname(resolve(root)), resolve(tmpdir())); return rm(root, { recursive: true, force: true }); });
  const address = detailTileAddress(tile.zoom, tile.x, tile.y, provider);
  const file = `tiles/${tile.zoom}/${tile.x}/${tile.y}.png`, path = join(root, file);
  await mkdir(dirname(path), { recursive: true });
  const bytes = Buffer.from('fixture bytes; image decoding is a separate gate');
  await writeFile(path, bytes);
  const receipt = { version: 1, status: 'complete-tile', recipe: SWISSIMAGE_RECIPE,
    tile: address.tile, file, bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), source: SWISSIMAGE_SOURCE,
    coveredPixels: 512 ** 2 };
  await writeFile(path.replace('.png', '.json'), JSON.stringify(receipt));
  let cooks = 0;
  const shared = createSharedPermanentDataJobs();
  const global = createWorldDetailStore({ root: join(root, 'global'),
    createJobs: ports => shared.register('imagery', ports) });
  t.after(() => global.dispose());
  const store = createWorldDetailStore({ root, provider, cook() { cooks++; throw Error('not admitted'); },
    createJobs: ports => shared.register('swissimage', ports) });
  t.after(() => store.dispose());
  const ready = await store.request(tile.zoom, tile.x, tile.y);
  assert.equal(ready.status, 'ready'); assert.equal(cooks, 0);
  assert.equal(ready.entry.source.attribution, SWISSIMAGE_SOURCE.attribution);
  assert.equal(ready.entry.coveredPixels, 512 ** 2);
  assert.equal((await store.asset(tile.zoom, tile.x, tile.y)).path, path);
  await writeFile(path.replace('.png', '.json'), JSON.stringify({ ...receipt, recipe: 'worldcover-annual-v2' }));
  await assert.rejects(store.asset(tile.zoom, tile.x, tile.y), /mismatch/);
  await writeFile(path.replace('.png', '.json'), JSON.stringify({ ...receipt, source: { ...SWISSIMAGE_SOURCE, attribution: 'wrong' } }));
  await assert.rejects(store.asset(tile.zoom, tile.x, tile.y), /provenance/);
  assert.equal(cooks, 0);
});

test('regional endpoint is isolated, accepts six-digit ERP addresses and HEAD cannot prepare', async () => {
  let requests = 0, assets = 0;
  const handler = createWorldDetailHandler({
    async request(z, x, y) { requests++; assert.equal(x, tile.x); return { key: tile.key, status: 'queued' }; },
    async asset() { assets++; return null; },
  }, { root: rootUrl });
  const run = async (url, method) => {
    let status, body;
    const handled = await handler({ url, method, headers: {} }, {
      writeHead(value) { status = value; }, end(value) { body = value; },
    });
    return { handled, status, body };
  };
  const path = `${rootUrl}/tiles/${tile.zoom}/${tile.x}/${tile.y}.json`;
  assert.equal((await run(path, 'HEAD')).status, 404); assert.equal(requests, 0);
  const reply = await run(path, 'GET');
  assert.equal(reply.status, 202); assert.equal(JSON.parse(reply.body).root, rootUrl);
  assert.equal(requests, 1); assert.equal(assets, 1);
  assert.equal((await run('/world-data/imagery-detail/worldcover-annual-v2/tiles/12/1/1.json', 'GET')).handled, false);
  assert.throws(() => createWorldDetailHandler({}, { root: '/unrestricted' }), /root/);
});
