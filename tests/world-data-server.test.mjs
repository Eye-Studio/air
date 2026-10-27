import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldDataServer, startWorldDataServer } from '../tools/world-data-server.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function listen(t, store) {
  const server = createWorldDataServer(store);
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
  const path = '/world-data/imagery-detail/worldcover-annual-v2/tiles/12/4952/779.json';
  const response = await fetch(base + path);
  assert.equal(response.status, 202); assert.equal(response.headers.get('x-air-world-data'), '1');
  assert.equal((await response.json()).status, 'queued');
  const head = await fetch(base + path, { method: 'HEAD' });
  assert.equal(head.status, 404); assert.equal(head.headers.get('x-air-world-data'), '1');
});

test('unanticipated port errors are redacted rather than crashing the listener', async t => {
  const { base } = await listen(t, { dispose() {}, request: async () => { throw Error('private-file-name'); } });
  const response = await fetch(base + '/world-data/imagery-detail/worldcover-annual-v2/tiles/12/4952/779.json');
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
