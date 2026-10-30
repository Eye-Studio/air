import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import preparation from '../assets/world/imagery/esa-worldcover-2021/preparation.json' with { type: 'json' };
import annual from '../assets/world/imagery/esa-worldcover-2021/annual-v3/preparation.json' with { type: 'json' };
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { planPlanetDetail, createPlanetDetailPack } from '../env/browser/planet-detail-imagery.mjs';
import { createPlanetImagery } from '../env/browser/planet-imagery.mjs';
import { includeReleaseAsset } from '../tools/terrain-release-assets.mjs';
import { planetImageryTileAt } from '../engine/world/planet-imagery-grid.mjs';
import { createStreamedDetailPack } from '../env/browser/streamed-detail-imagery.mjs';

const view = { latitude: 46.5, longitude: 9.5, height: 3000 };
const parent = imageryWindowAt(view.latitude, view.longitude, 7);
const bitmap = size => ({ width: size, height: size, closed: 0, close() { this.closed++; } });
test('prepared detail plans use planet coordinates, parent and bounded1024 atlas', () => {
  const plan = planPlanetDetail(parent, view, preparation);
  assert.equal(plan.parentPlan, parent); assert.equal(plan.width, 1024);
  assert.equal(plan.tiles.length, 1); assert.equal(plan.tiles[0].tile.key, preparation.tiles[0].key);
  assert.ok(plan.bounds.latMin < view.latitude && plan.bounds.latMax > view.latitude);
  for (const next of [{ ...view, height: 20001 }, { ...view, latitude: 0, longitude: 0 }, { ...view, latitude: 90 }])
    assert.equal(planPlanetDetail(parent, next, preparation), null);
});
test('PNG host verifies bytes/SHA/dimensions and owns bounded bitmap disposal', async () => {
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const catalog = structuredClone(preparation);
  catalog.tiles = [catalog.tiles[0]];
  Object.assign(catalog.tiles[0], { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  const images = [], requests = [];
  const pack = createPlanetDetailPack({ catalog,
    fetch: async url => { requests.push(url); return new Response(bytes, { headers: { 'content-type': 'image/png' } }); },
    decode: async () => { const image = bitmap(512); images.push(image); return image; } });
  const plan = pack.plan(parent, view), signal = new AbortController().signal;
  await pack.load(plan, signal); await pack.load(plan, signal);
  assert.equal(requests.length, 1); assert.equal(pack.stats().resident, 1);
  pack.dispose(); pack.dispose(); assert.equal(images[0].closed, 1);
  await assert.rejects(pack.load(plan, signal), /abort/i);
  const bad = createPlanetDetailPack({ catalog,
    fetch: async () => new Response(new Uint8Array(4), { headers: { 'content-type': 'image/png' } }),
    decode: async () => { throw Error('must not decode corrupt data'); } });
  await assert.rejects(bad.load(plan, signal), /integrity/); bad.dispose();
});

test('per-load photo transport is scoped and preserves type, SHA, dimensions and source metadata', async () => {
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const catalog = structuredClone(preparation); catalog.tiles = [catalog.tiles[0]];
  Object.assign(catalog.tiles[0], { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  let defaults = 0, injected = 0, decodes = 0;
  const pack = createPlanetDetailPack({ catalog,
    fetch: async () => { defaults++; return new Response(bytes, { headers: { 'content-type': 'image/png' } }); },
    decode: async () => { decodes++; return bitmap(512); } });
  const plan = pack.plan(parent, view), signal = new AbortController().signal;
  try {
    const data = await pack.load(plan, signal, { deadlineMs: 210000, fetch: async (_url, options) => {
      injected++; assert.equal(options.cache, 'force-cache'); assert.equal(options.credentials, 'omit');
      assert.equal(options.signal.aborted, false);
      return new Response(bytes, { headers: { 'content-type': 'image/png' } });
    } });
    assert.deepEqual(data[0].source, pack.source); assert.equal(data[0].entry.sha256, catalog.tiles[0].sha256);
    await pack.load(plan, signal); assert.equal(defaults, 0); assert.equal(injected, 1); assert.equal(decodes, 1);
  } finally { pack.dispose(); }
  for (const failure of ['type', 'sha', 'dimensions', 'cancel']) {
    let image;
    const bad = createPlanetDetailPack({ catalog,
      decode: async () => { image = bitmap(failure === 'dimensions' ? 256 : 512); return image; } });
    const stop = new AbortController();
    try {
      await assert.rejects(bad.load(plan, stop.signal, { fetch: async () => {
        if (failure === 'cancel') stop.abort(Error('camera moved'));
        return new Response(failure === 'sha' ? new Uint8Array(4) : bytes,
          { headers: { 'content-type': failure === 'type' ? 'text/html' : 'image/png' } });
      } }));
      assert.equal(bad.stats().resident, 0);
      if (failure === 'dimensions') assert.equal(image.closed, 1);
      else assert.equal(image, undefined, 'bad data never reaches decoding');
    } finally { bad.dispose(); }
  }
  const ordinary = createPlanetDetailPack({ catalog,
    fetch: async () => { defaults++; return new Response(bytes, { headers: { 'content-type': 'image/png' } }); },
    decode: async () => bitmap(512) });
  try {
    await ordinary.load(plan, signal); assert.equal(defaults, 1);
    await assert.rejects(ordinary.load(plan, signal, { deadlineMs: 210001 }), /budget/);
  } finally { ordinary.dispose(); }
});

function host(detailPack, composeDetail) {
  const events = [], statuses = [], jpeg = new Uint8Array([255, 216, 255, 217]);
  const h = createPlanetImagery({ detailPack, composeDetail, localManifest: { tiles: {} },
    fetch: async () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }),
    decode: async () => bitmap(512), compose: async () => bitmap(1024),
    onTile: sample => events.push(sample), onStatus: text => statuses.push(text) });
  return { h, events, statuses };
}

test('cancelled detail restores the installed parent status without fetching or uploading it again', async () => {
  let started = false, loads = 0;
  const pack = { plan: (p, v) => v.allowDetail === false ? null : planPlanetDetail(p, view, preparation),
    load: (_plan, signal) => {
      loads++; started = true;
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }, dispose() {} };
  const { h, events, statuses } = host(pack, async () => { throw Error('cancelled source cannot compose'); });
  h.update(view);
  while (!started) await new Promise(resolve => setImmediate(resolve));
  assert.match(statuses.at(-1), /loading/);
  h.update({ ...view, allowDetail: false }); await h.settled();
  h.update({ ...view, allowDetail: false }); await h.settled();
  assert.equal(events.length, 1);
  assert.equal(loads, 1);
  assert.equal(h.stats().pending, false);
  assert.equal(h.stats().phase.kind, 'idle');
  assert.match(statuses.at(-1), /NASA imagery.*ready.*4\/4/);
  assert.doesNotMatch(statuses.at(-1), /loading|preparing/);
  h.dispose();
});
test('parent publishes before detail; stable detail does not recompose every frame', async () => {
  let release, loads = 0, compositions = 0, disposed = 0;
  const pack = { plan: p => ({ ...planPlanetDetail(p, view, preparation) }), source: { sourceResolutionMeters: 10 },
    load: () => { loads++; return new Promise(resolve => { release = resolve; }); }, dispose() { disposed++; } };
  const { h, events } = host(pack, async () => { compositions++; return bitmap(1024); });
  h.update(view);
  while (!release) await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.length, 1); assert.equal(events[0].zoom, 7);
  release([{ tile: preparation.tiles[0], image: bitmap(512) }]); await h.settled();
  assert.equal(events.length, 2); assert.equal(events[1].zoom, 12);
  h.update(view); await h.settled(); assert.equal(loads, 1); assert.equal(compositions, 1);
  h.dispose(); assert.equal(disposed, 1);
});
test('detail failure falls back to real parent without retry storms or stale publication', async () => {
  let loads = 0;
  const pack = { plan: p => planPlanetDetail(p, view, preparation), load: async () => { loads++; throw Error('offline'); }, dispose() {} };
  const { h, events } = host(pack, async () => { throw Error('must not compose'); });
  h.update(view); await h.settled();
  h.update(view); await h.settled(); h.update(view); await h.settled();
  assert.equal(loads, 1); assert.equal(events.length, 1); assert.equal(events[0].zoom, 7); h.dispose();
});

test('partial real detail publication reports missing layers rather than full readiness', async () => {
  const pack = { plan: p => ({ ...planPlanetDetail(p, view, preparation), tiles: [{}, {}] }),
    load: async () => [{ tile: preparation.tiles[0], image: bitmap(512) }], dispose() {} };
  const { h, events, statuses } = host(pack, async () => bitmap(1024));
  h.update(view); await h.settled();
  assert.equal(events.length, 2);
  assert.match(statuses.at(-1), /partial 1\/2 layers; missing detail unavailable/);
  h.dispose();
});
test('release includes only pinned detail PNGs, not source ranges or unknown files', () => {
  const root = 'assets/world/imagery/esa-worldcover-2021/annual-v3';
  assert.equal(includeReleaseAsset(`${root}/${annual.tiles[0].file}`), true);
  assert.equal(includeReleaseAsset(`assets/world/imagery/esa-worldcover-2021/annual-v2/${annual.tiles[0].file}`), false);
  for (const path of ['source', 'source/N46E009/0-1024.bin', 'tiles/12/4312/989.json', 'tiles/12/0/0.png', 'preparation.json.tmp'])
    assert.equal(includeReleaseAsset(`${root}/${path}`), false);
  for (const path of ['', '/source/0-1024.bin', '/v1/source/native/ranges.json', '/v1/tiles/18/1/1.png']) {
    assert.equal(includeReleaseAsset(`assets/world/imagery/swissimage${path}`), false,
      'unfinished provider sources/tiles must not be accidentally shipped by copying assets/');
  }
});

test('fine provider uses the same ordinary planet loader and reports its actual source, not ESA', async () => {
  const position = { latitude: -33.8, longitude: 151.2, height: 100 };
  const tile = planetImageryTileAt(position.latitude, position.longitude, 18);
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const source = { label: 'Regional photo fixture', sourceResolutionMeters: .25,
    attribution: 'Fixture author', license: 'Fixture-only' };
  const pack = createPlanetDetailPack({ source, root: '/assets/test-provider',
    catalog: { version: 1, status: 'partial-source-integration', tiles: [{
      ...position, zoom: 18, key: tile.key, file: `tiles/18/${tile.x}/${tile.y}.png`,
      bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    }] },
    fetch: async url => {
      assert.ok(url.startsWith('/assets/test-provider/tiles/18/'));
      return new Response(bytes, { headers: { 'content-type': 'image/png' } });
    }, decode: async () => bitmap(512),
  });
  const { h, events, statuses } = host(pack, async plan => {
    assert.equal(plan.zoom, 18); return bitmap(1024);
  });
  h.update(position); await h.settled();
  assert.equal(events.length, 2, 'ordinary parent-first planet publication, not a separate plane');
  assert.equal(events[1].zoom, 18);
  assert.deepEqual(events[1].source, source);
  assert.match(statuses.at(-1), /Planet imagery.*Regional photo fixture.*source 0\.25 m/);
  assert.doesNotMatch(statuses.at(-1), /ESA|10 m|CC-BY/);
  h.dispose();
});

test('ordinary planet host keeps one busy job across frames and publishes after admission recovers', async () => {
  const position = { latitude: 35.68, longitude: 139.76, height: 4500 };
  const root = '/world-data/imagery-detail/worldcover-annual-v3';
  const bytes = new Uint8Array([137, 80, 78, 71]);
  let calls = 0, release;
  const pack = createStreamedDetailPack({
    waitForRetry: signal => new Promise(resolve => {
      release = () => { signal.throwIfAborted(); resolve(); };
    }),
    fetch: async url => {
      if (!url.endsWith('.json')) return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
      const [, z, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
      const key = `imagery/${z}/${x}/${y}`;
      if (++calls === 1) return new Response(JSON.stringify({ status: 'busy', root, key }),
        { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '3' } });
      return new Response(JSON.stringify({ status: 'ready', root, key,
        entry: { key, file: `tiles/${z}/${x}/${y}.png`, bytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex') } }),
        { headers: { 'Content-Type': 'application/json' } });
    }, decode: async () => bitmap(512),
  });
  const expectedLayers = pack.plan(imageryWindowAt(position.latitude, position.longitude, 7), position).tiles.length;
  const { h, events } = host(pack, async () => bitmap(1024));
  h.update(position);
  while (!release) await new Promise(resolve => setImmediate(resolve));
  for (let frame = 0; frame < 100; frame++) h.update(position);
  assert.equal(calls, 1);
  assert.equal(h.stats().pending, true);
  assert.equal(events.length, 1, 'NASA parent is visible while admission is busy');
  release(); await h.settled();
  assert.equal(calls, expectedLayers + 1, 'one busy response plus one request per missing photo');
  assert.equal(events.length, expectedLayers + 1, 'NASA parent plus progressive photo publications');
  assert.equal(events[1].zoom, 12);
  h.update(position); await h.settled();
  assert.equal(calls, expectedLayers + 1, 'stable atlas does not restart preparation per frame');
  h.dispose();
});
