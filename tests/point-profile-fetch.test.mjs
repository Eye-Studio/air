import test from 'node:test';
import assert from 'node:assert/strict';
import { createPointProfileFetch } from '../tools/helpers/point-profile-fetch.mjs';
const path = '/world-data/terrain-detail/copernicus-point-v1/regions/16/2880/1072.json';
test('transport diagnostics retain TLS code without disabling trust or leaking URL details', async () => {
  const failure=new TypeError('fetch failed',{cause:Object.assign(new Error('private host'),{code:'DEPTH_ZERO_SELF_SIGNED_CERT'})});
  const port=createPointProfileFetch('https://local.invalid/',{fetch:async()=>{throw failure;}});
  await assert.rejects(port(path),error=>error.message==='Point profile transport DEPTH_ZERO_SELF_SIGNED_CERT'&&error.cause===failure);
});
test('point profile host preserves loader headers/status and caller cancellation without sending credentials', async () => {
  const calls = [], abort = new AbortController();
  const port = createPointProfileFetch('https://local.invalid:4173/', { fetch: async (url, init) => {
    calls.push({ url, init }); return new Response('{"status":"ready"}', { headers: { 'x-air-world-data': '1' } });
  } });
  const r = await port(path, { signal: abort.signal, cache: 'no-store', credentials: 'include', redirect: 'follow' });
  assert.equal(r.headers.get('x-air-world-data'), '1'); assert.deepEqual(await r.json(), { status: 'ready' });
  assert.equal(calls[0].url.href, 'https://local.invalid:4173' + path);
  assert.equal(calls[0].init.credentials, 'omit'); assert.equal(calls[0].init.redirect, 'error');
  abort.abort('cancelled'); await assert.rejects(port(path, { signal: abort.signal }), e => e === 'cancelled');
  assert.equal(calls.length, 1);
});
test('origin/path ambiguity and oversized declared or decoded metadata cannot widen point diagnostics', async () => {
  for (const origin of ['http://local.invalid/', 'https://x@y.invalid/', 'https://local.invalid/a', 'https://local.invalid/?x=1']) {
    assert.throws(() => createPointProfileFetch(origin));
  }
  let called = 0;
  const port = createPointProfileFetch('https://local.invalid/', { fetch: async () => { called++; return new Response('ok'); } });
  for (const url of ['https://other.invalid' + path, '/assets/world/a.bin', path + '?token=a', path.replace('/16/', '/../')]) {
    await assert.rejects(port(url));
  }
  assert.equal(called, 0);
  const declared = createPointProfileFetch('https://local.invalid/', { fetch: async () => new Response('small', { headers: { 'content-length': '131073' } }) });
  await assert.rejects(declared(path), /budget/);
  const decoded = createPointProfileFetch('https://local.invalid/', { fetch: async () => new Response(new Uint8Array(131073), { headers: { 'content-length': '1' } }) });
  await assert.rejects((await decoded(path)).arrayBuffer(), /decoded response budget/);
});
