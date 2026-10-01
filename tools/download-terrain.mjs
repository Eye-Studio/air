#!/usr/bin/env node
/**
 * Offline Terrarium elevation-tile cache downloader (no rendering).
 * Public source: https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png
 */
import { createHash } from 'node:crypto';
import { inflateSync, deflateSync } from 'node:zlib';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_BASE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
export const ATTRIBUTION_URL = 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md';
export const DEFAULT_OUT = 'assets/world/terrain';
export const DEFAULT_MAX_ZOOM = 6;
export const ABSOLUTE_MAX_ZOOM = 8;
export const DEFAULT_MAX_BYTES = 2 * 1024 ** 3; // 2 GiB
export const MAX_RESPONSE_BYTES = 1024 ** 2; // 1 MiB
export const MAX_CONCURRENCY = 4;
export const DEFAULT_CONCURRENCY = 4;
export const DEFAULT_TIMEOUT_MS = 30_000;
export const MAX_ATTEMPTS = 2;
export const TILE_SIZE = 256;
export const MERCATOR_MAX_LAT = 85.05112878;
export const MANIFEST_NAME = 'manifest.json';
export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Tiles at one zoom: (2^z)^2. */
export function tileCountForZoom(z) {
  if (!Number.isInteger(z) || z < 0 || z > ABSOLUTE_MAX_ZOOM) throw new Error(`invalid zoom ${z}`);
  return (2 ** z) ** 2;
}

/** Inclusive sum of tiles for zoom levels 0..maxZoom. */
export function totalTilesThroughZoom(maxZoom) {
  tileCountForZoom(maxZoom);
  let total = 0;
  for (let z = 0; z <= maxZoom; z++) total += tileCountForZoom(z);
  return total;
}

/** Global overview z0..z6 inclusive. */
export const GLOBAL_OVERVIEW_TILE_COUNT = totalTilesThroughZoom(6);

export function tileKey(z, x, y) {
  return `${z}/${x}/${y}.png`;
}

export function tileUrl(base, z, x, y) {
  const root = String(base).replace(/\/+$/, '');
  return `${root}/${z}/${x}/${y}.png`;
}

export function planTiles(maxZoom) {
  tileCountForZoom(maxZoom);
  const tiles = [];
  for (let z = 0; z <= maxZoom; z++) {
    const n = 2 ** z;
    for (let x = 0; x < n; x++) {
      for (let y = 0; y < n; y++) tiles.push({ z, x, y, key: tileKey(z, x, y) });
    }
  }
  return tiles;
}

export function equatorGroundSpacingMeters(zoom, tilePixels = TILE_SIZE) {
  const earthCircumference = 40_075_016.685_578_49;
  return earthCircumference / (tilePixels * 2 ** zoom);
}

/**
 * Validate RGB/RGBA8 PNG dimensions, chunk CRCs and bounded IDAT scanlines.
 */
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function validatePngTile(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length < 33) return { ok: false, reason: 'too-short' };
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return { ok: false, reason: 'bad-signature' };
  const length = buf.readUInt32BE(8);
  if (length !== 13) return { ok: false, reason: 'bad-ihdr-length' };
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return { ok: false, reason: 'missing-ihdr' };
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== TILE_SIZE || height !== TILE_SIZE) {
    return { ok: false, reason: `ihdr-${width}x${height}` };
  }
  const channels = buf[25] === 2 ? 3 : buf[25] === 6 ? 4 : 0;
  if (buf[24] !== 8 || !channels || buf[26] || buf[27] || buf[28]) {
    return { ok: false, reason: 'unsupported-png-encoding' };
  }
  const idat = [];
  let offset = 8;
  let ended = false;
  while (offset + 12 <= buf.length) {
    const size = buf.readUInt32BE(offset);
    const end = offset + 12 + size;
    if (end > buf.length) return { ok: false, reason: 'truncated-chunk' };
    const type = buf.toString('ascii', offset + 4, offset + 8);
    if (crc32(buf.subarray(offset + 4, end - 4)) !== buf.readUInt32BE(end - 4)) {
      return { ok: false, reason: 'bad-crc' };
    }
    if (type === 'IDAT') idat.push(buf.subarray(offset + 8, end - 4));
    offset = end;
    if (type === 'IEND') { ended = size === 0 && offset === buf.length; break; }
  }
  if (!ended || !idat.length) return { ok: false, reason: 'incomplete-png' };
  const stride = width * channels + 1;
  try {
    const raw = inflateSync(Buffer.concat(idat), { maxOutputLength: stride * height });
    if (raw.length !== stride * height) return { ok: false, reason: 'wrong-decoded-size' };
    for (let row = 0; row < height; row++) {
      if (raw[row * stride] > 4) return { ok: false, reason: 'bad-png-filter' };
    }
  } catch { return { ok: false, reason: 'invalid-idat' }; }
  return { ok: true, width, height };
}

/** Legacy fixture name; now returns a complete lossless RGB PNG. */
export function makeTerrariumPngHeader(width = TILE_SIZE, height = TILE_SIZE, pad = 0) {
  const buf = Buffer.alloc(33);
  PNG_SIGNATURE.copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12);
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  buf[26] = 0;
  buf[27] = 0;
  buf[28] = 0;
  buf.writeUInt32BE(crc32(buf.subarray(12, 29)), 29);
  const chunk = (type, data) => {
    const result = Buffer.alloc(data.length + 12);
    result.writeUInt32BE(data.length);
    result.write(type, 4);
    data.copy(result, 8);
    result.writeUInt32BE(crc32(result.subarray(4, result.length - 4)), result.length - 4);
    return result;
  };
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height, pad & 255);
  for (let row = 0; row < height; row++) raw[row * stride] = 0;
  return Buffer.concat([buf, chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function parseArgs(argv, defaults = {}) {
  const opts = {
    maxZoom: defaults.maxZoom ?? DEFAULT_MAX_ZOOM,
    maxBytes: defaults.maxBytes ?? DEFAULT_MAX_BYTES,
    out: defaults.out ?? DEFAULT_OUT,
    dryRun: false,
    concurrency: defaults.concurrency ?? DEFAULT_CONCURRENCY,
    timeoutMs: defaults.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    base: defaults.base ?? DEFAULT_BASE,
  };
  const args = [...argv];
  while (args.length) {
    const flag = args.shift();
    if (flag === '--dry-run') {
      opts.dryRun = true;
      continue;
    }
    const need = (name) => {
      if (!args.length) throw new Error(`${name} requires a value`);
      return args.shift();
    };
    if (flag === '--max-zoom') {
      const raw = need('--max-zoom');
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > ABSOLUTE_MAX_ZOOM) {
        throw new Error(`--max-zoom must be an integer 0..${ABSOLUTE_MAX_ZOOM}`);
      }
      opts.maxZoom = n;
      continue;
    }
    if (flag === '--max-bytes') {
      const raw = need('--max-bytes');
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n)) {
        throw new Error('--max-bytes must be a finite positive integer');
      }
      opts.maxBytes = n;
      continue;
    }
    if (flag === '--out') {
      opts.out = need('--out');
      continue;
    }
    if (flag === '--concurrency') {
      const n = Number(need('--concurrency'));
      if (!Number.isInteger(n) || n < 1 || n > MAX_CONCURRENCY) {
        throw new Error(`--concurrency must be an integer 1..${MAX_CONCURRENCY}`);
      }
      opts.concurrency = n;
      continue;
    }
    if (flag === '--timeout-ms') {
      const n = Number(need('--timeout-ms'));
      if (!Number.isFinite(n) || n <= 0) throw new Error('--timeout-ms must be a finite positive number');
      opts.timeoutMs = n;
      continue;
    }
    if (flag === '--base') {
      opts.base = need('--base');
      continue;
    }
    if (flag === '--help' || flag === '-h') {
      opts.help = true;
      continue;
    }
    throw new Error(`unknown argument: ${flag}`);
  }
  return opts;
}

export function createEmptyManifest({ maxZoom, out, base = DEFAULT_BASE } = {}) {
  return {
    version: 1,
    source: String(base).replace(/\/+$/, ''),
    attribution: ATTRIBUTION_URL,
    format: 'terrarium-png',
    tileSize: TILE_SIZE,
    coverage: {
      projection: 'web-mercator',
      minLat: -MERCATOR_MAX_LAT,
      maxLat: MERCATOR_MAX_LAT,
      note: 'Mercator poles excluded; no coverage beyond ±85.05112878°',
    },
    maxZoom,
    out,
    status: 'pending',
    planned: totalTilesThroughZoom(maxZoom),
    completed: 0,
    failed: 0,
    bytes: 0,
    failures: [],
    tiles: {},
  };
}

export function loadManifest(dir) {
  const path = join(dir, MANIFEST_NAME);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function saveManifest(dir, manifest) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, MANIFEST_NAME);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`);
  renameSync(tmp, path);
}

/**
 * Inspect a cached tile. Returns { ok, reason?, size?, sha256? }.
 * When expectedSha is provided, mismatch forces redownload.
 */
export function validateCachedTile(filePath, expectedSha = null) {
  if (!existsSync(filePath)) return { ok: false, reason: 'missing' };
  let bytes;
  try {
    if (statSync(filePath).size > MAX_RESPONSE_BYTES) return { ok: false, reason: 'oversized' };
    bytes = readFileSync(filePath);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  const png = validatePngTile(bytes);
  if (!png.ok) return { ok: false, reason: png.reason };
  const sha256 = sha256Hex(bytes);
  if (expectedSha && expectedSha !== sha256) {
    return { ok: false, reason: 'checksum-mismatch', sha256, size: bytes.length };
  }
  return { ok: true, sha256, size: bytes.length };
}

export function dryRunPlan(opts) {
  const tiles = planTiles(opts.maxZoom);
  return {
    dryRun: true,
    out: opts.out,
    maxZoom: opts.maxZoom,
    maxBytes: opts.maxBytes,
    tileCount: tiles.length,
    tiles: tiles.map((t) => t.key),
    equatorSpacingMetersZMax: equatorGroundSpacingMeters(opts.maxZoom),
  };
}

async function readResponseBounded(response, maxBytes, timeoutMs) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const ab = await response.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.length > maxBytes) {
      const err = new Error(`response exceeds ${maxBytes} bytes`);
      err.code = 'RESPONSE_TOO_LARGE';
      throw err;
    }
    return buf;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  const deadline = Date.now() + timeoutMs;
  while (true) {
    if (Date.now() > deadline) {
      try { await reader.cancel(); } catch { /* ignore */ }
      const err = new Error('response read timeout');
      err.code = 'TIMEOUT';
      throw err;
    }
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* ignore */ }
      const err = new Error(`response exceeds ${maxBytes} bytes`);
      err.code = 'RESPONSE_TOO_LARGE';
      throw err;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

export async function fetchTileBytes(url, {
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = MAX_RESPONSE_BYTES,
  attempts = MAX_ATTEMPTS,
} = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetchImpl(url, controller ? { signal: controller.signal } : {});
      if (response.status === 404) {
        const err = new Error(`HTTP 404 for ${url}`);
        err.code = 'HTTP_404';
        err.status = 404;
        throw err;
      }
      if (!response.ok) {
        const err = new Error(`HTTP ${response.status} for ${url}`);
        err.code = 'HTTP_ERROR';
        err.status = response.status;
        throw err;
      }
      const cl = response.headers?.get?.('content-length');
      if (cl != null && Number(cl) > maxBytes) {
        const err = new Error(`content-length ${cl} exceeds ${maxBytes}`);
        err.code = 'RESPONSE_TOO_LARGE';
        throw err;
      }
      const bytes = await readResponseBounded(response, maxBytes, timeoutMs);
      const png = validatePngTile(bytes);
      if (!png.ok) {
        const err = new Error(`invalid terrarium png (${png.reason})`);
        err.code = 'INVALID_PNG';
        throw err;
      }
      return bytes;
    } catch (err) {
      lastError = err;
      if (err?.code === 'HTTP_404' || err?.code === 'RESPONSE_TOO_LARGE' || err?.code === 'INVALID_PNG') {
        throw err;
      }
      if (attempt >= attempts) throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastError ?? new Error('fetch failed');
}

function atomicWriteFile(filePath, bytes) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, filePath);
}

async function mapPool(items, concurrency, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, Math.max(items.length, 0)) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}

/**
 * Download or resume a terrain tile cache.
 * Injectable `fetchImpl` for tests. Never marks HTTP errors as success.
 */
export async function downloadTerrain(options = {}) {
  const opts = {
    maxZoom: DEFAULT_MAX_ZOOM,
    maxBytes: DEFAULT_MAX_BYTES,
    out: DEFAULT_OUT,
    dryRun: false,
    concurrency: DEFAULT_CONCURRENCY,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    base: DEFAULT_BASE,
    fetchImpl: globalThis.fetch,
    ...options,
  };
  tileCountForZoom(opts.maxZoom);
  if (!Number.isSafeInteger(opts.maxBytes) || opts.maxBytes <= 0) throw new Error('invalid byte budget');
  if (!Number.isInteger(opts.concurrency) || opts.concurrency < 1 || opts.concurrency > MAX_CONCURRENCY) throw new Error('invalid concurrency');
  if (opts.dryRun) return { ok: true, exitCode: 0, plan: dryRunPlan(opts) };

  const outDir = resolve(opts.out);
  mkdirSync(outDir, { recursive: true });

  const base = String(opts.base).replace(/\/+$/, '');
  let manifest = loadManifest(outDir);
  if (manifest && manifest.source !== base) throw new Error('asset directory belongs to a different source; choose --out');
  if (manifest && (!manifest.tiles || typeof manifest.tiles !== 'object')) throw new Error('invalid asset manifest');
  if (!manifest) {
    manifest = createEmptyManifest({ maxZoom: opts.maxZoom, out: outDir, base });
  }
  manifest.maxZoom = Math.max(manifest.maxZoom, opts.maxZoom);

  // A smaller resume request must not certify unchecked higher-level assets.
  const planned = planTiles(manifest.maxZoom);
  const toFetch = [];
  let bytesUsed = 0;

  for (const tile of planned) {
    const filePath = join(outDir, tile.key);
    const entry = manifest.tiles[tile.key];
    const expectedSha = entry?.status === 'ok' ? entry.sha256 : null;
    const cached = validateCachedTile(filePath, expectedSha);
    if (cached.ok) {
      manifest.tiles[tile.key] = {
        z: tile.z, x: tile.x, y: tile.y,
        sha256: cached.sha256,
        size: cached.size,
        status: 'ok',
      };
      bytesUsed += cached.size;
    } else {
      if (existsSync(filePath)) {
        try { rmSync(filePath); } catch { /* ignore */ }
      }
      toFetch.push(tile);
    }
  }

  const recount = () => {
    const entries = Object.entries(manifest.tiles);
    manifest.completed = entries.filter(([, t]) => t.status === 'ok').length;
    manifest.failed = entries.filter(([, t]) => t.status && t.status !== 'ok').length;
    manifest.bytes = bytesUsed;
    manifest.failures = entries
      .filter(([, t]) => t.status && t.status !== 'ok')
      .map(([key, t]) => ({ key, reason: t.reason || t.status }));
  };

  if (bytesUsed > opts.maxBytes) {
    recount();
    manifest.status = 'budget-exceeded';
    saveManifest(outDir, manifest);
    return {
      ok: false,
      exitCode: 2,
      reason: 'budget-exceeded',
      manifest,
      message: `existing cache ${bytesUsed} bytes exceeds --max-bytes ${opts.maxBytes}`,
    };
  }

  manifest.status = 'in-progress';
  manifest.planned = planned.length;
  recount();
  saveManifest(outDir, manifest);

  let budgetStop = false;
  let processed = 0;
  // Serialize budget reservation across concurrent workers.
  let budgetChain = Promise.resolve();
  const reserveBytes = (n) => {
    const run = budgetChain.then(() => {
      if (budgetStop) return false;
      if (bytesUsed + n > opts.maxBytes) {
        budgetStop = true;
        return false;
      }
      bytesUsed += n;
      return true;
    });
    budgetChain = run.then(() => {}, () => {});
    return run;
  };

  const concurrency = Math.min(MAX_CONCURRENCY, Math.max(1, opts.concurrency | 0));

  await mapPool(toFetch, concurrency, async (tile) => {
    if (budgetStop) {
      manifest.tiles[tile.key] = { z: tile.z, x: tile.x, y: tile.y, status: 'budget-exceeded', reason: 'budget-exceeded' };
      return;
    }
    const url = tileUrl(base, tile.z, tile.x, tile.y);
    try {
      const bytes = await fetchTileBytes(url, {
        fetchImpl: opts.fetchImpl,
        timeoutMs: opts.timeoutMs,
        maxBytes: MAX_RESPONSE_BYTES,
        attempts: MAX_ATTEMPTS,
      });
      const reserved = await reserveBytes(bytes.length);
      if (!reserved) {
        manifest.tiles[tile.key] = {
          z: tile.z, x: tile.x, y: tile.y,
          status: 'budget-exceeded',
          reason: 'budget-exceeded',
        };
        return;
      }
      try { atomicWriteFile(join(outDir, tile.key), bytes); }
      catch (err) { bytesUsed -= bytes.length; throw err; }
      manifest.tiles[tile.key] = {
        z: tile.z, x: tile.x, y: tile.y,
        sha256: sha256Hex(bytes),
        size: bytes.length,
        status: 'ok',
      };
    } catch (err) {
      const reason = err?.code || err?.message || 'download-failed';
      manifest.tiles[tile.key] = {
        z: tile.z, x: tile.x, y: tile.y,
        status: 'failed',
        reason: String(reason),
      };
    } finally {
      processed++;
      if (processed % 32 === 0) {
        recount();
        saveManifest(outDir, manifest);
        opts.onProgress?.({ completed: manifest.completed, planned: manifest.planned, bytes: manifest.bytes });
      }
    }
  });

  recount();
  const allOk = planned.every((t) => manifest.tiles[t.key]?.status === 'ok');
  if (budgetStop) {
    manifest.status = 'budget-exceeded';
    saveManifest(outDir, manifest);
    return { ok: false, exitCode: 2, reason: 'budget-exceeded', manifest };
  }
  if (!allOk) {
    manifest.status = 'incomplete';
    saveManifest(outDir, manifest);
    return { ok: false, exitCode: 1, reason: 'incomplete', manifest, failures: manifest.failures };
  }
  manifest.status = 'complete';
  saveManifest(outDir, manifest);
  return { ok: true, exitCode: 0, manifest };
}

export function usage() {
  return `Usage: node tools/download-terrain.mjs [options]

Offline Terrarium DEM tile cache (PNG elevation tiles). No API keys.

Options:
  --max-zoom <0..${ABSOLUTE_MAX_ZOOM}>   Inclusive max zoom (default ${DEFAULT_MAX_ZOOM}; global overview z0..6 = ${GLOBAL_OVERVIEW_TILE_COUNT} tiles)
  --max-bytes <n>       Total cache budget in bytes (default ${DEFAULT_MAX_BYTES} = 2 GiB)
  --out <dir>           Cache directory (default ${DEFAULT_OUT})
  --concurrency <1..${MAX_CONCURRENCY}> Parallel requests (default ${DEFAULT_CONCURRENCY})
  --timeout-ms <n>      Per-request timeout (default ${DEFAULT_TIMEOUT_MS})
  --dry-run             Plan/count only; no network
  --base <url>          Tile base URL (default public Terrarium S3)
  -h, --help            Show help

Attribution: ${ATTRIBUTION_URL}
Coverage: Web Mercator, poles excluded beyond ±${MERCATOR_MAX_LAT}°.
`;
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    console.error(String(err.message || err));
    console.error(usage());
    return 2;
  }
  if (opts.help) {
    console.log(usage());
    return 0;
  }
  if (opts.dryRun) {
    const plan = dryRunPlan(opts);
    const preview = plan.tiles.length <= 32
      ? plan.tiles
      : [...plan.tiles.slice(0, 16), `...(${plan.tileCount - 32} more)...`, ...plan.tiles.slice(-16)];
    console.log(JSON.stringify({
      dryRun: true,
      out: plan.out,
      maxZoom: plan.maxZoom,
      maxBytes: plan.maxBytes,
      tileCount: plan.tileCount,
      equatorSpacingMetersZMax: plan.equatorSpacingMetersZMax,
      tilesPreview: preview,
    }, null, 2));
    console.log(`dry-run: ${plan.tileCount} tiles, max-zoom=${plan.maxZoom}, out=${plan.out}`);
    return 0;
  }
  const result = await downloadTerrain({ ...opts, fetchImpl: deps.fetchImpl ?? globalThis.fetch,
    onProgress: p => { if (p.completed % 128 === 0) console.log(`terrain: ${p.completed}/${p.planned}, ${p.bytes} bytes`); } });
  if (result.ok) {
    console.log(`complete: ${result.manifest.completed}/${result.manifest.planned} tiles, ${result.manifest.bytes} bytes -> ${resolve(opts.out)}`);
  } else {
    console.error(`${result.reason}: completed=${result.manifest?.completed ?? 0} failed=${result.manifest?.failed ?? 0} bytes=${result.manifest?.bytes ?? 0}`);
  }
  return result.exitCode;
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().then((code) => {
    process.exitCode = code;
  }).catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
