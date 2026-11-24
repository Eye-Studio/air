import test from 'node:test';
import assert from 'node:assert/strict';
import { createFineReliefLoader } from '../env/browser/fine-relief.mjs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { resolveFineReliefTestAssets } from './helpers/fine-relief-test-assets.mjs';

const assets = resolveFineReliefTestAssets();
const available = assets.available;
const base = () => decodeGlobalRelief(assets.readOverview());
const location = (lon = 9.5) => ({ lat: 46.5, lon, radius: 6371000 });

test('moving fine residency reuses verified shared tiles and bounds retained memory',
  { skip: !available && 'Permanent global60s pack absent' }, async () => {
    const requests = [];
    const loader = createFineReliefLoader({ fetch: async (url, init) => {
      requests.push(url); return assets.fetch(url, init);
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
    const loader = createFineReliefLoader({ fetch: async (url, init) => {
      const response = await assets.fetch(url, init);
      if (!url.endsWith('.airtile')) return response;
      const bytes = new Uint8Array(await response.arrayBuffer());
      reads++;
      if (corrupt) bytes[bytes.length - 1] ^= 1;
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
