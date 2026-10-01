import { readFileSync, mkdirSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { DEFAULT_BASE, ATTRIBUTION_URL, fetchTileBytes, validateCachedTile,
  sha256Hex, tileUrl } from './download-terrain.mjs';

const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), context);
const world = context.window.EngineWorld;

export function planRegion({ lat, lon, zoom = 14, radius = 1 }) {
  if (!Number.isFinite(lat) || Math.abs(lat) >= 85.05112878) throw new RangeError('region latitude must be inside Mercator coverage');
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 15) throw new RangeError('regional zoom must be 0..15');
  if (!Number.isInteger(radius) || radius < 0 || radius > 4) throw new RangeError('tile radius must be 0..4');
  const center = world.latLonToTile(lat, lon, zoom);
  const n = 2 ** zoom;
  const tiles = new Map();
  for (let dy = -radius; dy <= radius; dy++) {
    const y = center.y + dy;
    if (y < 0 || y >= n) continue;
    for (let dx = -radius; dx <= radius; dx++) {
      const x = ((center.x + dx) % n + n) % n;
      const key = `${zoom}/${x}/${y}.png`;
      tiles.set(key, { z: zoom, x, y, key });
    }
  }
  return { lat, lon: world.normalizeLongitude(lon), zoom, radius, tiles: [...tiles.values()] };
}

export async function downloadRegion(options) {
  const plan = planRegion(options);
  const maxBytes = options.maxBytes ?? 100 * 1024 ** 2;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new RangeError('invalid asset budget');
  const out = resolve(options.out ?? `assets/world/terrain/regions/${plan.lat}-${plan.lon}-z${plan.zoom}`);
  const manifestPath = join(out, 'region.json');
  const identity = { lat: plan.lat, lon: plan.lon, zoom: plan.zoom, radius: plan.radius };
  const hasManifest = existsSync(manifestPath);
  const previous = hasManifest ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
  if (hasManifest && (!previous || typeof previous !== 'object' || Array.isArray(previous))) {
    throw new Error('invalid regional asset manifest');
  }
  if (previous !== null && (previous.source !== DEFAULT_BASE ||
    !previous.region || Object.keys(identity).some(key => previous.region[key] !== identity[key]))) {
    throw new Error('different asset region/source; choose a separate --out directory');
  }
  const plannedKeys = new Set(plan.tiles.map(tile => tile.key));
  if (previous !== null && (previous.version !== 1 || previous.format !== 'terrarium-png' ||
    !previous.tiles || typeof previous.tiles !== 'object' || Array.isArray(previous.tiles) ||
    Object.entries(previous.tiles).some(([key, entry]) => !plannedKeys.has(key) ||
      !entry || !/^[a-f0-9]{64}$/.test(entry.sha256) ||
      !Number.isSafeInteger(entry.size) || entry.size <= 0))) {
    throw new Error('invalid regional asset manifest');
  }
  mkdirSync(out, { recursive: true });
  const manifest = { version: 1, source: DEFAULT_BASE, attribution: ATTRIBUTION_URL,
    format: 'terrarium-png', verticalDatum: 'source-dependent; geoid conversion not applied',
    region: identity, status: 'in-progress', tiles: {}, planned: plan.tiles.length, bytes: 0 };
  const checkpoint = () => {
    writeFileSync(`${manifestPath}.tmp`, JSON.stringify(manifest, null, 2) + '\n');
    renameSync(`${manifestPath}.tmp`, manifestPath);
  };
  try {
    // Validate the entire recorded cache before a failure can discard later checksums.
    for (const tile of plan.tiles) {
      const entry = previous?.tiles[tile.key];
      if (!entry) continue; // Unrecorded files do not establish source provenance.
      const cached = validateCachedTile(join(out, tile.key), entry.sha256);
      if (!cached.ok || cached.size !== entry.size) continue;
      manifest.tiles[tile.key] = { size: cached.size, sha256: cached.sha256 };
      manifest.bytes += cached.size;
    }
    checkpoint();
    if (manifest.bytes > maxBytes) throw new Error('regional asset byte budget exceeded');
    for (const tile of plan.tiles) {
      if (manifest.tiles[tile.key]) continue;
      const path = join(out, tile.key);
      const bytes = await fetchTileBytes(tileUrl(DEFAULT_BASE, tile.z, tile.x, tile.y),
        { fetchImpl: options.fetchImpl ?? globalThis.fetch });
      const size = bytes.length;
      if (manifest.bytes + size > maxBytes) throw new Error('regional asset byte budget exceeded');
      if (bytes) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(`${path}.tmp`, bytes);
        renameSync(`${path}.tmp`, path);
      }
      manifest.tiles[tile.key] = { size, sha256: sha256Hex(bytes) };
      manifest.bytes += size;
      checkpoint();
    }
    manifest.status = 'complete';
    checkpoint();
    return { out, manifest };
  } catch (error) {
    manifest.status = 'incomplete';
    manifest.error = String(error?.message ?? error);
    checkpoint();
    throw error;
  }
}

export async function main(argv = process.argv.slice(2)) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = { '--lat': 'lat', '--lon': 'lon', '--zoom': 'zoom', '--radius': 'radius',
      '--out': 'out', '--max-bytes': 'maxBytes' }[argv[i]];
    if (!key || argv[i + 1] == null || !argv[i + 1].trim()) throw new Error('expected --lat N --lon E [--zoom 14 --radius 1 --out directory --max-bytes N]');
    options[key] = key === 'out' ? argv[i + 1] : Number(argv[i + 1]);
  }
  const result = await downloadRegion(options);
  console.log(`region complete: ${result.manifest.planned} tiles, ${result.manifest.bytes} bytes -> ${result.out}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
