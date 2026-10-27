import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createStreamedDetailPack } from '../env/browser/streamed-detail-imagery.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';

const ROOT = '/world-data/imagery-detail/worldcover-annual-v2';
const view = { latitude: 35.68, longitude: 139.76, height: 4500 };
const parent = imageryWindowAt(view.latitude, view.longitude, 7);
const bytes = Buffer.from('encoded-png-fixture');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const json = state => new Response(JSON.stringify(state), { headers: { 'Content-Type': 'application/json' } });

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

test('unavailable host disables subsequent dynamic requests while keeping prepared regions', async () => {
  let calls = 0;
  const pack = createStreamedDetailPack({ fetch: async () => { calls++; return new Response('', { status: 404 }); } });
  const plan = pack.plan(parent, view);
  await assert.rejects(pack.load(plan, new AbortController().signal), /host unavailable/);
  for (let i = 0; i < 100; i++) assert.equal(pack.plan(parent, view), null);
  const alps = { latitude: 46.5, longitude: 9.5, height: 4500 };
  assert.ok(pack.plan(imageryWindowAt(alps.latitude, alps.longitude, 7), alps));
  assert.equal(calls, 1); pack.dispose();
});

test('invalid service identity cannot reach the bitmap decoder', async () => {
  const pack = createStreamedDetailPack({ fetch: async () => json({ status: 'ready', root: ROOT, key: 'wrong' }),
    decode: () => assert.fail('untrusted identity decoded') });
  await assert.rejects(pack.load(pack.plan(parent, view), new AbortController().signal), /address mismatch/);
  pack.dispose();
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

test('prepared and streamed paths share the original sixteen-bitmap residency budget', async () => {
  let closed = 0;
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
    decode: async () => ({ width: 512, height: 512, close() { closed++; } }),
  });
  for (let i = 0; i < 20; i++) {
    const v = { latitude: 10, longitude: -170 + i * 17, height: 4500 };
    const plan = pack.plan(imageryWindowAt(v.latitude, v.longitude, 7), v);
    await pack.load(plan, new AbortController().signal);
  }
  assert.equal(pack.stats().streamed.resident, 16);
  assert.equal(closed, 4);
  pack.dispose(); assert.equal(closed, 20);
});
