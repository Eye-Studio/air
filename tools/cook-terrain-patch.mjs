#!/usr/bin/env node
/**
 * Cook a local geographic terrain patch from persistent Terrarium PNG tiles.
 * No remote fetch. Importing this module does not execute a cook.
 */
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  TILE_SIZE,
  MERCATOR_MAX_LAT,
  validatePngTile,
  sha256Hex,
  PNG_SIGNATURE,
} from './download-terrain.mjs';

export const DEFAULT_SOURCE_DIR = 'assets/world/terrain';
export const DEFAULT_OUT = 'assets/world/terrain/patches';
export const DEFAULT_ZOOM = 6;
export const DEFAULT_HALF_EXTENT = 256;
export const DEFAULT_SPACING = 8;
export const DEFAULT_BODY_RADIUS = 6371000;

function repoRoot() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..');
}

export function loadEngineApis(root = repoRoot()) {
  const context = vm.createContext({ window: {}, console, Math, setTimeout });
  for (const rel of ['engine/world.js', 'engine/terrain/height-grid.js']) {
    vm.runInContext(readFileSync(join(root, rel), 'utf8'), context);
  }
  return {
    world: context.window.EngineWorld,
    terrain: context.window.EngineTerrainHeightGrid,
  };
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

/**
 * Decode validated RGB/RGBA8 PNG (filters 0..4) to numeric channel bytes.
 * No colour-space transforms / gamma.
 */
export function decodePngRgbaBytes(bytes) {
  const validation = validatePngTile(bytes);
  if (!validation.ok) {
    throw new Error(`invalid terrarium png (${validation.reason})`);
  }
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('invalid terrarium png (bad-signature)');
  }
  const channels = buf[25] === 2 ? 3 : 4;
  const width = TILE_SIZE;
  const height = TILE_SIZE;
  const idat = [];
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const size = buf.readUInt32BE(offset);
    const end = offset + 12 + size;
    const type = buf.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') idat.push(buf.subarray(offset + 8, end - 4));
    offset = end;
    if (type === 'IEND') break;
  }
  const stride = width * channels + 1;
  const raw = inflateSync(Buffer.concat(idat), { maxOutputLength: stride * height });
  if (raw.length !== stride * height) throw new Error('invalid terrarium png (wrong-decoded-size)');

  const out = new Uint8Array(width * height * channels);
  const prev = new Uint8Array(width * channels);
  const cur = new Uint8Array(width * channels);
  for (let row = 0; row < height; row++) {
    const rowOff = row * stride;
    const filter = raw[rowOff];
    if (filter > 4) throw new Error(`invalid terrarium png (bad-png-filter ${filter})`);
    for (let i = 0; i < width * channels; i++) {
      const x = raw[rowOff + 1 + i];
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let val;
      if (filter === 0) val = x;
      else if (filter === 1) val = (x + a) & 255;
      else if (filter === 2) val = (x + b) & 255;
      else if (filter === 3) val = (x + ((a + b) >> 1)) & 255;
      else val = (x + paeth(a, b, c)) & 255;
      cur[i] = val;
    }
    out.set(cur, row * width * channels);
    prev.set(cur);
  }
  return { bytes: out, width, height, channels };
}

export function parseArgs(argv, defaults = {}) {
  const opts = {
    lat: defaults.lat,
    lon: defaults.lon,
    zoom: defaults.zoom ?? DEFAULT_ZOOM,
    halfExtent: defaults.halfExtent ?? DEFAULT_HALF_EXTENT,
    spacing: defaults.spacing ?? DEFAULT_SPACING,
    out: defaults.out ?? DEFAULT_OUT,
    sourceDir: defaults.sourceDir ?? DEFAULT_SOURCE_DIR,
    bodyRadius: defaults.bodyRadius ?? DEFAULT_BODY_RADIUS,
    centerX: defaults.centerX ?? 0,
    centerY: defaults.centerY ?? -DEFAULT_BODY_RADIUS,
    centerZ: defaults.centerZ ?? 0,
    name: defaults.name ?? null,
    help: false,
  };
  const args = [...argv];
  const need = (flag) => {
    if (!args.length) throw new Error(`${flag} requires a value`);
    return args.shift();
  };
  const needNum = (flag) => {
    const raw = need(flag);
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new Error(`${flag} must be finite`);
    return n;
  };
  while (args.length) {
    const flag = args.shift();
    if (flag === '-h' || flag === '--help') {
      opts.help = true;
      continue;
    }
    if (flag === '--lat') { opts.lat = needNum('--lat'); continue; }
    if (flag === '--lon') { opts.lon = needNum('--lon'); continue; }
    if (flag === '--zoom') {
      const n = needNum('--zoom');
      if (!Number.isInteger(n) || n < 0 || n > 30) throw new Error('--zoom must be integer 0..30');
      opts.zoom = n;
      continue;
    }
    if (flag === '--half-extent') { opts.halfExtent = needNum('--half-extent'); continue; }
    if (flag === '--spacing') { opts.spacing = needNum('--spacing'); continue; }
    if (flag === '--out') { opts.out = need('--out'); continue; }
    if (flag === '--source-dir') { opts.sourceDir = need('--source-dir'); continue; }
    if (flag === '--name') { opts.name = need('--name'); continue; }
    if (flag === '--body-radius') { opts.bodyRadius = needNum('--body-radius'); continue; }
    if (flag === '--center-x') { opts.centerX = needNum('--center-x'); continue; }
    if (flag === '--center-y') { opts.centerY = needNum('--center-y'); continue; }
    if (flag === '--center-z') { opts.centerZ = needNum('--center-z'); continue; }
    throw new Error(`unknown argument ${flag}`);
  }
  if (!opts.help) {
    if (opts.lat == null || opts.lon == null) throw new Error('--lat and --lon are required');
    if (Math.abs(opts.lat) > MERCATOR_MAX_LAT) {
      throw new Error(`latitude exceeds Web Mercator ±${MERCATOR_MAX_LAT}`);
    }
  }
  return opts;
}

export function usage() {
  return `Usage: node tools/cook-terrain-patch.mjs --lat <deg> --lon <deg> [options]

Cook a local f64 terrain mesh from persistent Terrarium tiles (no network).

Options:
  --lat <deg>           Anchor latitude (required)
  --lon <deg>           Anchor longitude (required)
  --zoom <0..30>        Source tile zoom (default ${DEFAULT_ZOOM})
  --half-extent <m>     Local patch half-extent (default ${DEFAULT_HALF_EXTENT})
  --spacing <m>         Grid spacing (default ${DEFAULT_SPACING})
  --out <dir>           Output directory (default ${DEFAULT_OUT})
  --source-dir <dir>    Persistent Terrarium root (default ${DEFAULT_SOURCE_DIR})
  --name <id>           Output basename (default lat_lon_z)
  --body-radius <m>     Spherical body radius (default ${DEFAULT_BODY_RADIUS})
  --center-x/y/z <m>    Body center (default 0, -R, 0)
  -h, --help            Show help

Binary mesh: little-endian float64 positions, float32 normals, uint32 indices.
Vertical datum is labelled Terrarium orthometric/mixed applied as authored
sphere radial offset — not GPS ellipsoid height.
`;
}

function tilePath(sourceDir, z, x, y) {
  return join(sourceDir, String(z), String(x), `${y}.png`);
}

export function createTileStore(sourceDir, terrainApi) {
  const cache = new Map();
  const shaCache = new Map();

  function loadTile(z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (cache.has(key)) return cache.get(key);
    const filePath = tilePath(sourceDir, z, x, y);
    if (!existsSync(filePath)) {
      const err = new Error(`missing persistent tile ${key} at ${filePath}`);
      err.code = 'MISSING_TILE';
      throw err;
    }
    const fileBytes = readFileSync(filePath);
    const decoded = decodePngRgbaBytes(fileBytes);
    const heights = terrainApi.decodeTerrariumHeights(
      decoded.bytes,
      decoded.width,
      decoded.height,
      decoded.channels
    );
    const sha = sha256Hex(fileBytes);
    const entry = { heights, sha, path: filePath };
    cache.set(key, entry);
    shaCache.set(key, sha);
    return entry;
  }

  function readPixel(z, tileX, tileY, px, py) {
    const tile = loadTile(z, tileX, tileY);
    return tile.heights[py * TILE_SIZE + px];
  }

  return {
    loadTile,
    readPixel,
    usedShas: () => Object.fromEntries(shaCache.entries()),
  };
}

function patchName(opts) {
  if (opts.name) {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(opts.name)) throw new Error('name must be a bounded filename, not a path');
    return opts.name;
  }
  const lat = opts.lat.toFixed(4).replace(/-/g, 'm').replace(/\./g, 'p');
  const lon = opts.lon.toFixed(4).replace(/-/g, 'm').replace(/\./g, 'p');
  return `lat${lat}_lon${lon}_z${opts.zoom}_he${opts.halfExtent}_sp${opts.spacing}`;
}

function atomicWrite(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, filePath);
}

export function cookTerrainPatch(options = {}, deps = {}) {
  const opts = { ...options };
  const root = deps.root ?? repoRoot();
  const { world, terrain } = deps.apis ?? loadEngineApis(root);
  const resolvePath = (p) => (isAbsolute(p) ? p : resolve(root, p));
  const sourceDir = resolvePath(opts.sourceDir ?? DEFAULT_SOURCE_DIR);
  const outDir = resolvePath(opts.out ?? DEFAULT_OUT);
  if (!existsSync(sourceDir)) {
    throw new Error(`source-dir does not exist: ${sourceDir}`);
  }

  const body = {
    center: {
      x: opts.centerX ?? 0,
      y: opts.centerY ?? -(opts.bodyRadius ?? DEFAULT_BODY_RADIUS),
      z: opts.centerZ ?? 0,
    },
    radius: opts.bodyRadius ?? DEFAULT_BODY_RADIUS,
    geodeticModel: 'sphere',
  };

  const store = createTileStore(sourceDir, terrain);
  const zoom = opts.zoom ?? DEFAULT_ZOOM;
  const sampleHeight = (lat, lon) => terrain.sampleHeightBilinear(
    lat,
    lon,
    zoom,
    (tileX, tileY, px, py) => store.readPixel(zoom, tileX, tileY, px, py),
    world
  );

  const patch = terrain.createGeographicPatch({
    lat: opts.lat,
    lon: opts.lon,
    halfExtent: opts.halfExtent ?? DEFAULT_HALF_EXTENT,
    spacing: opts.spacing ?? DEFAULT_SPACING,
    body,
    world,
    sampleHeight,
  });

  const encoded = terrain.encodeMeshBinary(patch.mesh);
  const name = patchName({ ...opts, lat: patch.descriptor.lat, lon: patch.descriptor.lon,
    zoom, halfExtent: patch.descriptor.halfExtent, spacing: patch.descriptor.spacing });
  const meshName = `${name}.mesh.bin`;
  const manifestName = `${name}.json`;
  mkdirSync(outDir, { recursive: true });
  const meshPath = join(outDir, meshName);
  const manifestPath = join(outDir, manifestName);
  const meshBytes = Buffer.from(encoded.buffer);
  atomicWrite(meshPath, meshBytes);

  const manifest = {
    version: 1,
    name,
    algorithm: terrain.VERTICAL_DATUM.algorithm,
    verticalDatum: terrain.VERTICAL_DATUM,
    projection: {
      name: 'web-mercator-source',
      mercatorMaxLat: MERCATOR_MAX_LAT,
      note: 'Source tiles are Web Mercator; poles are not silently extrapolated',
    },
    axes: patch.frame.axes,
    frame: {
      origin: patch.frame.origin,
      east: patch.frame.east,
      north: patch.frame.north,
      up: patch.frame.up,
    },
    body,
    anchor: { lat: patch.descriptor.lat, lon: patch.descriptor.lon, height: patch.descriptor.anchorHeight },
    bounds: patch.mesh.bounds,
    grid: {
      halfExtent: patch.descriptor.halfExtent,
      spacing: patch.descriptor.spacing,
      cells: patch.descriptor.cells,
      count: patch.grid.count,
    },
    mesh: {
      file: meshName,
      endian: 'little',
      vertexCount: patch.mesh.vertexCount,
      triangleCount: patch.mesh.triangleCount,
      positions: encoded.layout.positions,
      normals: encoded.layout.normals,
      indices: encoded.layout.indices,
      note: 'positions float64 xyz (east,up,south); normals float32; indices uint32. Same positions/indices shape as EngineWaterTerrain mesh factory input.',
    },
    source: {
      dir: sourceDir,
      zoom,
      tiles: store.usedShas(),
      format: 'terrarium-png',
      attribution: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
    },
    meshSha256: createHash('sha256').update(meshBytes).digest('hex'),
    limits: {
      sourceSpacingNote:
        `Zoom-${zoom} Web Mercator nominal equatorial spacing is ${(2 * Math.PI * 6378137 / (256 * 2 ** zoom)).toFixed(2)} m/pixel; local ${patch.descriptor.spacing} m mesh spacing does not establish source survey resolution`,
      maxLocalMeters: terrain.MAX_LOCAL_METERS,
      maxCells: terrain.MAX_CELLS,
    },
  };
  atomicWrite(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { ok: true, meshPath, manifestPath, manifest, patch };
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
  try {
    const result = cookTerrainPatch(opts, deps);
    console.log(JSON.stringify({
      ok: true,
      meshPath: result.meshPath,
      manifestPath: result.manifestPath,
      vertexCount: result.manifest.mesh.vertexCount,
      triangleCount: result.manifest.mesh.triangleCount,
      tiles: Object.keys(result.manifest.source.tiles).length,
      meshSha256: result.manifest.meshSha256,
    }, null, 2));
    return 0;
  } catch (err) {
    console.error(String(err && err.stack || err));
    return 1;
  }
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
