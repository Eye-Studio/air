import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { mkdtemp, readdir, rmdir, writeFile, unlink, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyEtopoReleasePack, ETOPO_RELEASE_FILES } from '../tools/etopo-release-pack.mjs';
import { includeReleaseAsset } from '../tools/terrain-release-assets.mjs';
import { ETOPO60_PACK, ETOPO60_SOURCE } from '../engine/terrain/etopo-source.mjs';
import { downloadEtopoSource, prepareEtopoRelease } from '../tools/prepare-etopo-release.mjs';
import { verifyPublicEtopoRelease } from '../tools/verify-etopo-release.mjs';

const root = new URL('../assets/world/terrain/global/tiles-60s/', import.meta.url);
const present = existsSync(new URL('manifest.json', root));

test('release includes every declared global tile, but no raw source or undeclared payload', () => {
  assert.equal(ETOPO_RELEASE_FILES.length, 2593);
  assert.equal(new Set(ETOPO_RELEASE_FILES).size, 2593);
  for (const file of ETOPO_RELEASE_FILES) {
    assert.equal(includeReleaseAsset(`assets/world/terrain/global/tiles-60s/${file}`), true);
  }
  for (const file of ['global/raw.tif', 'global/tiles-60s/72/0.airtile',
    'global/tiles-60s/0/36.airtile', 'global/tiles-60s/0/0.airtile.part']) {
    assert.equal(includeReleaseAsset(`assets/world/terrain/${file}`), false);
  }
});

test('actual complete permanent release pack verifies all2592 SHA-pinned tiles',
  { skip: !present && 'Permanent60s assets absent' }, async () => {
    const result = await verifyEtopoReleasePack(fileURLToPath(root));
    assert.equal(result.tiles, 2592); assert.equal(result.bytes, ETOPO60_PACK.bytes);
  });

test('bad pinned manifest or tile is rejected before later payloads are read',
  { skip: !present && 'Permanent60s assets absent' }, async () => {
    const manifest = readFileSync(new URL('manifest.json', root));
    const seen = [];
    await assert.rejects(verifyEtopoReleasePack('', {
      size: async () => ETOPO60_PACK.manifestBytes,
      read: async path => { seen.push(path); const bad = Buffer.from(manifest); bad[10] ^= 1; return bad; },
    }), /manifest SHA/);
    assert.deepEqual(seen, ['manifest.json']); seen.length = 0;
    await assert.rejects(verifyEtopoReleasePack('', {
      size: async path => path === 'manifest.json' ? manifest.length : ETOPO60_PACK.tileBytes,
      read: async path => { seen.push(path); return path === 'manifest.json' ? manifest : new Uint8Array(1); },
    }), /tile SHA/);
    assert.deepEqual(seen, ['manifest.json', '0/0.airtile']);
  });

test('source download fails closed on HTTP, announced overflow, truncation and cancellation, cleaning partials', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'air-etopo-release-'));
  const source = join(dir, 'source.tif');
  try {
    for (const response of [new Response(null, { status: 503 }),
      new Response(null, { headers: { 'content-length': String(ETOPO60_SOURCE.bytes + 1) } }),
      new Response(new Uint8Array([1, 2, 3]))]) {
      await assert.rejects(downloadEtopoSource(source, { fetch: async () => response }), /HTTP|advertised size|transfer size/);
      assert.deepEqual(await readdir(dir), [], 'no corrupt public source or partial left');
    }
    const abort = new AbortController(); abort.abort(Error('test cancel'));
    await assert.rejects(downloadEtopoSource(source, { signal: abort.signal,
      fetch: () => { throw Error('must not fetch'); } }), /test cancel/);
    await writeFile(source, 'preserve unrelated source');
    await assert.rejects(prepareEtopoRelease({ source, output: join(dir, 'absent-pack'),
      onProgress() {}, fetch: () => { throw Error('must not fetch'); } }), /source size mismatch/);
    assert.equal(await readFile(source, 'utf8'), 'preserve unrelated source');
    await unlink(source);
  } finally { await rmdir(dir); }
});

test('Docker isolates stable geodata inputs and transfers only validated cooked assets to runtime', () => {
  const docker = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  const stage = docker.slice(docker.indexOf('FROM node-deps AS terrain')).split(/\r?\nFROM /)[0];
  assert.match(stage, /RUN node tools\/prepare-etopo-release\.mjs/);
  assert.doesNotMatch(stage, /COPY (?:shaders|env|rhi|assets|\.) /);
  assert.match(docker, /COPY --from=terrain .*tiles-60s .*tiles-60s/);
  assert.match(docker, /COPY --from=build \/app\/dist \/usr\/share\/nginx\/html/);
  assert.match(docker, /npm run build && rm -r \/app\/dist\/assets\/world\/terrain\/global\/tiles-60s/);
  const stableDataCopy = docker.indexOf('COPY --from=terrain', docker.indexOf('FROM nginx:'));
  assert.ok(stableDataCopy > 0 && stableDataCopy < docker.indexOf('COPY --from=build'),
    'permanent data is a separate stable image layer before changing frontend assets');
  const ignore = readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8');
  assert.match(ignore, /^\.air-agents$/m);
  assert.match(ignore, /^assets\/world\/terrain\/global\/tiles-60s$/m);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts.prebuild, 'npm run prepare:terrain && npm run prepare:imagery && npm run prepare:imagery-detail', 'fresh ordinary builds must prepare ignored assets too');
  assert.equal(pkg.scripts['prepare:terrain'], 'node tools/prepare-etopo-release.mjs');
});

test('public verification checks exact manifest and eight source tiles over strict HTTPS',
  { skip: !present && 'Permanent60s assets absent' }, async () => {
    const requests = [];
    const fetch = async (url, options) => {
      requests.push(url.pathname);
      assert.equal(options.redirect, 'error'); assert.equal(options.cache, 'no-store');
      return new Response(readFileSync(new URL(url.pathname.split('/tiles-60s/')[1], root)));
    };
    const result = await verifyPublicEtopoRelease('https://stand.example/', { fetch });
    assert.equal(result.samples.length, 8); assert.equal(requests.length, 9);
    await assert.rejects(verifyPublicEtopoRelease('http://stand.example/', { fetch }), /HTTPS/);
    await assert.rejects(verifyPublicEtopoRelease('https://stand.example/', {
      fetch: async () => new Response(new Uint8Array(ETOPO60_PACK.manifestBytes)),
    }), /manifest SHA/);
  });
