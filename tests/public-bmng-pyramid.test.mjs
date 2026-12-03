import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BMNG_PYRAMID } from '../engine/world/bmng-pyramid-source.mjs';
import { verifyPublicBmngPyramidRelease } from '../tools/verify-bmng-pyramid-release.mjs';

// AIR_TEST_BMNG_PYRAMID_ROOT: optional absolute parent of tiles-lod (never copies assets).
// When set, relative/missing/partial tiles-lod fails closed at load; default checkout skips
// real-asset probes only for manifest-only trees (manifest.json without base-manifest.json).
const envRoot = process.env.AIR_TEST_BMNG_PYRAMID_ROOT?.trim() ?? '';
const explicitRoot = process.env.AIR_TEST_BMNG_PYRAMID_ROOT !== undefined;
if (explicitRoot && !isAbsolute(envRoot)) {
  throw Error('AIR_TEST_BMNG_PYRAMID_ROOT must be absolute');
}
const parent = explicitRoot ? envRoot
  : fileURLToPath(new URL('../assets/world/imagery/nasa-bmng-august/', import.meta.url));
const tilesLod = join(parent, 'tiles-lod');

async function memberPresent(name) {
  try {
    await access(join(tilesLod, name));
    return true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return false;
  }
}

const hasManifest = await memberPresent('manifest.json');
const hasBaseManifest = await memberPresent('base-manifest.json');
if (explicitRoot || hasBaseManifest) {
  if (!hasManifest || !hasBaseManifest) {
    throw Error(`AIR_TEST_BMNG_PYRAMID_ROOT incomplete: expected tiles-lod/manifest.json and base-manifest.json under ${parent}`);
  }
}
let unavailable = false;
if (!explicitRoot) {
  if (!hasManifest) unavailable = 'Permanent BMNG v3 assets unavailable';
  else if (!hasBaseManifest) unavailable = 'Permanent BMNG v3 assets unavailable (manifest-only checkout)';
}

const site = 'https://release.example.invalid/game?ignored=1';
const prefix = `${BMNG_PYRAMID.root}/`;
const expectedTiles = ['1/0/0.jpg', '2/7/3.jpg', '3/0/0.jpg', '4/31/15.jpg',
  '5/0/0.jpg', '6/127/63.jpg', '7/0/0.jpg', '7/189/44.jpg', '7/248/96.jpg'];

function mockAssets(transform = () => undefined) {
  const calls = [];
  return { calls, fetch: async (url, options) => {
    assert.equal(url.origin, 'https://release.example.invalid');
    assert.equal(url.search, '');
    assert.ok(url.pathname.startsWith(prefix));
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    const file = url.pathname.slice(prefix.length);
    assert.match(file, /^(manifest\.json|levels\/[1-7]\.json|columns\/[1-7]\/\d+\.json|[1-7]\/\d+\/\d+\.jpg)$/);
    calls.push(file);
    const bytes = await readFile(join(tilesLod, file));
    return transform(file, bytes, options) ?? new Response(bytes, { headers: { 'content-length': String(bytes.length) } });
  } };
}

test('public v3 probe uses actual pinned assets, all levels and exactly nine geographic samples', { skip: unavailable }, async () => {
  const mock = mockAssets();
  const result = await verifyPublicBmngPyramidRelease(site, mock);
  assert.equal(result.status, 'PASS');
  assert.equal(result.manifestSha256, BMNG_PYRAMID.sha256);
  assert.deepEqual(result.samples.map(sample => sample.file), expectedTiles);
  assert.deepEqual(result.samples.map(sample => sample.zoom), [1, 2, 3, 4, 5, 6, 7, 7, 7]);
  assert.deepEqual(mock.calls.slice(0, 8), ['manifest.json', ...Array.from({ length: 7 }, (_, i) => `levels/${i + 1}.json`)]);
  assert.equal(mock.calls.length, 26);
  assert.equal(new Set(mock.calls).size, 26);
  assert.equal(mock.calls.filter(file => file.endsWith('.jpg')).length, 9);
  assert.match(result.scope, /not exhaustive global HTTP/);
  assert.match(result.scope, /GPU\/FPS/);
  for (const sample of result.samples) {
    assert.ok(sample.bytes > 0 && sample.bytes <= 2 * 1024 * 1024);
    assert.match(sample.sha256, /^[a-f0-9]{64}$/);
  }
});

test('rejects plain HTTP and URL credentials before any fetch', async () => {
  for (const url of ['http://release.example.invalid', 'https://user:secret@release.example.invalid',
    'https://user@release.example.invalid', 'file:///tmp/release']) {
    await assert.rejects(verifyPublicBmngPyramidRelease(url, { fetch: () => assert.fail('must not fetch') }), /trusted HTTPS/);
  }
});

test('HTTP errors fail closed without fetching children', async () => {
  for (const status of [301, 404, 500]) {
    let calls = 0;
    await assert.rejects(verifyPublicBmngPyramidRelease(site, { fetch: async (_, options) => {
      calls++;
      assert.equal(options.redirect, 'error');
      return new Response(null, { status });
    } }), new RegExp(`HTTP ${status}`));
    assert.equal(calls, 1);
  }
});

test('redirect transport errors and redirected responses fail closed', async () => {
  await assert.rejects(verifyPublicBmngPyramidRelease(site, { fetch: async () => { throw Error('redirect blocked'); } }), /redirect blocked/);
  const response = new Response('untrusted');
  Object.defineProperty(response, 'redirected', { value: true });
  await assert.rejects(verifyPublicBmngPyramidRelease(site, { fetch: async () => response }), /redirect/);
});

test('stream overflow without Content-Length cancels immediately', async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(BMNG_PYRAMID.bytes + 1)); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(verifyPublicBmngPyramidRelease(site, { fetch: async () => new Response(body) }), /transfer budget/);
  assert.equal(cancelled, true);
});

test('declared overflow and truncated streams fail closed', async () => {
  await assert.rejects(verifyPublicBmngPyramidRelease(site, { fetch: async () => new Response(null,
    { headers: { 'content-length': String(BMNG_PYRAMID.bytes + 1) } }) }), /size/);
  await assert.rejects(verifyPublicBmngPyramidRelease(site, { fetch: async () => new Response(new Uint8Array(12)) }), /integrity/);
});

for (const target of ['manifest.json', 'levels/7.json', 'columns/7/189.json', '7/248/96.jpg']) {
  test(`actual-asset corrupt SHA fails closed at ${target}`, { skip: unavailable }, async () => {
    const mock = mockAssets((file, bytes) => {
      if (file !== target) return;
      const corrupt = Uint8Array.from(bytes);
      corrupt[corrupt.length - 1] ^= 1;
      return new Response(corrupt);
    });
    await assert.rejects(verifyPublicBmngPyramidRelease(site, mock), /integrity/);
    assert.equal(mock.calls.at(-1), target);
  });
}

test('actual-asset chunked streaming succeeds without Content-Length', { skip: unavailable }, async () => {
  const mock = mockAssets((_, bytes) => new Response(new ReadableStream({
    start(controller) {
      for (let start = 0; start < bytes.length; start += 997) controller.enqueue(bytes.subarray(start, start + 997));
      controller.close();
    },
  })));
  assert.equal((await verifyPublicBmngPyramidRelease(site, mock)).status, 'PASS');
});

test('decoded compressed bodies use pinned decoded size/SHA, not encoded Content-Length', { skip: unavailable }, async () => {
  for (const encoding of ['gzip', 'br', 'deflate']) {
    const mock = mockAssets((_, bytes) => new Response(bytes, { headers: {
      'content-encoding': encoding, 'content-length': String(Math.ceil(bytes.length / 2)),
    } }));
    assert.equal((await verifyPublicBmngPyramidRelease(site, mock)).status, 'PASS');
  }
});

test('compression does not bypass decoded integrity or transfer/wire budgets', { skip: unavailable }, async () => {
  for (const [body, length, error] of [
    [new Uint8Array(12), '6', /integrity/],
    [new Uint8Array(BMNG_PYRAMID.bytes + 1), '12', /transfer budget/],
    [new Uint8Array(12), '65537', /size/],
    [new Uint8Array(12), 'invalid', /size/],
  ]) {
    await assert.rejects(verifyPublicBmngPyramidRelease(site, { fetch: async () => new Response(body,
      { headers: { 'content-encoding': 'gzip', 'content-length': length } }) }), error);
  }
});
