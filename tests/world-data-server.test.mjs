import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldDataServer, startWorldDataServer } from '../tools/world-data-server.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { DETAIL_HTTP_ROOT } from '../tools/world-detail-http.mjs';

test('production proxy and CI health probe route the active immutable generation', () => {
  const nginx = readFileSync(new URL('../deploy/nginx.conf', import.meta.url), 'utf8');
  const route = nginx.match(/location ~ (\^\/world-data\/[^ ]+) \{/);
  assert.ok(route, 'bounded data proxy location');
  const pattern = new RegExp(route[1]);
  assert.ok(pattern.test(DETAIL_HTTP_ROOT + '/tiles/12/4952/779.json'));
  assert.ok(pattern.test('/world-data/imagery-detail/swissimage-v1/tiles/18/1/1.json'));
  assert.ok(pattern.test('/world-data/terrain-detail/copernicus-point-v1/tiles/1/1/1.json'));
  assert.equal(pattern.test('/world-data/imagery-detail/worldcover-annual-v2/tiles/12/4952/779.json'), false);
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('http://proxy' + DETAIL_HTTP_ROOT + '/tiles/12/4952/779.json'));
  assert.equal(workflow.includes('worldcover-annual-v2/'), false);
});

async function listen(t, store, options) {
  const server = createWorldDataServer(store, options);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('data-only health is non-mutating, bounded and does not serve static files', async t => {
  let disposals = 0;
  const { server, base } = await listen(t, { dispose() { disposals++; },
    request: () => assert.fail('health started preparation'), asset: () => assert.fail('health read an asset') });
  assert.equal(server.maxConnections, 64);
  assert.equal(server.headersTimeout, 5000);
  const health = await fetch(base + '/healthz');
  assert.equal(health.status, 200); assert.deepEqual(await health.json(), { status: 'ok' });
  const head = await fetch(base + '/healthz', { method: 'HEAD' });
  assert.equal(head.status, 200); assert.equal(await head.text(), '');
  assert.equal((await fetch(base + '/assets/private.txt')).status, 404);
  assert.equal(disposals, 0);
});

test('data service routes metadata and distinguishes itself from static 404 pages', async t => {
  const { base } = await listen(t, { dispose() {}, request: async () => ({ status: 'queued', key: 'imagery/12/4952/779' }),
    asset: async () => null });
  const path = '/world-data/imagery-detail/worldcover-annual-v3/tiles/12/4952/779.json';
  const response = await fetch(base + path);
  assert.equal(response.status, 202); assert.equal(response.headers.get('x-air-world-data'), '1');
  assert.equal((await response.json()).status, 'queued');
  const head = await fetch(base + path, { method: 'HEAD' });
  assert.equal(head.status, 404); assert.equal(head.headers.get('x-air-world-data'), '1');
});

test('regional photos share the bounded data listener without crossing provider stores', async t => {
  let regionalRequests = 0, globalRequests = 0, disposed = 0;
  const { server, base } = await listen(t, { dispose() { disposed++; },
    request: async () => { globalRequests++; return { status: 'queued', key: 'imagery/12/4952/779' }; },
    asset: async () => null,
  }, { regionalStore: { dispose() { disposed++; },
    request: async () => { regionalRequests++; return { status: 'queued', key: 'imagery/18/275978/63351' }; },
    asset: async () => null,
  } });
  const path = '/world-data/imagery-detail/swissimage-v1/tiles/18/275978/63351.json';
  const head = await fetch(base + path, { method: 'HEAD' });
  assert.equal(head.status, 404); assert.equal(regionalRequests, 0);
  const response = await fetch(base + path);
  assert.equal(response.status, 202);
  assert.equal((await response.json()).root, '/world-data/imagery-detail/swissimage-v1');
  assert.equal(regionalRequests, 1); assert.equal(globalRequests, 0);
  assert.equal((await fetch(base + path, { method: 'POST' })).status, 405);
  assert.equal(regionalRequests, 1);
  await new Promise(resolve => server.close(resolve)); assert.equal(disposed, 2);
});

test('unanticipated port errors are redacted rather than crashing the listener', async t => {
  const { base } = await listen(t, { dispose() {}, request: async () => { throw Error('private-file-name'); } });
  const response = await fetch(base + '/world-data/imagery-detail/worldcover-annual-v3/tiles/12/4952/779.json');
  assert.equal(response.status, 502);
  assert.ok(!(await response.text()).includes('private-file-name'));
  assert.equal((await fetch(base + '/healthz')).status, 200);
});

test('startup requires an explicit owned writable root and valid listener/policy settings', async t => {
  const root = await mkdtemp(join(tmpdir(), 'air-data-listener-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(startWorldDataServer({}), /ROOT/);
  await assert.rejects(startWorldDataServer({ AIR_WORLD_DETAIL_ROOT: root, PORT: 'invalid' }), /port/);
  await assert.rejects(startWorldDataServer({ AIR_WORLD_DETAIL_ROOT: root,
    AIR_WORLD_DETAIL_MAX_GIB: 'invalid' }), /policy/);
});
