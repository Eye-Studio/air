import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createStreamedDetailPack } from '../env/browser/streamed-detail-imagery.mjs';
import { createPlanetDetailPack } from '../env/browser/planet-detail-imagery.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';

const ROOT = '/world-data/imagery-detail/worldcover-annual-v3';
const view = { latitude: 35.68, longitude: 139.76, height: 4500 };
const parent = imageryWindowAt(view.latitude, view.longitude, 7);
const bytes = Buffer.from('encoded-png-fixture');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const json = state => new Response(JSON.stringify(state), { headers: { 'Content-Type': 'application/json' } });
const metadataKey = url => {
  const [, z, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
  return `imagery/${z}/${x}/${y}`;
};
const SEAM = { latitude: 46.5, longitude: 9.0, height: 3000 };
const seamParent = imageryWindowAt(SEAM.latitude, SEAM.longitude, 7);
const seamCatalogKey = createPlanetDetailPack({
  fetch: () => assert.fail('catalog key probe must stay offline'),
}).plan(seamParent, SEAM).key;

test('seam covering prepared catalog stays admitted while required z13 stream is cold; promotes when ready', async () => {
  const calls = [];
  let allowStream = false;
  const preparedRoot = '/assets/world/imagery/esa-worldcover-2021/annual-v3/';
  const pack = createStreamedDetailPack({
    fetch: async url => {
      calls.push(url);
      if (url.startsWith(ROOT)) {
        if (!allowStream) return new Response('', { status: 404 });
        if (url.endsWith('.json')) {
          const key = metadataKey(url);
          return json({ status: 'ready', root: ROOT, key,
            entry: { key, file: url.slice(ROOT.length + 1).replace(/\.json$/, '.png'),
              bytes: bytes.length, sha256 } });
        }
        return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
      }
      if (url.startsWith(preparedRoot)) {
        const file = url.slice(preparedRoot.length).split('?')[0];
        const body = readFileSync(new URL('../assets/world/imagery/esa-worldcover-2021/annual-v3/' + file,
          import.meta.url));
        return new Response(body, { headers: { 'Content-Type': 'image/png' } });
      }
      return new Response('', { status: 404 });
    },
    decode: async () => ({ width: 512, height: 512, close() {} }),
  });

  const cold = pack.plan(seamParent, SEAM);
  assert.equal(cold.awaitStream, true, 'cold finer stream must not replace covering catalog identity');
  assert.equal(cold.key, `${seamCatalogKey}/await-stream`);
  assert.ok(cold.key.startsWith(seamCatalogKey));
  assert.notEqual(cold.zoom, 13, 'must not admit cold z13 stream window as the published plan');
  assert.equal(cold.tiles.every(item => item.prepared), true);

  // Before fix: plan() preferred stream/… z13 immediately while remotes were cold.
  assert.equal(calls.length, 0, 'planning alone must not hit the stream host');

  const published = [];
  const images = await pack.load(cold, new AbortController().signal, layers => published.push(layers.length));
  assert.ok(images.length > 0, 'covering prepared layers still load');
  assert.ok(published[0] > 0, 'covering prepared publishes before/without stream readiness');
  assert.ok(calls.some(url => url.includes('esa-worldcover')), 'prepared catalog path used');
  assert.ok(calls.some(url => url.startsWith(ROOT)), 'finer stream admission is not starved under covering prepared');

  // Cold host 404 disables stream; covering prepared plan remains after unavailable.
  const afterColdMiss = pack.plan(seamParent, SEAM);
  assert.ok(afterColdMiss);
  assert.notEqual(afterColdMiss.streamed, true);
  assert.equal(afterColdMiss.key, seamCatalogKey);

  pack.retry();
  allowStream = true;
  calls.length = 0;
  const warming = pack.plan(seamParent, SEAM);
  assert.equal(warming.awaitStream, true);
  await pack.load(warming, new AbortController().signal);
  assert.ok(calls.some(url => url.startsWith(ROOT)));
  assert.ok(pack.stats().ready > 0, 'stream remotes become ready after successful fetch');

  const promoted = pack.plan(seamParent, SEAM);
  assert.equal(promoted.streamed, true);
  assert.notEqual(promoted.awaitStream, true);
  assert.ok(promoted.key.startsWith('stream/'), 'ready remotes promote to the streamed plan');
  assert.equal(promoted.zoom, 13);
  pack.dispose();
});

test('uncovered movement, disable, cancel and same-zoom partial stream stay intact near the seam catalog', async () => {
  const pack = createStreamedDetailPack({
    fetch: async url => {
      if (url.endsWith('.json')) {
        const key = metadataKey(url);
        return json({ status: 'ready', root: ROOT, key,
          entry: { key, file: url.slice(ROOT.length + 1).replace(/\.json$/, '.png'),
            bytes: bytes.length, sha256 } });
      }
      return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
    },
    decode: async () => ({ width: 512, height: 512, close() {} }),
  });

  assert.equal(pack.plan(seamParent, { ...SEAM, allowDetail: false }), null);

  const tokyo = pack.plan(parent, view);
  assert.equal(tokyo.streamed, true);
  assert.notEqual(tokyo.awaitStream, true, 'views without covering prepared still stream');

  const controller = new AbortController();
  controller.abort(Error('camera moved'));
  const seamAwait = pack.plan(seamParent, SEAM);
  assert.equal(seamAwait.awaitStream, true);
  await assert.rejects(pack.load(seamAwait, controller.signal), /camera moved/);

  // Same-zoom missing neighbors must still stream (not await covering-only).
  const tile = worldcoverOutputTileAt(46.5, 9.5, 12);
  const entry = { latitude: 46.5, longitude: 9.5, zoom: 12, key: tile.key,
    file: `tiles/12/${tile.x}/${tile.y}.png`, bytes: bytes.length, sha256 };
  const partial = createStreamedDetailPack({
    catalog: { version: 1, status: 'partial-source-integration', tiles: [entry] },
    fetch: async url => {
      if (url.endsWith('.json')) {
        const key = metadataKey(url);
        return json({ status: 'ready', root: ROOT, key,
          entry: { key, file: url.slice(ROOT.length + 1).replace(/\.json$/, '.png'),
            bytes: bytes.length, sha256 } });
      }
      return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
    },
    decode: async () => ({ width: 512, height: 512, close() {} }),
  });
  const span = tile.bounds.lonMax - tile.bounds.lonMin;
  const latitude = (tile.bounds.latMin + tile.bounds.latMax) / 2;
  const edge = { latitude, longitude: tile.bounds.lonMax, height: 4500,
    footprintBounds: { latMin: latitude - span / 4, latMax: latitude + span / 4,
      lonMin: tile.bounds.lonMax - span / 4, lonMax: tile.bounds.lonMax + span / 4 } };
  const edgePlan = partial.plan(imageryWindowAt(edge.latitude, edge.longitude, 7), edge);
  assert.equal(edgePlan.streamed, true);
  assert.notEqual(edgePlan.awaitStream, true);
  assert.ok(edgePlan.tiles.some(item => !item.prepared));
  partial.dispose();
  pack.dispose();
});

test('ordinary planetary detail can request arbitrary coordinates beyond the fixture catalog', async () => {
  const calls = [];
  let closed = 0;
  const pack = createStreamedDetailPack({ fetch: async url => {
    calls.push(url);
    if (url.endsWith('.json')) {
      const [, zoom, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
      const key = `imagery/${zoom}/${x}/${y}`;
      return json({ status: 'ready', root: ROOT, key,
        entry: { key, file: `tiles/${zoom}/${x}/${y}.png`, bytes: bytes.length, sha256 } });
    }
    return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
  }, decode: async () => ({ width: 512, height: 512, close() { closed++; } }) });
  const plan = pack.plan(parent, view);
  assert.equal(plan.streamed, true);
  assert.ok(plan.tiles.length <= 8);
  const images = await pack.load(plan, new AbortController().signal);
  assert.equal(images.length, plan.tiles.length);
  assert.ok(calls.every(url => url.startsWith(ROOT + '/tiles/')));
  assert.ok(calls.some(url => url.endsWith('.json')));
  assert.ok(calls.some(url => url.includes('.png?sha256=')));
  pack.dispose(); assert.equal(closed, images.length);
});

test('one prepared fine tile cannot suppress missing neighbors in the planetary view', async () => {
  const tile = worldcoverOutputTileAt(46.5, 9.5, 12);
  const entry = { latitude: 46.5, longitude: 9.5, zoom: 12, key: tile.key,
    file: `tiles/12/${tile.x}/${tile.y}.png`, bytes: bytes.length, sha256 };
  const calls = [];
  let closed = 0;
  const pack = createStreamedDetailPack({
    catalog: { version: 1, status: 'partial-source-integration', tiles: [entry] },
    fetch: async url => {
      calls.push(url);
      if (url.endsWith('.json')) {
        const [, zoom, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
        const key = `imagery/${zoom}/${x}/${y}`;
        return json({ status: 'ready', root: ROOT, key,
          entry: { key, file: `tiles/${zoom}/${x}/${y}.png`, bytes: bytes.length, sha256 } });
      }
      return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
    },
    decode: async () => ({ width: 512, height: 512, close() { closed++; } }),
  });
  const span = tile.bounds.lonMax - tile.bounds.lonMin;
  const latitude = (tile.bounds.latMin + tile.bounds.latMax) / 2;
  const v = { latitude, longitude: tile.bounds.lonMax, height: 4500,
    footprintBounds: { latMin: latitude - span / 4, latMax: latitude + span / 4,
      lonMin: tile.bounds.lonMax - span / 4, lonMax: tile.bounds.lonMax + span / 4 } };
  const plan = pack.plan(imageryWindowAt(v.latitude, v.longitude, 7), v);
  assert.equal(plan.streamed, true, 'prepared coverage is not complete view coverage');
  assert.equal(plan.tiles.filter(item => item.tile.zoom === plan.zoom).length, 2);
  assert.equal(plan.tiles.filter(item => item.prepared).length, 1);
  const images = await pack.load(plan, new AbortController().signal);
  assert.deepEqual(images.map(item => item.tile.key), plan.tiles.map(item => item.tile.key));
  assert.equal(calls.filter(url => url.endsWith('.json')).length, plan.tiles.length - 1,
    'request missing neighbor and genuine coarse parents, not the prepared fine image');
  assert.ok(calls.some(url => url.startsWith('/assets/world/imagery/esa-worldcover-2021/annual-v3/')));
  assert.ok(calls.some(url => url.startsWith(ROOT)));
  assert.equal(pack.stats().streamed.resident, plan.tiles.length);
  pack.dispose(); assert.equal(closed, plan.tiles.length);
});

test('complete prepared detail stays offline instead of requesting the same source again', () => {
  const pack = createStreamedDetailPack({ fetch: () => assert.fail('complete prepared region must not use service') });
  const v = { latitude: 46.5, longitude: 9.5, height: 4500 };
  const plan = pack.plan(imageryWindowAt(v.latitude, v.longitude, 7), v);
  assert.ok(plan);
  assert.notEqual(plan.streamed, true);
  assert.ok(plan.tiles.some(item => item.tile.zoom === 12));
  pack.dispose();
});

test('failed neighboring service keeps prepared detail but cancellation never publishes it', async () => {
  let decodeCount = 0;
  const pack = createStreamedDetailPack({ fetch: async url => url.endsWith('.json')
    ? new Response('', { status: 502 })
    : new Response(bytes, { headers: { 'Content-Type': 'image/png' } }),
    decode: async () => { decodeCount++; return { width: 512, height: 512, close() {} }; },
    catalog: { version: 1, status: 'partial-source-integration', tiles: [{
      latitude: 46.5, longitude: 9.5, zoom: 12,
      key: 'imagery/12/4312/989', file: 'tiles/12/4312/989.png', bytes: bytes.length, sha256 }] },
  });
  const v = { latitude: 46.5, longitude: 9.5, height: 4500,
    footprintBounds: { latMin: 46.49, latMax: 46.51, lonMin: 9.49, lonMax: 9.52 } };
  const plan = pack.plan(imageryWindowAt(v.latitude, v.longitude, 7), v);
  assert.equal(plan.streamed, true);
  const images = await pack.load(plan, new AbortController().signal);
  assert.ok(images.length > 0 && images.length < plan.tiles.length);
  assert.ok(images.every(image => plan.tiles.some(item => item.prepared && item.tile.key === image.tile.key)));
  assert.equal(decodeCount, images.length);
  const controller = new AbortController(); controller.abort(Error('camera moved'));
  await assert.rejects(pack.load(plan, controller.signal), /camera moved/);
  assert.equal(decodeCount, images.length);
  // After failure, same static view must surface the blocked /partial plan (readiness gate).
  const partial = pack.plan(imageryWindowAt(v.latitude, v.longitude, 7), v);
  assert.equal(partial.streamed, true);
  assert.ok(partial.blocked);
  assert.ok(String(partial.key).endsWith('/partial'));
  assert.ok(partial.tiles.length < plan.tiles.length);
  assert.ok(partial.tiles.every(item => item.prepared));
  pack.dispose();
});

test('streamed neighbors retain genuine prepared parents for nodata within eight layers', () => {
  const pack = createStreamedDetailPack();
  const v = { latitude: 46.51611328125, longitude: 9.51416015625, height: 4500,
    footprintBounds: { latMin: 46.48102018453496, latMax: 46.551170162547805,
      lonMin: 9.446559776854315, lonMax: 9.581760535645685 } };
  const plan = pack.plan(imageryWindowAt(v.latitude, v.longitude, 7), v);
  assert.equal(plan.streamed, true);
  assert.ok(plan.tiles.length <= 8);
  assert.ok(plan.tiles.some(item => item.prepared && item.tile.zoom < plan.zoom));
  assert.ok(plan.tiles.some(item => item.prepared && item.tile.zoom > plan.zoom));
  assert.ok(plan.tiles.some(item => !item.prepared && item.tile.zoom === plan.zoom));
  assert.equal(new Set(plan.tiles.map(item => item.tile.key)).size, plan.tiles.length);
  assert.deepEqual(plan.tiles.map(item => item.tile.zoom), plan.tiles.map(item => item.tile.zoom).sort((a, b) => a - b));
  pack.dispose();
});

test('unavailable host disables subsequent dynamic requests while keeping prepared regions', async () => {
  let calls = 0;
  const pack = createStreamedDetailPack({ fetch: async () => { calls++; return new Response('', { status: 404 }); } });
  const plan = pack.plan(parent, view);
  await assert.rejects(pack.load(plan, new AbortController().signal), /host unavailable/);
  for (let i = 0; i < 100; i++) assert.equal(pack.plan(parent, view), null);
  const alps = { latitude: 46.5, longitude: 9.5, height: 4500 };
  assert.ok(pack.plan(imageryWindowAt(alps.latitude, alps.longitude, 7), alps));
  assert.equal(calls, 1);
  pack.retry(); assert.equal(pack.stats().unavailable, false);
  const restored = pack.plan(parent, view);
  assert.equal(restored.streamed, true);
  assert.equal(calls, 1, 'retry only reopens admission, not IO');
  await assert.rejects(pack.load(restored, new AbortController().signal), /host unavailable/);
  assert.equal(calls, 2);
  pack.dispose(); assert.throws(() => pack.retry(), /abort/i);
});

test('invalid service identity cannot reach the bitmap decoder', async () => {
  const pack = createStreamedDetailPack({ fetch: async () => json({ status: 'ready', root: ROOT, key: 'wrong' }),
    decode: () => assert.fail('untrusted identity decoded') });
  await assert.rejects(pack.load(pack.plan(parent, view), new AbortController().signal), /address mismatch/);
  pack.dispose();
});

test('busy admission waits under the same view job then loads real detail, without retrying failed cooks', async () => {
  const delays = [];
  let requests = 0;
  const pack = createStreamedDetailPack({
    waitForRetry: async (signal, delay) => { signal.throwIfAborted(); delays.push(delay); },
    fetch: async url => {
      if (!url.endsWith('.json')) return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
      const key = metadataKey(url);
      requests++;
      if (requests === 1) return new Response(JSON.stringify({ status: 'busy', root: ROOT, key }),
        { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '7' } });
      if (requests === 2) return new Response(JSON.stringify({ status: 'preparing', root: ROOT, key }),
        { status: 202, headers: { 'Content-Type': 'application/json' } });
      const [, z, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
      return json({ status: 'ready', root: ROOT, key,
        entry: { key, file: `tiles/${z}/${x}/${y}.png`, bytes: bytes.length, sha256 } });
    },
    decode: async () => ({ width: 512, height: 512, close() {} }),
  });
  const plan = pack.plan(parent, view);
  const images = await pack.load(plan, new AbortController().signal);
  assert.equal(images.length, plan.tiles.length);
  assert.equal(requests, plan.tiles.length + 2);
  assert.deepEqual(delays, [7000, 3000]);
  pack.dispose();

  let failedCalls = 0;
  const failed = createStreamedDetailPack({ fetch: async () => {
    failedCalls++; return new Response('', { status: 502 });
  }, waitForRetry: () => assert.fail('failed cook must not be automatically retried') });
  await assert.rejects(failed.load(failed.plan(parent, view), new AbortController().signal), /502/);
  assert.equal(failedCalls, 1); failed.dispose();
});

test('busy responses still require identity/state checks and bounded retry delays', async () => {
  for (const [retry, delay] of [['0', 3000], ['9999', 30000], ['nonsense', 3000], [null, 3000]]) {
    const controller = new AbortController(); let calls = 0;
    const pack = createStreamedDetailPack({
      fetch: async url => {
        const key = metadataKey(url);
        calls++;
        return new Response(JSON.stringify({ status: 'busy', root: ROOT, key }), { status: 429,
          headers: { 'Content-Type': 'application/json', ...(retry === null ? {} : { 'Retry-After': retry }) } });
      },
      waitForRetry: async (signal, actual) => {
        assert.equal(actual, delay); controller.abort(Error('camera moved')); signal.throwIfAborted();
      },
    });
    const plan = pack.plan(parent, view);
    await assert.rejects(pack.load(plan, controller.signal), /camera moved/);
    assert.equal(calls, 1); pack.dispose();
  }
  for (const malformed of [{ key: 'foreign' }, { root: '/foreign' }, { status: 'ready' }]) {
    const pack = createStreamedDetailPack({ fetch: async url => new Response(JSON.stringify({
      status: 'busy', key: metadataKey(url), root: ROOT, ...malformed,
    }), { status: 429, headers: { 'Content-Type': 'application/json' } }),
    waitForRetry: () => assert.fail('untrusted busy response must not enter polling') });
    const plan = pack.plan(parent, view);
    await assert.rejects(pack.load(plan, new AbortController().signal), /mismatch/);
    pack.dispose();
  }
});

test('real busy timer releases promptly on camera cancellation without another request', async () => {
  const controller = new AbortController();
  let calls = 0, timer;
  const pack = createStreamedDetailPack({ fetch: async url => {
    const key = metadataKey(url);
    calls++;
    timer = setTimeout(() => controller.abort(Error('camera moved during busy wait')), 20);
    return new Response(JSON.stringify({ status: 'busy', root: ROOT, key }), {
      status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '30' },
    });
  } });
  try {
    const plan = pack.plan(parent, view);
    await assert.rejects(pack.load(plan, controller.signal), /camera moved during busy wait/);
    assert.equal(calls, 1);
  } finally { clearTimeout(timer); pack.dispose(); }
});

test('view cancellation interrupts preparation polling before another request', async () => {
  const controller = new AbortController();
  let calls = 0, plan;
  const pack = createStreamedDetailPack({ fetch: async () => {
    calls++; controller.abort(Error('camera moved'));
    return new Response(JSON.stringify({ root: ROOT, key: plan.tiles[0].tile.key, status: 'preparing' }),
      { status: 202, headers: { 'Content-Type': 'application/json' } });
  } });
  plan = pack.plan(parent, view);
  await assert.rejects(pack.load(plan, controller.signal), /camera moved/);
  assert.equal(calls, 1); pack.dispose();
});

test('sky-facing and orbit views never generate service demand', () => {
  const pack = createStreamedDetailPack();
  assert.equal(pack.plan(parent, { ...view, allowDetail: false }), null);
  assert.equal(pack.plan(parent, { ...view, height: 200000 }), null);
  pack.dispose();
});

test('a wider visible footprint refreshes layer membership even within one atlas bucket', () => {
  const tile = worldcoverOutputTileAt(35.68, 139.76, 12), step = tile.bounds.lonMax - tile.bounds.lonMin;
  const latitude = (tile.bounds.latMin + tile.bounds.latMax) / 2;
  const longitude = tile.bounds.lonMin + step * .125;
  const pack = createStreamedDetailPack({ catalog: { version: 1, status: 'partial-source-integration', tiles: [] } });
  const make = width => pack.plan(imageryWindowAt(latitude, longitude, 7), {
    latitude, longitude, height: 4500, footprintBounds: { latMin: latitude - step * .1,
      latMax: latitude + step * .1, lonMin: longitude - step * width, lonMax: longitude + step * width } });
  const narrow = make(.05), wider = make(.25);
  assert.deepEqual(narrow.bounds, wider.bounds);
  assert.notDeepEqual(narrow.tiles.map(item => item.tile.key), wider.tiles.map(item => item.tile.key));
  assert.notEqual(narrow.key, wider.key, 'resident atlas identity includes its geographic layer membership');
  pack.dispose();
});

test('prepared and streamed paths share the original sixteen-bitmap residency budget', async () => {
  let closed = 0, decoded = 0;
  const pack = createStreamedDetailPack({
    catalog: { version: 1, status: 'partial-source-integration', tiles: [] },
    fetch: async url => {
      if (url.endsWith('.json')) {
        const [, zoom, x, y] = url.match(/tiles\/(\d+)\/(\d+)\/(\d+)\.json$/);
        const key = `imagery/${zoom}/${x}/${y}`;
        return json({ status: 'ready', root: ROOT, key,
          entry: { key, file: `tiles/${zoom}/${x}/${y}.png`, bytes: bytes.length, sha256 } });
      }
      return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
    },
    decode: async () => { decoded++; return { width: 512, height: 512, close() { closed++; } }; },
  });
  for (let i = 0; i < 20; i++) {
    const v = { latitude: 10, longitude: -170 + i * 17, height: 4500 };
    const plan = pack.plan(imageryWindowAt(v.latitude, v.longitude, 7), v);
    await pack.load(plan, new AbortController().signal);
  }
  assert.equal(pack.stats().streamed.resident, 16);
  assert.ok(decoded > 20, 'fine photographs and parents both participate in residency');
  assert.equal(closed, decoded - 16);
  pack.dispose(); assert.equal(closed, decoded);
});
