import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  GLOBAL_OVERVIEW_TILE_COUNT,
  ABSOLUTE_MAX_ZOOM,
  ATTRIBUTION_URL,
  DEFAULT_BASE,
  DEFAULT_MAX_BYTES,
  MERCATOR_MAX_LAT,
  tileCountForZoom,
  totalTilesThroughZoom,
  planTiles,
  parseArgs,
  validatePngTile,
  validateCachedTile,
  makeTerrariumPngHeader,
  sha256Hex,
  dryRunPlan,
  downloadTerrain,
  loadManifest,
  equatorGroundSpacingMeters,
  tileKey,
} from '../tools/download-terrain.mjs';

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'air-terrain-'));
}

function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true });
}

test('global overview tile counts are exact', () => {
  assert.equal(tileCountForZoom(0), 1);
  assert.equal(tileCountForZoom(1), 4);
  assert.equal(tileCountForZoom(6), 4096);
  assert.equal(totalTilesThroughZoom(6), 5461);
  assert.equal(GLOBAL_OVERVIEW_TILE_COUNT, 5461);
  assert.equal(planTiles(2).length, 1 + 4 + 16);
  assert.equal(planTiles(0)[0].key, '0/0/0.png');
});

test('equator z6 ground spacing is about 2446 m', () => {
  const m = equatorGroundSpacingMeters(6);
  assert.ok(m > 2440 && m < 2455, `got ${m}`);
});

test('parseArgs rejects invalid CLI values', () => {
  assert.throws(() => parseArgs(['--max-zoom', '9']), /max-zoom/);
  assert.throws(() => parseArgs(['--max-zoom', '-1']), /max-zoom/);
  assert.throws(() => parseArgs(['--max-zoom', '1.5']), /max-zoom/);
  assert.throws(() => parseArgs(['--max-bytes', '0']), /max-bytes/);
  assert.throws(() => parseArgs(['--max-bytes', '-10']), /max-bytes/);
  assert.throws(() => parseArgs(['--max-bytes', 'NaN']), /max-bytes/);
  assert.throws(() => parseArgs(['--concurrency', '5']), /concurrency/);
  assert.throws(() => parseArgs(['--concurrency', '0']), /concurrency/);
  assert.throws(() => parseArgs(['--nope']), /unknown/);
  const ok = parseArgs(['--max-zoom', String(ABSOLUTE_MAX_ZOOM), '--dry-run', '--out', 'tmp/t']);
  assert.equal(ok.maxZoom, ABSOLUTE_MAX_ZOOM);
  assert.equal(ok.dryRun, true);
  assert.equal(ok.maxBytes, DEFAULT_MAX_BYTES);
  assert.equal(ok.out, 'tmp/t');
});

test('dry-run plans without network and importing does not download', () => {
  const plan = dryRunPlan({ maxZoom: 1, maxBytes: DEFAULT_MAX_BYTES, out: 'data/terrain' });
  assert.equal(plan.dryRun, true);
  assert.equal(plan.tileCount, 5);
  assert.deepEqual(plan.tiles.slice(0, 2), ['0/0/0.png', '1/0/0.png']);
});

test('PNG signature and IHDR 256 validation', () => {
  const good = makeTerrariumPngHeader();
  assert.equal(validatePngTile(good).ok, true);
  assert.equal(validatePngTile(Buffer.from('not-a-png')).ok, false);
  assert.equal(validatePngTile(makeTerrariumPngHeader(128, 128)).ok, false);
  assert.equal(validatePngTile(good.subarray(0, 20)).ok, false);
  assert.equal(validatePngTile(good.subarray(0, 33)).ok, false);
  const damaged = Buffer.from(good);
  damaged[damaged.length - 5] ^= 1;
  assert.equal(validatePngTile(damaged).ok, false);
});

test('corrupt cache fails validation and triggers redownload', async () => {
  const dir = tempDir();
  try {
    const key = tileKey(0, 0, 0);
    mkdirSync(join(dir, '0', '0'), { recursive: true });
    writeFileSync(join(dir, key), Buffer.from('corrupt'));
    const bad = validateCachedTile(join(dir, key));
    assert.equal(bad.ok, false);

    const goodBytes = makeTerrariumPngHeader(256, 256, 8);
    let fetches = 0;
    const fetchImpl = async () => {
      fetches += 1;
      return {
        ok: true,
        status: 200,
        headers: { get: () => String(goodBytes.length) },
        arrayBuffer: async () => goodBytes.buffer.slice(goodBytes.byteOffset, goodBytes.byteOffset + goodBytes.byteLength),
      };
    };
    const result = await downloadTerrain({
      out: dir,
      maxZoom: 0,
      maxBytes: 10_000,
      concurrency: 1,
      fetchImpl,
    });
    assert.equal(result.ok, true);
    assert.equal(fetches, 1);
    assert.equal(result.manifest.tiles[key].status, 'ok');
    assert.equal(result.manifest.tiles[key].sha256, sha256Hex(goodBytes));
    assert.equal(validateCachedTile(join(dir, key), result.manifest.tiles[key].sha256).ok, true);
  } finally {
    cleanup(dir);
  }
});

test('checksum mismatch forces revalidation redownload', async () => {
  const dir = tempDir();
  try {
    const key = tileKey(0, 0, 0);
    const bytes = makeTerrariumPngHeader(256, 256, 4);
    mkdirSync(join(dir, '0', '0'), { recursive: true });
    writeFileSync(join(dir, key), bytes);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
      version: 1,
      source: DEFAULT_BASE,
      attribution: ATTRIBUTION_URL,
      format: 'terrarium-png',
      maxZoom: 0,
      status: 'complete',
      tiles: { [key]: { z: 0, x: 0, y: 0, sha256: 'deadbeef', size: bytes.length, status: 'ok' } },
    }));
    assert.equal(validateCachedTile(join(dir, key), 'deadbeef').ok, false);

    let fetches = 0;
    const fresh = makeTerrariumPngHeader(256, 256, 12);
    const result = await downloadTerrain({
      out: dir,
      maxZoom: 0,
      maxBytes: 10_000,
      concurrency: 1,
      fetchImpl: async () => {
        fetches += 1;
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          arrayBuffer: async () => fresh,
        };
      },
    });
    assert.equal(result.ok, true);
    assert.equal(fetches, 1);
    assert.equal(result.manifest.tiles[key].sha256, sha256Hex(fresh));
  } finally {
    cleanup(dir);
  }
});

test('HTTP 404 is not marked successful', async () => {
  const dir = tempDir();
  try {
    const result = await downloadTerrain({
      out: dir,
      maxZoom: 0,
      maxBytes: 10_000,
      concurrency: 1,
      fetchImpl: async () => ({ ok: false, status: 404, headers: { get: () => null } }),
    });
    assert.equal(result.ok, false);
    assert.equal(result.exitCode, 1);
    assert.equal(result.manifest.tiles['0/0/0.png'].status, 'failed');
    assert.match(result.manifest.tiles['0/0/0.png'].reason, /HTTP_404|404/);
    assert.equal(result.manifest.status, 'incomplete');
    assert.ok(!existsSync(join(dir, '0/0/0.png')));
  } finally {
    cleanup(dir);
  }
});

test('budget overflow stops with nonzero exit and resumable manifest', async () => {
  const dir = tempDir();
  try {
    const tileA = makeTerrariumPngHeader(256, 256, 100);
    const tileB = makeTerrariumPngHeader(256, 256, 100);
    const result = await downloadTerrain({
      out: dir,
      maxZoom: 1,
      maxBytes: tileA.length + 10,
      concurrency: 1,
      fetchImpl: async (url) => {
        const bytes = url.includes('/1/') ? tileB : tileA;
        return {
          ok: true,
          status: 200,
          headers: { get: () => String(bytes.length) },
          arrayBuffer: async () => bytes,
        };
      },
    });
    assert.equal(result.ok, false);
    assert.equal(result.exitCode, 2);
    assert.equal(result.reason, 'budget-exceeded');
    assert.equal(result.manifest.status, 'budget-exceeded');
    assert.ok(result.manifest.completed >= 1);
    assert.ok(result.manifest.completed < 5);
    const saved = loadManifest(dir);
    assert.equal(saved.status, 'budget-exceeded');
    assert.equal(saved.attribution, ATTRIBUTION_URL);
    assert.equal(saved.coverage.maxLat, MERCATOR_MAX_LAT);
  } finally {
    cleanup(dir);
  }
});

test('resume skips valid cached tiles and completes remaining', async () => {
  const dir = tempDir();
  try {
    const z0 = makeTerrariumPngHeader(256, 256, 2);
    mkdirSync(join(dir, '0', '0'), { recursive: true });
    writeFileSync(join(dir, '0/0/0.png'), z0);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
      version: 1,
      source: DEFAULT_BASE,
      attribution: ATTRIBUTION_URL,
      format: 'terrarium-png',
      maxZoom: 1,
      status: 'incomplete',
      tiles: {
        '0/0/0.png': { z: 0, x: 0, y: 0, sha256: sha256Hex(z0), size: z0.length, status: 'ok' },
      },
    }));

    const seen = [];
    const z1 = makeTerrariumPngHeader(256, 256, 6);
    const result = await downloadTerrain({
      out: dir,
      maxZoom: 1,
      maxBytes: 1_000_000,
      concurrency: 2,
      fetchImpl: async (url) => {
        seen.push(url);
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          arrayBuffer: async () => z1,
        };
      },
    });
    assert.equal(result.ok, true);
    assert.equal(result.manifest.completed, 5);
    assert.equal(result.manifest.status, 'complete');
    assert.ok(seen.every((u) => u.includes('/1/')));
    assert.equal(seen.length, 4);
    assert.equal(readFileSync(join(dir, '0/0/0.png')).equals(z0), true);
  } finally {
    cleanup(dir);
  }
});

test('mock local HTTP server serves tiles within response bound', async () => {
  const payload = makeTerrariumPngHeader(256, 256, 16);
  const server = createServer((req, res) => {
    if (!req.url.endsWith('.png')) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': payload.length });
    res.end(payload);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/terrarium`;
  const dir = tempDir();
  try {
    const result = await downloadTerrain({
      out: dir,
      maxZoom: 0,
      maxBytes: 10_000,
      concurrency: 1,
      base,
      fetchImpl: globalThis.fetch,
    });
    assert.equal(result.ok, true);
    assert.equal(result.manifest.source, base);
    assert.ok(existsSync(join(dir, '0/0/0.png')));
  } finally {
    cleanup(dir);
    await new Promise((resolve) => server.close(resolve));
  }
});

test('smaller resume request cannot falsely complete a higher-level asset pack', async () => {
  const dir = tempDir();
  try {
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
      version: 1, source: DEFAULT_BASE, maxZoom: 2, tiles: {}, status: 'incomplete',
    }));
    const bytes = makeTerrariumPngHeader();
    const result = await downloadTerrain({ out: dir, maxZoom: 1, maxBytes: 1_000_000,
      fetchImpl: async url => url.includes('/2/')
        ? { ok: false, status: 404 }
        : { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => bytes },
    });
    assert.equal(result.ok, false);
    assert.equal(result.manifest.status, 'incomplete');
    assert.equal(result.manifest.maxZoom, 2);
    assert.equal(result.manifest.planned, 21);
    assert.equal(result.manifest.completed, 5);
    assert.equal(result.manifest.failed, 16);
  } finally { cleanup(dir); }
});
