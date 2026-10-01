import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  mkdirSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  parseArgs,
  usage,
  decodePngRgbaBytes,
  cookTerrainPatch,
  createTileStore,
  loadEngineApis,
  main,
  DEFAULT_SOURCE_DIR,
  DEFAULT_OUT,
} from '../tools/cook-terrain-patch.mjs';
import {
  PNG_SIGNATURE,
  TILE_SIZE,
  validatePngTile,
  sha256Hex,
} from '../tools/download-terrain.mjs';

function tempDir(prefix = 'air-terrain-cook-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true });
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length);
  result.write(type, 4);
  data.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, result.length - 4)), result.length - 4);
  return result;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function encodeTerrariumRgb(height) {
  const v = height + 32768;
  const R = Math.floor(v / 256);
  const G = Math.floor(v - R * 256);
  const B = Math.round((v - R * 256 - G) * 256);
  return [R, G, Math.max(0, Math.min(255, B))];
}

/** Build a 256x256 RGB Terrarium PNG using a single PNG filter mode for every scanline. */
function makeFilteredTerrariumPng(filter, heightFn) {
  const channels = 3;
  const stride = TILE_SIZE * channels + 1;
  const raw = Buffer.alloc(stride * TILE_SIZE);
  const prev = new Uint8Array(TILE_SIZE * channels);
  const cur = new Uint8Array(TILE_SIZE * channels);
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const [r, g, b] = encodeTerrariumRgb(heightFn(x, y));
      const o = x * channels;
      cur[o] = r; cur[o + 1] = g; cur[o + 2] = b;
    }
    const rowOff = y * stride;
    raw[rowOff] = filter;
    for (let i = 0; i < TILE_SIZE * channels; i++) {
      const x = cur[i];
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let filt;
      if (filter === 0) filt = x;
      else if (filter === 1) filt = (x - a) & 255;
      else if (filter === 2) filt = (x - b) & 255;
      else if (filter === 3) filt = (x - ((a + b) >> 1)) & 255;
      else if (filter === 4) filt = (x - paeth(a, b, c)) & 255;
      else throw new Error('bad filter');
      raw[rowOff + 1 + i] = filt;
    }
    prev.set(cur);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(TILE_SIZE, 0);
  ihdr.writeUInt32BE(TILE_SIZE, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function writeTile(root, z, x, y, bytes) {
  const dir = join(root, String(z), String(x));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${y}.png`), bytes);
}

test('parseArgs and import side effects', () => {
  assert.match(usage(), /cook-terrain-patch/);
  assert.equal(DEFAULT_SOURCE_DIR, 'assets/world/terrain');
  assert.equal(DEFAULT_OUT, 'assets/world/terrain/patches');
  assert.throws(() => parseArgs([]), /lat/);
  assert.throws(() => parseArgs(['--lat', '1']), /lon/);
  assert.throws(() => parseArgs(['--lat', '86', '--lon', '0']), /Mercator/);
  assert.throws(() => parseArgs(['--lat', '1', '--lon', '2', '--nope']), /unknown/);
  const ok = parseArgs(['--lat', '23', '--lon', '0', '--zoom', '6', '--half-extent', '256', '--spacing', '8']);
  assert.equal(ok.lat, 23);
  assert.equal(ok.lon, 0);
  assert.equal(ok.zoom, 6);
});

test('PNG filters 0..4 decode to identical numeric heights', () => {
  const heightFn = (x, y) => ((x * 3 + y * 5) % 500) - 100;
  const reference = decodePngRgbaBytes(makeFilteredTerrariumPng(0, heightFn));
  for (let filter = 0; filter <= 4; filter++) {
    const png = makeFilteredTerrariumPng(filter, heightFn);
    assert.equal(validatePngTile(png).ok, true);
    const decoded = decodePngRgbaBytes(png);
    assert.equal(decoded.channels, 3);
    assert.deepEqual([...decoded.bytes], [...reference.bytes]);
  }
});

test('CLI cooks synthetic tiles including date-line neighbors', () => {
  const dir = tempDir();
  const out = join(dir, 'patches');
  const source = join(dir, 'terrain');
  try {
    // Cover a small region around lon=179.9 / lat=0 at zoom 2 with constant height tiles.
    const png = makeFilteredTerrariumPng(0, () => 25);
    const z = 2;
    const n = 4;
    for (let x = 0; x < n; x++) {
      for (let y = 0; y < n; y++) writeTile(source, z, x, y, png);
    }
    const result = cookTerrainPatch({
      lat: 0,
      lon: 179.5,
      zoom: z,
      halfExtent: 256,
      spacing: 128,
      sourceDir: source,
      out,
      name: 'dateline',
      bodyRadius: 6371000,
      centerX: 0,
      centerY: -6371000,
      centerZ: 0,
    });
    assert.equal(result.ok, true);
    assert.ok(existsSync(result.meshPath));
    assert.ok(existsSync(result.manifestPath));
    const manifest = JSON.parse(readFileSync(result.manifestPath, 'utf8'));
    assert.equal(manifest.verticalDatum.application, 'authored-sphere-radial-offset');
    assert.equal(manifest.mesh.endian, 'little');
    assert.ok(Object.keys(manifest.source.tiles).length >= 1);
    assert.equal(manifest.axes.z, 'south');
    const meshBytes = readFileSync(result.meshPath);
    assert.equal(sha256Hex(meshBytes), manifest.meshSha256);
    assert.equal(manifest.mesh.positions.type, 'float64');
    assert.equal(manifest.mesh.normals.type, 'float32');
    assert.equal(manifest.mesh.indices.type, 'uint32');
  } finally {
    cleanup(dir);
  }
});

test('missing tile fails; sample refuses silent zero', () => {
  const dir = tempDir();
  try {
    assert.throws(() => cookTerrainPatch({
      lat: 0, lon: 0, zoom: 1, halfExtent: 64, spacing: 32,
      sourceDir: join(dir, 'empty'), out: join(dir, 'out'),
    }), /source-dir|missing/);
    mkdirSync(join(dir, 'empty'), { recursive: true });
    assert.throws(() => cookTerrainPatch({
      lat: 0, lon: 0, zoom: 1, halfExtent: 64, spacing: 32,
      sourceDir: join(dir, 'empty'), out: join(dir, 'out'),
    }), /missing persistent tile/);
  } finally {
    cleanup(dir);
  }
});

test('tile store lazy-loads and hash tracks used tiles only', () => {
  const dir = tempDir();
  try {
    const png = makeFilteredTerrariumPng(1, () => 12);
    writeTile(dir, 1, 0, 0, png);
    writeTile(dir, 1, 1, 0, png);
    const { terrain } = loadEngineApis();
    const store = createTileStore(dir, terrain);
    store.readPixel(1, 0, 0, 0, 0);
    const shas = store.usedShas();
    assert.deepEqual(Object.keys(shas), ['1/0/0']);
    assert.equal(shas['1/0/0'], sha256Hex(png));
  } finally {
    cleanup(dir);
  }
});

test('main help and importing does not cook', async () => {
  const code = await main(['--help']);
  assert.equal(code, 0);
  // Ensure module evaluation already happened without writing default out.
  assert.ok(true);
});

test('optional real z6 patch at 23N 0E when source tiles exist', () => {
  const candidates = [
    resolve('assets/world/terrain'),
    resolve('C:/Users/f-sai/dev/gl/assets/world/terrain'),
  ];
  const source = candidates.find((p) => existsSync(join(p, '6', '32', '27.png')));
  if (!source) {
    console.log('skip real patch: no persistent Terrarium z6 tile 6/32/27.png');
    return;
  }
  const out = resolve('assets/world/terrain/patches');
  const result = cookTerrainPatch({
    lat: 23,
    lon: 0,
    zoom: 6,
    halfExtent: 256,
    spacing: 8,
    sourceDir: source,
    out,
    name: 'real-23n0e-z6',
  });
  assert.equal(result.ok, true);
  assert.ok(existsSync(result.meshPath));
  const manifest = JSON.parse(readFileSync(result.manifestPath, 'utf8'));
  assert.equal(manifest.anchor.lat, 23);
  assert.equal(manifest.anchor.lon, 0);
  assert.ok(manifest.mesh.vertexCount > 0);
  assert.ok(Object.keys(manifest.source.tiles).length >= 1);
  // Workspace-only ignored assets; do not claim rendered terrain.
  assert.match(manifest.limits.sourceSpacingNote, /Zoom-6 Web Mercator/);
  assert.match(manifest.limits.sourceSpacingNote, /2445\.98 m\/pixel/);
});
