import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { createStreamedDetailPack } from '../env/browser/streamed-detail-imagery.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { SWISSIMAGE_SOURCE } from '../engine/world/swissimage-source.mjs';

const ROOT = '/world-data/imagery-detail/swissimage-v1';
const PNG = Buffer.from('deterministic-fake-png-publication-regression');
const SHA = createHash('sha256').update(PNG).digest('hex');
const VIEW = { latitude: 46.502, longitude: 9.5, height: 4500, metresPerPixel: 7.9,
  footprintBounds: { latMin: 46.49, latMax: 46.51, lonMin: 9.48, lonMax: 9.52 } };
const PARENT = imageryWindowAt(VIEW.latitude, VIEW.longitude, 7);
const fineCount = images => images.filter(image => image.source.id === 'swissimage').length;

function fixture(t, { metadataStatus = 200, corruptPng = false } = {}) {
  const calls = [];
  const pack = createStreamedDetailPack({
    catalog: { version: 1, status: 'partial-source-integration', tiles: [] },
    crypto: webcrypto,
    fetch: async url => {
      calls.push(url);
      const regional = url.startsWith(ROOT);
      if (!url.endsWith('.json')) {
        return new Response(regional && corruptPng ? Buffer.alloc(PNG.length) : PNG,
          { headers: { 'Content-Type': 'image/png' } });
      }
      if (regional && metadataStatus !== 200) return new Response('', { status: metadataStatus });
      const [, z, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
      const root = url.slice(0, url.indexOf('/tiles/')), key = `imagery/${z}/${x}/${y}`;
      return new Response(JSON.stringify({ status: 'ready', root, key,
        entry: { key, file: `tiles/${z}/${x}/${y}.png`, bytes: PNG.length, sha256: SHA,
          coveredPixels: 512 ** 2, source: { ...SWISSIMAGE_SOURCE } } }),
      { headers: { 'Content-Type': 'application/json' } });
    },
    decode: async blob => {
      assert.deepEqual(Buffer.from(await blob.arrayBuffer()), PNG);
      return { width: 512, height: 512, close() {} };
    },
    waitForRetry: async () => { assert.fail('fixture must not retry'); },
  });
  t.after(() => pack.dispose());
  const plan = pack.plan(PARENT, VIEW);
  assert.equal(plan.regional, true);
  assert.ok(plan.tiles.filter(item => !item.fallback).length >= 2,
    'publication after the first fine tile must precede another regional request');
  assert.ok(plan.tiles.some(item => item.fallback), 'fixture needs real global parent layers');
  return { pack, plan, calls,
    regionalMetadata: () => calls.filter(url => url.startsWith(ROOT) && url.endsWith('.json')) };
}

function assertProviderHealthy(f) {
  assert.equal(f.pack.stats().regionalFailures, 0, 'publication is not a provider failure');
  assert.equal(f.pack.stats().regionalUnavailable, false, 'publication must not disable the provider');
  const next = f.pack.plan(PARENT, VIEW);
  assert.equal(next.regional, true);
  assert.notEqual(next.blocked, true, 'same window remains eligible without explicit retry');
}

for (const stage of ['global parents', 'first regional tile']) {
  const targetFineCount = stage === 'global parents' ? 0 : 1;
  for (const failure of ['GPU', 'upload', 'composition']) {
    test(`${failure} publication rejection after ${stage} propagates unchanged without poisoning provider`, async t => {
      const f = fixture(t), error = new Error(`${failure} publication failed`);
      let reached = false, caught, requestsAtPublication;
      try {
        await f.pack.load(f.plan, new AbortController().signal, async images => {
          if (fineCount(images) !== targetFineCount) return;
          assert.ok(images.length > 0);
          reached = true;
          requestsAtPublication = f.regionalMetadata().length;
          await Promise.resolve();
          throw error;
        });
      } catch (reason) { caught = reason; }
      assert.equal(reached, true, 'target publication callback ran');
      assert.equal(f.regionalMetadata().length, requestsAtPublication,
        'publication rejection must stop subsequent regional metadata requests');
      // Check provider state even when the implementation incorrectly swallows the rejection.
      assertProviderHealthy(f);
      assert.equal(caught, error, 'load must reject with the identical publication error object');
    });
  }

  test(`cancellation during ${stage} publication rejects before further metadata requests`, async t => {
    const f = fixture(t), controller = new AbortController(), error = new Error('camera moved during publication');
    let reached = false, metadataAtPublication;
    await assert.rejects(f.pack.load(f.plan, controller.signal, async images => {
      if (fineCount(images) !== targetFineCount) return;
      reached = true;
      metadataAtPublication = f.calls.filter(url => url.endsWith('.json')).length;
      await Promise.resolve();
      controller.abort(error);
      // A successful upload can finish after cancellation; load still owns the abort check.
    }), reason => reason === error);
    assert.equal(reached, true);
    assert.equal(f.calls.filter(url => url.endsWith('.json')).length, metadataAtPublication,
      'no metadata IO may follow cancellation inside the callback');
    assertProviderHealthy(f);
  });
}

for (const [name, options, unavailable] of [
  ['provider HTTP 502', { metadataStatus: 502 }, false],
  ['provider HTTP 404', { metadataStatus: 404 }, true],
  ['PNG integrity failure', { corruptPng: true }, false],
]) {
  test(`${name} remains a provider failure and retains verified global parents`, async t => {
    const f = fixture(t, options), publications = [];
    const images = await f.pack.load(f.plan, new AbortController().signal,
      async layers => { publications.push([...layers]); });
    assert.ok(publications.length > 0);
    assert.ok(images.length > 0);
    assert.equal(fineCount(images), 0);
    assert.deepEqual(images, publications.at(-1));
    assert.equal(f.regionalMetadata().length, 1, 'provider failure stops neighbor acquisition');
    assert.equal(f.pack.stats().regionalFailures, 1);
    assert.equal(f.pack.stats().regionalUnavailable, unavailable);
    assert.notEqual(f.pack.plan(PARENT, VIEW).regional, true);
  });
}
