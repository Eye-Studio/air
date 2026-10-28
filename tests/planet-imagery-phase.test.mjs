import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import catalogSource from '../assets/world/imagery/esa-worldcover-2021/preparation.json' with { type: 'json' };
import { createPlanetDetailPack, planPlanetDetail } from '../env/browser/planet-detail-imagery.mjs';
import { createPlanetImagery } from '../env/browser/planet-imagery.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';

const view = { latitude: 46.5, longitude: 9.5, height: 3000 };
const parent = imageryWindowAt(view.latitude, view.longitude, 7);
const bitmap = () => ({ width: 512, height: 512, close() {} });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
async function until(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail('Expected phase did not appear');
}

test('photo phases expose fetch/read/verify/decode without triggering IO from stats', async () => {
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const catalog = structuredClone(catalogSource);
  catalog.tiles = [catalog.tiles[0]];
  Object.assign(catalog.tiles[0], { bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex') });
  const fetched = deferred(), verified = deferred(), decoded = deferred();
  let calls = 0, stream;
  const pack = createPlanetDetailPack({ catalog,
    fetch: () => { calls++; return fetched.promise; },
    crypto: { subtle: { digest: () => verified.promise } },
    decode: () => decoded.promise });
  const job = pack.load(pack.plan(parent, view), new AbortController().signal);
  assert.equal(pack.stats().ioPhase.kind, 'photo-fetch');
  const snapshot = pack.stats().ioPhase;
  snapshot.kind = 'tampered';
  assert.equal(pack.stats().ioPhase.kind, 'photo-fetch');
  assert.equal(calls, 1);
  fetched.resolve(new Response(new ReadableStream({ start(controller) { stream = controller; } }),
    { headers: { 'content-type': 'image/png' } }));
  await until(() => pack.stats().ioPhase.kind === 'photo-read');
  stream.enqueue(bytes.slice(0, 2));
  await until(() => pack.stats().ioPhase.loadedBytes === 2);
  assert.equal(pack.stats().ioPhase.totalBytes, 4);
  stream.enqueue(bytes.slice(2)); stream.close();
  await until(() => pack.stats().ioPhase.kind === 'photo-verify');
  verified.resolve(createHash('sha256').update(bytes).digest());
  await until(() => pack.stats().ioPhase.kind === 'photo-decode');
  assert.ok(pack.stats().ioPhase.ageMs >= 0);
  decoded.resolve(bitmap()); await job;
  assert.equal(pack.stats().ioPhase, null);
  await pack.load(pack.plan(parent, view), new AbortController().signal);
  assert.equal(calls, 1);
  assert.equal(pack.stats().ioPhase, null);
  pack.dispose();
});

test('failed photo fetch clears its diagnostic phase', async () => {
  const catalog = structuredClone(catalogSource);
  const pack = createPlanetDetailPack({ catalog, fetch: async () => { throw Error('offline'); } });
  await assert.rejects(pack.load(pack.plan(parent, view), new AbortController().signal), /offline/);
  assert.equal(pack.stats().ioPhase, null);
  pack.dispose();
});

test('disposal retains a live decode phase until actual settlement and closes late bitmap', async () => {
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const catalog = structuredClone(catalogSource);
  catalog.tiles = [catalog.tiles[0]];
  Object.assign(catalog.tiles[0], { bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex') });
  const decoded = deferred();
  const pack = createPlanetDetailPack({ catalog,
    fetch: async () => new Response(bytes, { headers: { 'content-type': 'image/png' } }),
    decode: () => decoded.promise });
  const job = pack.load(pack.plan(parent, view), new AbortController().signal);
  await until(() => pack.stats().ioPhase?.kind === 'photo-decode');
  pack.dispose();
  assert.equal(pack.stats().ioPhase.kind, 'photo-decode');
  let closed = 0;
  decoded.resolve({ width: 512, height: 512, close() { closed++; } });
  await assert.rejects(job, /cancelled/);
  assert.equal(closed, 1);
  assert.equal(pack.stats().resident, 0);
  assert.equal(pack.stats().ioPhase, null);
});

test('planet owner separates source, composition and upload then returns to idle', async () => {
  const acquired = deferred(), composed = deferred(), uploaded = deferred();
  const ioPhase = { kind: 'photo-read', key: 'imagery/test', since: performance.now(), loadedBytes: 2, totalBytes: 4 };
  const pack = { plan: p => planPlanetDetail(p, view, catalogSource),
    stats: () => ({ ioPhase }), load: () => acquired.promise, dispose() {} };
  const host = createPlanetImagery({ detailPack: pack, localManifest: { tiles: {} },
    fetch: async () => new Response(new Uint8Array([255, 216, 255, 217]),
      { headers: { 'content-type': 'image/jpeg' } }),
    decode: async () => bitmap(), compose: async () => ({ width: 1024, height: 1024, close() {} }),
    composeDetail: () => composed.promise,
    onTile: sample => sample.parentPlan ? uploaded.promise : undefined });
  host.update(view);
  await until(() => host.stats().phase.kind === 'photo-read');
  assert.equal(host.stats().phase.loadedBytes, 2);
  acquired.resolve([{ tile: catalogSource.tiles[0], image: bitmap() }]);
  await until(() => host.stats().phase.kind === 'atlas-compose');
  composed.resolve({ width: 1024, height: 1024, close() {} });
  await until(() => host.stats().phase.kind === 'atlas-upload');
  uploaded.resolve(); await host.settled();
  assert.equal(host.stats().phase.kind, 'idle');
  host.dispose();
});
