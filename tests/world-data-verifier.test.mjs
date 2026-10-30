import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { verifyWorldDataRelease } from '../tools/verify-world-data-release.mjs';

const SITE = 'https://release.example.invalid/';
const ROOT = '/world-data/imagery-detail/worldcover-annual-v3';
const META = `${ROOT}/tiles/12/4952/779.json`;
const PNG_PATH = `${ROOT}/tiles/12/4952/779.png`;
const KEY = 'imagery/12/4952/779';
const FILE = 'tiles/12/4952/779.png';
const MARKER = { 'x-air-world-data': '1' };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function pngBytes(width = 512, height = 512) {
  const data = Buffer.alloc(width * height * 4, 0);
  for (let i = 0; i < data.length; i += 4) { data[i] = 10; data[i + 1] = 20; data[i + 2] = 30; data[i + 3] = 255; }
  return PNG.sync.write({ width, height, data });
}

function jsonResponse(status, value, headers = {}) {
  const body = Buffer.from(JSON.stringify(value));
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/json', 'content-length': String(body.length), ...MARKER, ...headers },
  });
}

function pngResponse(bytes, headers = {}) {
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': 'image/png', 'content-length': String(bytes.length), ...MARKER, ...headers,
    },
  });
}

function headResponse(status) {
  return new Response(null, { status, headers: { ...MARKER } });
}

test('readonly HEAD accepts 404 and 200 without GET or preparation', async () => {
  for (const status of [404, 200]) {
    const calls = [];
    const result = await verifyWorldDataRelease(SITE, {
      fetcher: async (url, options) => {
        calls.push({ path: url.pathname, method: options.method });
        assert.equal(options.redirect, 'error');
        assert.equal(options.cache, 'no-store');
        assert.equal(options.method, 'HEAD');
        return headResponse(status);
      },
    });
    assert.deepEqual(calls, [{ path: META, method: 'HEAD' }]);
    assert.equal(result.address, SITE);
    assert.equal(result.prepared, false);
    assert.equal(result.status, status === 200 ? 'ready' : 'absent');
    assert.equal(result.key, undefined);
  }
});

test('rejects missing x-air-world-data marker on every probe', async () => {
  await assert.rejects(verifyWorldDataRelease(SITE, {
    fetcher: async () => new Response(null, { status: 404 }),
  }), /marker/);
  await assert.rejects(verifyWorldDataRelease(SITE, {
    prepare: true, pollIntervalMs: 0, maxWaitMs: 1000,
    fetcher: async () => new Response(JSON.stringify({ status: 'ready' }), {
      status: 200, headers: { 'content-type': 'application/json' },
    }),
  }), /marker/);
});

test('prepare polls 202 then verifies ready metadata and fixed 512 PNG', async () => {
  const bytes = pngBytes();
  const digest = sha(bytes);
  let phase = 0;
  const calls = [];
  const result = await verifyWorldDataRelease(SITE, {
    prepare: true, pollIntervalMs: 0, maxWaitMs: 5000,
    fetcher: async (url, options) => {
      calls.push({ path: url.pathname, method: options.method || 'GET' });
      assert.equal(url.href, new URL(url.pathname, SITE).href);
      if (url.pathname === META) {
        assert.equal(options.method, 'GET');
        if (phase++ === 0) {
          return jsonResponse(202, { status: 'queued', key: KEY, root: ROOT }, { 'retry-after': '3' });
        }
        return jsonResponse(200, {
          status: 'ready', key: KEY, root: ROOT,
          entry: { file: FILE, bytes: bytes.length, sha256: digest, key: KEY },
        });
      }
      assert.equal(url.pathname, PNG_PATH);
      assert.equal(options.method, 'GET');
      return pngResponse(bytes);
    },
  });
  assert.equal(result.prepared, true);
  assert.equal(result.status, 'ready');
  assert.equal(result.key, KEY);
  assert.equal(result.bytes, bytes.length);
  assert.equal(result.sha256, digest);
  assert.deepEqual(calls.map(c => c.path), [META, META, PNG_PATH]);
});

test('prepare rejects invalid metadata, oversize, hash mismatch and PNG dimensions', async () => {
  const good = pngBytes();
  const small = pngBytes(256, 256);
  const cases = [
    [{ status: 'ready', key: KEY, root: '/other', entry: { file: FILE, bytes: good.length, sha256: sha(good) } }, /ready identity/],
    [{ status: 'ready', key: KEY, root: ROOT, entry: { file: 'tiles/1/2/3.png', bytes: good.length, sha256: sha(good) } }, /ready entry/],
    [{ status: 'ready', key: KEY, root: ROOT, entry: { file: FILE, bytes: 2 * 1024 * 1024 + 1, sha256: sha(good) } }, /ready entry/],
    [{ status: 'ready', key: KEY, root: ROOT, entry: { file: FILE, bytes: good.length, sha256: '0'.repeat(64) } }, /PNG integrity/],
    [{ status: 'ready', key: KEY, root: ROOT, entry: { file: FILE, bytes: small.length, sha256: sha(small) } }, /PNG dimensions/],
  ];
  for (const [meta, error] of cases) {
    await assert.rejects(verifyWorldDataRelease(SITE, {
      prepare: true, pollIntervalMs: 0, maxWaitMs: 5000,
      fetcher: async (url) => {
        if (url.pathname === META) return jsonResponse(200, meta);
        if (meta.entry.sha256 === '0'.repeat(64)) return pngResponse(good);
        if (meta.entry.bytes === small.length) return pngResponse(small);
        return pngResponse(good);
      },
    }), error);
  }
  let cancelled = false;
  const oversize = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(16 * 1024 + 1)); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(verifyWorldDataRelease(SITE, {
    prepare: true, pollIntervalMs: 0, maxWaitMs: 5000,
    fetcher: async () => new Response(oversize, { status: 200, headers: { ...MARKER } }),
  }), /transfer budget/);
  assert.equal(cancelled, true);
});

test('rejects plain HTTP, credentials, query and hash before any fetch', async () => {
  for (const url of [
    'http://release.example.invalid/',
    'https://user:secret@release.example.invalid/',
    'https://user@release.example.invalid/',
    'https://release.example.invalid/?q=1',
    'https://release.example.invalid/#frag',
    'https://release.example.invalid/path',
    'file:///tmp/release',
  ]) {
    await assert.rejects(verifyWorldDataRelease(url, {
      fetcher: () => assert.fail('must not fetch'),
    }), /plain HTTPS/);
  }
});

test('oversized IHDR dimensions are refused before decoding or allocation', async () => {
  const bytes = pngBytes();
  bytes.writeUInt32BE(0x1000000, 16);
  await assert.rejects(verifyWorldDataRelease(SITE, { prepare: true,
    fetcher: async url => url.pathname === META
      ? jsonResponse(200, { status: 'ready', key: KEY, root: ROOT,
        entry: { file: FILE, bytes: bytes.length, sha256: sha(bytes) } })
      : pngResponse(bytes),
  }), /PNG dimensions/);
});

test('pending responses and an unresponsive fetch cannot escape the deadline', async () => {
  await assert.rejects(verifyWorldDataRelease(SITE, { prepare: true, maxWaitMs: 20, pollIntervalMs: 5,
    fetcher: async () => jsonResponse(202, { status: 'preparing', root: ROOT, key: KEY }),
  }), /deadline|timeout/);
  await assert.rejects(verifyWorldDataRelease(SITE, { maxWaitMs: 10,
    fetcher: () => new Promise(() => {}),
  }), /timeout/);
});
