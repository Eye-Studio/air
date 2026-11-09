import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { respondStaticFile } from '../tools/static-file-response.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'air-static-'));
  const data = Buffer.from('terrain and JavaScript payload\n'.repeat(16384));
  for (const ext of ['airdem', 'fbx', 'js', 'mjs', 'css', 'json', 'wasm', 'html', 'png', 'jpg'])
    await writeFile(join(root, 'asset.' + ext), data);
  await writeFile(join(root, 'large.airdem'), randomBytes(8 * 1024 * 1024));
  let active = 0;
  const server = createServer(async (req, res) => {
    active++;
    try { await respondStaticFile(req, res, join(root, req.url.slice(1)), { contentType: 'application/octet-stream' }); }
    finally { active--; }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const get = (path = 'asset.airdem', headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path: '/' + path, headers, method }, res => {
      const chunks = [];
      res.on('data', b => chunks.push(b));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject); req.end();
  });
  return { root, data, server, get, active: () => active };
}

test('raw GET and HEAD have raw length, validators and revalidation-friendly caching', async t => {
  const { get, data } = await fixture(t);
  const raw = await get();
  assert.equal(raw.status, 200); assert.deepEqual(raw.body, data);
  assert.equal(Number(raw.headers['content-length']), data.length);
  assert.equal(raw.headers['cache-control'], 'no-cache');
  assert.equal(raw.headers.vary, 'Accept-Encoding');
  assert.ok(raw.headers.etag); assert.ok(Number.isFinite(Date.parse(raw.headers['last-modified'])));
  const head = await get('asset.airdem', {}, 'HEAD');
  assert.equal(head.status, 200); assert.equal(head.body.length, 0);
  assert.equal(Number(head.headers['content-length']), data.length);
  assert.equal(head.headers['content-encoding'], undefined); assert.equal(head.headers.etag, raw.headers.etag);
  assert.equal((await get('asset.html')).headers['cache-control'], 'no-cache');
});

test('HEAD negotiates the same gzip representation as GET without a raw length', async t => {
  const {get}=await fixture(t);
  for(const encoding of ['gzip','gzip;q=0','*;q=1, gzip;q=0']){
    const headers={'Accept-Encoding':encoding};
    const head=await get('asset.fbx',headers,'HEAD'),body=await get('asset.fbx',headers);
    assert.equal(head.status,200);assert.equal(head.body.length,0);
    assert.equal(head.headers['content-encoding'],body.headers['content-encoding']);
    assert.equal(head.headers['content-length'],body.headers['content-length']);
    assert.equal(head.headers.etag,body.headers.etag);
  }
});

test('gzip streams compressible assets but not media, and honors explicit q=0 over wildcard', async t => {
  const { get, data } = await fixture(t);
  for (const ext of ['airdem', 'fbx', 'js', 'mjs', 'css', 'json', 'wasm']) {
    const r = await get('asset.' + ext, { 'Accept-Encoding': 'br, gzip;q=0.8' });
    assert.equal(r.headers['content-encoding'], 'gzip', ext);
    assert.equal(r.headers['content-length'], undefined); assert.equal(r.headers.vary, 'Accept-Encoding');
    assert.deepEqual(gunzipSync(r.body), data);
  }
  for (const encoding of ['gzip;q=0', '*;q=1, gzip;q=0', 'gzip;q=0.000', '*;q=0', 'br', 'gzip;q=bogus']) {
    const r = await get('asset.airdem', { 'Accept-Encoding': encoding });
    assert.equal(r.headers['content-encoding'], undefined, encoding); assert.deepEqual(r.body, data);
  }
  assert.equal((await get('asset.js', { 'Accept-Encoding': '*' })).headers['content-encoding'], 'gzip');
  for (const ext of ['png', 'jpg']) {
    const r = await get('asset.' + ext, { 'Accept-Encoding': 'gzip' });
    assert.equal(r.headers['content-encoding'], undefined); assert.deepEqual(r.body, data);
  }
});

test('ETag and Last-Modified return bodyless 304; If-None-Match takes precedence', async t => {
  const { get } = await fixture(t), first = await get();
  for (const headers of [
    { 'If-None-Match': first.headers.etag, 'Accept-Encoding': 'gzip' },
    { 'If-None-Match': '"other", ' + first.headers.etag.replace(/^W\//, '') },
    { 'If-None-Match': '*' },
    { 'If-Modified-Since': first.headers['last-modified'] },
  ]) {
    const r = await get('asset.airdem', headers);
    assert.equal(r.status, 304); assert.equal(r.body.length, 0);
    assert.equal(r.headers['content-length'], undefined); assert.equal(r.headers.etag, first.headers.etag);
    assert.equal(r.headers.vary, 'Accept-Encoding');
  }
  assert.equal((await get('asset.airdem', { 'If-None-Match': '"different"', 'If-Modified-Since': first.headers['last-modified'] })).status, 200);
  assert.equal((await get('asset.airdem', { 'If-Modified-Since': 'invalid' })).status, 200);
  assert.equal((await get('missing.airdem')).status, 404);
  assert.equal((await get('asset.airdem', {}, 'POST')).status, 405);
});

test('client disconnect aborts raw/gzip pipelines and releases the opened file', async t => {
  const { root, get, server, active } = await fixture(t);
  for (const encoding of ['identity', 'gzip']) {
    await new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: server.address().port, path: '/large.airdem', headers: { 'Accept-Encoding': encoding } }, res => {
        res.once('data', () => { res.destroy(); resolve(); });
        res.on('error', () => {});
      });
      req.on('error', reject); req.end();
    });
    for (let i = 0; active() && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(active(), 0, 'response helper must settle after disconnect');
  }
  await rm(join(root, 'large.airdem'));
  assert.equal((await get('asset.js')).status, 200);
});
