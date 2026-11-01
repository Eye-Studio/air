import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { createPointReliefStore } from '../tools/point-relief-store.mjs';
import { createPointReliefHandler } from '../tools/point-relief-http.mjs';
import { createPointReliefLoader } from '../engine/terrain/point-relief-loader.mjs';
import { pointReliefPlan, POINT_RELIEF_HTTP_ROOT } from '../engine/terrain/point-relief-demand.mjs';

test('live fixed Copernicus ocean object -> real worker -> HTTP coverage -> unchanged parent', {
  skip: process.env.AIR_POINT_COVERAGE_LIVE !== '1' && 'Explicit network probe only', timeout: 25000,
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'air-point-coverage-live-'));
  let claims = 0, requests = 0;
  const store = createPointReliefStore({ root, deadlineMs: 15000,
    admission: { async claim() { claims++; return { allowed: true }; } } });
  const handle = createPointReliefHandler(store);
  const server = createServer(async (req, res) => { requests++; if (!await handle(req, res)) { res.writeHead(404); res.end(); } });
  t.after(async () => {
    store.dispose(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(basename(root).startsWith('air-point-coverage-live-'));
    await rm(root, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const plan = pointReliefPlan(23, 135), origin = `http://127.0.0.1:${server.address().port}`;
  const metadata = origin + POINT_RELIEF_HTTP_ROOT + '/' + plan.file.replace('.bin', '.json');
  let response, state;
  const deadline = Date.now() + 20000;
  do {
    response = await fetch(metadata, { signal: AbortSignal.timeout(3000) }); state = await response.json();
    if (response.status !== 202) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  } while (Date.now() < deadline);
  assert.equal(response.status, 200, JSON.stringify(state));
  assert.equal(state.status, 'unavailable'); assert.equal(state.reason, 'source-coverage');
  assert.equal(state.entry, undefined); assert.equal(await store.asset(plan.x, plan.y), null);
  assert.deepEqual(await readdir(root), [], 'no fabricated height assets or partial receipts');
  const loader = createPointReliefLoader({ fetch: url => fetch(origin + url) });
  t.after(() => loader.dispose());
  const parent = Object.freeze({ marker: 'existing ETOPO generation' });
  assert.equal(await loader.load(parent, { plan, radius: 6371000 }), parent);
  const count = requests;
  assert.equal(await loader.load(parent, { plan, radius: 6371000 }), parent);
  assert.equal(requests, count); assert.equal(claims, 1);
  assert.equal(loader.stats().unavailable, false); assert.equal(loader.stats().error, null);
  console.log(JSON.stringify({ scope: 'real provider/worker/HTTP/loader, not GPU or FPS',
    key: plan.key, status: state.status, reason: state.reason, claims, requests, parentIdentity: true }));
});
