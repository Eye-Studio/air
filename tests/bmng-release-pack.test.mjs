import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';
import { includeBmngReleaseAsset, verifyBmngReleasePack } from '../tools/bmng-release-pack.mjs';
import { ensureBmngSourceFile } from '../tools/prepare-bmng-release.mjs';
import { verifyPublicBmngRelease } from '../tools/verify-bmng-release.mjs';

test('release predicate keeps only cooked jpg/columns/manifest and excludes raw/source/rows', () => {
  assert.equal(includeBmngReleaseAsset('assets/world/imagery/nasa-bmng-august/tiles/manifest.json'), true);
  assert.equal(includeBmngReleaseAsset('assets/world/imagery/nasa-bmng-august/tiles/columns/7/255.json'), true);
  assert.equal(includeBmngReleaseAsset('assets/world/imagery/nasa-bmng-august/tiles/7/128/64.jpg'), true);
  for (const path of ['assets/world/imagery/nasa-bmng-august/source/a.tif',
    'assets/world/imagery/nasa-bmng-august/source-manifest.json',
    'assets/world/imagery/nasa-bmng-august/tiles/rows/7/0.json',
    'assets/world/imagery/nasa-bmng-august/tiles/7/0/0.jpg.part',
    'assets/world/imagery/nasa-bmng-august/tiles/7/256/0.jpg']) {
    assert.equal(includeBmngReleaseAsset(path), false);
  }
});

test('malformed pack root rejects without requiring a full tile tree', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'air-bmng-pack-'));
  try {
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({ version: 2, status: 'partial' }) + '\n');
    await assert.rejects(verifyBmngReleasePack(dir), /incomplete manifest/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('corrupt existing source is preserved; helper never fetches a replacement', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'air-bmng-src-'));
  const path = join(dir, 'source.tif');
  try {
    await writeFile(path, 'preserve-corrupt-source');
    await assert.rejects(ensureBmngSourceFile(path, {
      url: 'https://example.test/bmng.tif', bytes: 32, sha256: 'a'.repeat(64),
    }, { fetch: () => { throw Error('must not fetch'); } }), /size|SHA/);
    assert.equal(await readFile(path, 'utf8'), 'preserve-corrupt-source');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('public release probe verifies real pinned manifest, columns and eight global JPEGs over HTTPS', async () => {
  const external = process.env.AIR_TEST_BMNG_PYRAMID_ROOT;
  assert.ok(external === undefined || isAbsolute(external), 'AIR_TEST_BMNG_PYRAMID_ROOT must be absolute');
  const requests = [];
  const result = await verifyPublicBmngRelease('https://air.example.test', { fetch: async (url, options) => {
    assert.equal(url.protocol, 'https:'); assert.equal(options.redirect, 'error');
    requests.push(url.pathname);
    let path = join(process.cwd(), url.pathname.slice(1));
    if (external !== undefined) {
      // Mirror the production Nginx v2 aliases over the read-only v3 pack.
      const prefix = '/assets/world/imagery/nasa-bmng-august/tiles/';
      assert.ok(url.pathname.startsWith(prefix));
      const file = url.pathname.slice(prefix.length);
      assert.match(file, /^(manifest\.json|columns\/7\/\d+\.json|7\/\d+\/\d+\.jpg)$/);
      path = join(external, 'tiles-lod', file === 'manifest.json' ? 'base-manifest.json' : file);
    }
    return new Response(await readFile(path));
  } });
  assert.equal(result.status, 'PASS'); assert.equal(result.samples.length, 8);
  assert.equal(requests.filter(path => path.endsWith('.jpg')).length, 8);
  await assert.rejects(verifyPublicBmngRelease('http://air.example.test'), /HTTPS/);
});

test('pinned source helper accepts valid bytes and rejects corruption without leaving partials', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'air-bmng-transfer-'));
  const data = Buffer.from('small verified transfer'), sha256 = createHash('sha256').update(data).digest('hex');
  const entry = { url: 'https://example.test/source', bytes: data.length, sha256 };
  try {
    const good = join(dir, 'good.tif');
    assert.equal(await ensureBmngSourceFile(good, entry, { fetch: async () => new Response(data) }), 'downloaded');
    assert.deepEqual(await readFile(good), data);
    assert.equal(await ensureBmngSourceFile(good, entry, { fetch: () => { throw Error('must reuse'); } }), 'reused');
    for (const [name, value] of [['truncated', data.subarray(0, 2)], ['wrong-hash', Buffer.alloc(data.length)], ['overflow', Buffer.alloc(data.length + 1)]]) {
      const path = join(dir, name + '.tif');
      await assert.rejects(ensureBmngSourceFile(path, entry, { fetch: async () => new Response(value) }), /SHA|size|budget/);
      await assert.rejects(readFile(path), { code: 'ENOENT' });
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
