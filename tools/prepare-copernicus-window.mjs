import { GeoTIFF } from 'geotiff';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openVerifiedCogSource } from './verified-cog-source.mjs';
import { writeImmutableAsset } from './immutable-asset.mjs';
import { COPERNICUS_SOURCE, copernicusTileAt, validateCopernicusImage } from '../engine/terrain/copernicus-source.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';

const RECIPE = 'copernicus-point-native-float32le-window-v1';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

/** Bounded source preparation, not a render mesh or an enabled planetary field. */
export async function prepareCopernicusWindow({ latitude, longitude, resolution = 30, size = 513,
  root, signal, fetch: fetchPort = globalThis.fetch } = {}) {
  if (!Number.isInteger(size) || size < 3 || size > 1025 || size % 2 !== 1) throw RangeError('DEM window size');
  const address = copernicusTileAt(latitude, longitude, resolution);
  if (!address) throw Error('DEM source coordinate not covered; keep planetary parent');
  root = resolve(root || `assets/world/terrain/copernicus-dem-${resolution}m`);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(120000)].filter(Boolean));
  const source = await openVerifiedCogSource({ url: address.url, signal: deadline, fetch: fetchPort,
    directory: join(root, 'source', address.shortId), maxBytes: 32 * 1024 * 1024, maxRequests: 128 });
  try {
    const tiff = await GeoTIFF.fromSource(source, { cache: true }, deadline);
    const image = await tiff.getImage(), geometry = validateCopernicusImage(image, address);
    const lon = ((longitude % 360) + 540) % 360 - 180;
    const cx = Math.round((lon - geometry.origin[0]) / geometry.resolution[0]);
    const cy = Math.round((latitude - geometry.origin[1]) / geometry.resolution[1]);
    const half = (size - 1) / 2;
    const window = [cx - half, cy - half, cx + half + 1, cy + half + 1];
    if (window[0] < 0 || window[1] < 0 || window[2] > geometry.sourceWidth || window[3] > geometry.sourceHeight) {
      throw Error('DEM window requires neighboring degree sources; do not clamp source edges');
    }
    const raster = await image.readRasters({ window, interleave: true, samples: [0], signal: deadline });
    if (!(raster instanceof Float32Array) || raster.length !== size * size) throw Error('DEM decoded window format');
    const bytes = new Uint8Array(raster.length * 4), view = new DataView(bytes.buffer);
    for (let i = 0; i < raster.length; i++) {
      const value = raster[i];
      if (geometry.nodata !== null && (Object.is(value, geometry.nodata)
        || Number.isNaN(value) && Number.isNaN(geometry.nodata))) {
        throw Error('DEM source window contains nodata; keep planetary parent');
      }
      if (!Number.isFinite(value) || value < -12000 || value > 10000) throw Error('DEM source elevation invalid');
      view.setFloat32(i * 4, value, true);
    }
    const origin = [geometry.origin[0] + window[0] * geometry.resolution[0],
      geometry.origin[1] + window[1] * geometry.resolution[1]];
    const fieldGeometry = { width: size, height: size, origin,
      step: [geometry.resolution[0], geometry.resolution[1]], grid: 'PixelIsPoint',
      dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' };
    // Use the same decoder/geometry contract intended for the radial runtime field.
    const field = createPointHeightField(bytes, fieldGeometry, { blendCells: Math.min(32, (size - 1) / 2) });
    const key = `${address.id}/${window[0]}-${window[1]}-${size}`;
    const file = `windows/${key}.bin`;
    const receipt = { version: 1, status: 'complete-source-window', recipe: RECIPE, key, file,
      bytes: bytes.length, sha256: sha(bytes), width: size, height: size, dataType: 'float32-le',
      grid: 'PixelIsPoint', origin, step: [geometry.resolution[0], geometry.resolution[1]],
      horizontalCrs: 4326, verticalCrs: 3855, verticalDatum: 'EGM2008', units: 'metres',
      minimum: field.minimum, maximum: field.maximum, maximumNeighborDelta: field.maximumNeighborDelta,
      source: { ...COPERNICUS_SOURCE, id: address.id, url: address.url, resolution, window, ...source.stats() },
      limits: ['Source preparation only; not enabled for rendering or collision',
        'Cross-degree window/halo acquisition is not yet implemented',
        'Publication requires licence/attribution gate and shared field validation'] };
    deadline.throwIfAborted();
    await writeImmutableAsset(join(root, file), bytes);
    const receiptPath = join(root, file.replace(/\.bin$/, '.json'));
    let previous;
    try { previous = JSON.parse(await readFile(receiptPath, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const identity = record => JSON.stringify({
      version: record.version, status: record.status, recipe: record.recipe, key: record.key, file: record.file,
      bytes: record.bytes, sha256: record.sha256, width: record.width, height: record.height,
      dataType: record.dataType, grid: record.grid, origin: record.origin, step: record.step,
      horizontalCrs: record.horizontalCrs, verticalCrs: record.verticalCrs, verticalDatum: record.verticalDatum,
      units: record.units, minimum: record.minimum, maximum: record.maximum, maximumNeighborDelta: record.maximumNeighborDelta,
      source: { id: record.source?.id, url: record.source?.url, resolution: record.source?.resolution,
        window: record.source?.window, etag: record.source?.etag },
    });
    if (previous && identity(previous) !== identity(receipt)) throw Error('DEM permanent receipt generation mismatch');
    if (!previous) await writeImmutableAsset(receiptPath, Buffer.from(JSON.stringify(receipt, null, 2) + '\n'));
    return receipt;
  } finally { await source.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [latitude, longitude, size = '513', resolution = '30'] = process.argv.slice(2);
  if (latitude === undefined || longitude === undefined) throw Error('Usage: node tools/prepare-copernicus-window.mjs <latitude> <longitude> [odd size] [30|90]');
  console.log(JSON.stringify(await prepareCopernicusWindow({ latitude: Number(latitude),
    longitude: Number(longitude), size: Number(size), resolution: Number(resolution) }), null, 2));
}
