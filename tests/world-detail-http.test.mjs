import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldDetailHandler, DETAIL_HTTP_ROOT } from '../tools/world-detail-http.mjs';

async function invoke(store, { url = `${DETAIL_HTTP_ROOT}/tiles/12/4312/989.json`,
  method = 'GET', headers = {} } = {}) {
  const res = { writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body; } };
  const handled = await createWorldDetailHandler(store)({ url, method, headers }, res);
  return { ...res, handled };
}

test('JSON demand returns bounded polling state, not a long-held request', async () => {
  let calls = 0;
  const out = await invoke({ request: async (...args) => {
    calls++; assert.deepEqual(args, [12, 4312, 989]); return { status: 'preparing' };
  } });
  assert.equal(out.status, 202); assert.equal(out.headers['Retry-After'], '3');
  assert.equal(JSON.parse(out.body).root, DETAIL_HTTP_ROOT); assert.equal(calls, 1);
});

test('route rejects malformed addresses, cross-site requests and mutation methods before touching store', async () => {
  for (const input of [{ url: `${DETAIL_HTTP_ROOT}/tiles/12/../989.json` },
    { headers: { 'sec-fetch-site': 'cross-site' } }, { method: 'POST' }]) {
    const out = await invoke({}, input); assert.ok([400, 403, 405].includes(out.status));
  }
  assert.equal((await invoke({}, { url: '/unrelated' })).handled, false);
  assert.equal(DETAIL_HTTP_ROOT, '/world-data/imagery-detail/worldcover-annual-v3');
  assert.equal((await invoke({}, {
    url: '/world-data/imagery-detail/worldcover-annual-v2/tiles/12/4312/989.png',
  })).handled, false);
});

test('HEAD never starts preparation and absent PNG never triggers cooking', async () => {
  let reads = 0;
  const store = { asset: async () => { reads++; return null; }, request: () => assert.fail('unexpected preparation') };
  const head = await invoke(store, { method: 'HEAD' });
  assert.equal(head.status, 404); assert.equal(head.body, undefined);
  assert.equal((await invoke(store, { url: `${DETAIL_HTTP_ROOT}/tiles/12/4312/989.png` })).status, 404);
  assert.equal(reads, 2);
});

test('queue saturation and provider failure are explicit and do not leak host paths', async () => {
  assert.equal((await invoke({ request: async () => ({ status: 'busy' }) })).status, 429);
  const out = await invoke({ request: async () => { throw Error('C:/private/provider'); } });
  assert.equal(out.status, 502); assert.ok(!out.body.includes('private'));
});
