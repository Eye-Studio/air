import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createFineReliefLoader } from '../env/browser/fine-relief.mjs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPlanetCameraRelief } from '../engine/terrain/planet-relief-stream.mjs';

const root = new URL('../assets/world/terrain/global/', import.meta.url);
const available = existsSync(new URL('tiles-60s/manifest.json', root));
const base = () => decodeGlobalRelief(readFileSync(new URL('relief-10min.airdem', root)));
const read = url => readFileSync(new URL(`..${url}`, import.meta.url));
const location = (lon = 9.5) => ({ lat: 46.5, lon, radius: 6371000 });

test('Orbit publishes verified ETOPO60 without the point service and retries on demand',
  { skip: !available && 'Permanent global60s pack absent' }, async () => {
    const overview = base(), radius = 6371000;
    const primary = { overview, relief: overview, packet: overview.gpuPacket(radius) };
    let pointReads = 0, fineReads = 0;
    const owner = createPlanetCameraRelief({ initial: primary, radius, pointDetail: true,
      protectPrimary: false, fetch: async url => {
        if (!url.startsWith('/assets/')) { pointReads++; return new Response(null, { status: 404 }); }
        fineReads++; return new Response(read(url));
      } });
    const request = () => owner.request({ primary, ...location(), metresPerPixel: 10 });
    const publish = async () => {
      for (let i = 0; i < 100; i++) {
        if (request() === 'ready') return owner.publish(() => ({ commit() {}, dispose() {} }));
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      assert.fail(JSON.stringify(owner.stats()));
    };
    try {
      assert.equal(await publish(), true);
      assert.equal(owner.viewSurface().packet[10], 602);
      assert.equal(owner.stats().cameraPointActive, false);
      assert.equal(request(), 'resident');
      assert.equal(pointReads, 1);
      owner.retry();
      assert.equal(await publish(), true);
      assert.equal(pointReads, 2);
      assert.equal(fineReads, 5);
    } finally { owner.dispose(); }
  });

test('moving fine residency reuses verified shared tiles and bounds retained memory',
  { skip: !available && 'Permanent global60s pack absent' }, async () => {
    const requests = [];
    const loader = createFineReliefLoader({ fetch: async (url, { cache }) => {
      assert.equal(cache, 'no-cache', 'revalidate previously missing assets');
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
