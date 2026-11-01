import { GeoTIFF } from 'geotiff';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { openVerifiedCogSource } from './verified-cog-source.mjs';
import { writeImmutableAsset } from './immutable-asset.mjs';
import { COPERNICUS_SOURCE, copernicusTileAt, validateCopernicusImage } from '../engine/terrain/copernicus-source.mjs';
import { pointReliefRegion, POINT_RELIEF_REGION_RECIPE } from '../engine/terrain/point-relief-demand.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';

const SIZE = 513, HALF = 256, ROWS = 3600;
const snap = n => Math.abs(n - Math.round(n)) < 1e-8 ? Math.round(n) : n;
const MAX_BYTES = 16 * 1024 * 1024, MAX_REQUESTS = 64;

async function openDefaultSource(address, { root, signal }) {
  const source = await openVerifiedCogSource({ url: address.url, signal,
    directory: join(root, 'source', address.shortId), maxBytes: MAX_BYTES, maxRequests: MAX_REQUESTS }).catch(error => {
      // Only an authenticated response from the fixed provider object marks
      // missing coverage. Network failures and denied/rate-limited requests do not.
      if (error.status === 404) error.code = 'AIR_POINT_SOURCE_ABSENT';
      throw error;
    });
  try {
    const tiff = await GeoTIFF.fromSource(source, { cache: true }, signal);
    const image = await tiff.getImage();
    const geometry = validateCopernicusImage(image, address);
    return { geometry, readWindow: window => image.readRasters({ window, interleave: true,
      samples: [0], signal }), stats: () => source.stats(), close: () => source.close() };
  } catch (error) { await source.close(); throw error; }
}

function validateGeometry(g, address) {
  if (!g || ![3600, 2400, 1800, 1200, 720, 360].includes(g.sourceWidth)
    || g.sourceHeight !== ROWS || g.origin?.[0] !== address.west
    || g.origin?.[1] !== address.south + 1
    || Math.abs(g.resolution?.[0] - 1 / g.sourceWidth) > 1e-15
    || Math.abs(g.resolution?.[1] + 1 / ROWS) > 1e-15
    || !Array.isArray(g.resolution) || g.resolution.length < 2
    || ![g.resolution[0], g.resolution[1]].every(Number.isFinite)
    || g.nodata !== null && (typeof g.nodata !== 'number' || Math.abs(g.nodata) === Infinity)) {
    throw Error('Point region source geometry mismatch');
  }
}

function validateBudget(source) {
  const stats = source.stats();
  if (![stats.transferred, stats.requests].every(n => Number.isSafeInteger(n) && n >= 0)
    || stats.transferred > MAX_BYTES || stats.requests > MAX_REQUESTS) throw Error('Point region source budget exceeded');
  if (typeof stats.etag !== 'string' || !stats.etag) throw Error('Point region source etag missing');
  return stats.etag;
}

/** Node preparation only: geographic point mosaic; no renderer/physics publication. */
export async function preparePointReliefRegion(plan, root, { signal, openSource = openDefaultSource } = {}) {
  const expected = pointReliefRegion(plan?.x, plan?.y);
  for (const key of Object.keys(expected)) {
    if (plan[key] !== expected[key]) throw Error(`Point region plan mismatch: ${key}`);
  }
  root = resolve(root);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(180000)].filter(Boolean));
  const groups = new Map();
  async function acquire(south, west) {
    deadline.throwIfAborted();
    const address = copernicusTileAt(south + .5, west + .5, 30);
    if (groups.has(address.id)) return groups.get(address.id);
    if (groups.size >= 8) throw Error('Point region exceeds 8 source budget');
    const source = await openSource(address, { root, signal: deadline });
    const group = { address, source, window: [Infinity, Infinity, -Infinity, -Infinity] };
    groups.set(address.id, group);
    deadline.throwIfAborted();
    validateGeometry(source.geometry, address);
    validateBudget(source);
    return group;
  }
  function include(group, x, y) {
    const w = group.window;
    w[0] = Math.min(w[0], x); w[1] = Math.min(w[1], y);
    w[2] = Math.max(w[2], x + 1); w[3] = Math.max(w[3], y + 1);
    return { group, x, y };
  }
  try {
    // A single global phase preserves identical overlap samples across posting changes.
    // Finer output spacing interpolates native rows; it does not add source detail.
    const firstColumn = Math.round((plan.longitude + 180) * ROWS) - HALF;
    const firstRow = Math.round((90 - plan.latitude) * ROWS) - HALF;
    const columnAt = x => ((firstColumn + x) % (360 * ROWS) + 360 * ROWS) % (360 * ROWS);
    const origin = [columnAt(0) / ROWS - 180, 90 - firstRow / ROWS];
    const step = [1 / ROWS, -1 / ROWS];
    const samples = new Array(SIZE * SIZE);
    for (let y = 0; y < SIZE; y++) {
      deadline.throwIfAborted();
      const globalRow = firstRow + y;
      // Integer ownership gives the north point to the degree immediately south.
      const south = 89 - Math.floor(globalRow / ROWS), sy = globalRow % ROWS;
      for (let x = 0; x < SIZE; x++) {
        const column = columnAt(x), west = Math.floor(column / ROWS) - 180;
        const address = copernicusTileAt(south + .5, west + .5, 30);
        const group = groups.get(address.id) || await acquire(south, west);
        const width = group.source.geometry.sourceWidth;
        const gx = snap((column % ROWS) * width / ROWS), sx = Math.floor(gx), fraction = gx - sx;
        const a = include(group, sx, sy);
        let b = a;
        if (fraction) {
          if (sx + 1 < width) b = include(group, sx + 1, sy);
          else {
            const nextAddress = copernicusTileAt(south + .5, west + 1.5, 30);
            const next = groups.get(nextAddress.id) || await acquire(south, west + 1);
            b = include(next, 0, sy);
          }
        }
        samples[y * SIZE + x] = { a, b, fraction };
      }
    }
    for (const group of groups.values()) {
      deadline.throwIfAborted();
      const { window: w, source } = group;
      if (!w.every(Number.isInteger) || w[0] < 0 || w[1] < 0
        || w[2] > source.geometry.sourceWidth || w[3] > ROWS) throw Error('Point region crop bounds');
      group.raster = await source.readWindow([...w]);
      deadline.throwIfAborted();
      validateBudget(source);
      if (!(group.raster instanceof Float32Array) || group.raster.length !== (w[2] - w[0]) * (w[3] - w[1])) {
        throw Error('Point region missing source crop');
      }
      for (const value of group.raster) {
        if (Object.is(value, source.geometry.nodata) || !Number.isFinite(value)
          || value < -12000 || value > 10000) throw Error('Point region nodata/invalid elevation');
      }
    }
    function value({ group, x, y }) {
      const w = group.window;
      return group.raster[(y - w[1]) * (w[2] - w[0]) + x - w[0]];
    }
    const bytes = new Uint8Array(SIZE * SIZE * 4), view = new DataView(bytes.buffer);
    for (let i = 0; i < samples.length; i++) {
      const { a, b, fraction } = samples[i];
      view.setFloat32(i * 4, value(a) * (1 - fraction) + value(b) * fraction, true);
    }
    const geometry = { width: SIZE, height: SIZE, origin, step, grid: 'PixelIsPoint',
      dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' };
    const field = createPointHeightField(bytes, geometry);
    const receipt = { version: 1, status: 'complete-point-region', recipe: POINT_RELIEF_REGION_RECIPE,
      key: plan.key, file: plan.file, latitude: plan.latitude, longitude: plan.longitude,
      resolution: 30, ...geometry, bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'), verticalDatum: 'EGM2008',
      minimum: field.minimum, maximum: field.maximum, maximumNeighborDelta: field.maximumNeighborDelta,
      source: { sources: [...groups.values()].map(g => ({ id: g.address.id, url: g.address.url,
        etag: validateBudget(g.source), window: g.window,
        nativeStep: [...g.source.geometry.resolution], sourceWidth: g.source.geometry.sourceWidth,
        sourceHeight: g.source.geometry.sourceHeight })), model: 'DSM',
      resampling: 'longitude-linear-native-row-to-global-1arcsecond',
      release: 'AWS Copernicus DEM2021', licenseInformation: COPERNICUS_SOURCE.licenseInformation,
      publicationRequiresAttributionReview: true } };
    deadline.throwIfAborted();
    await writeImmutableAsset(join(root, plan.file), bytes);
    deadline.throwIfAborted();
    await writeImmutableAsset(join(root, plan.file.replace(/\.bin$/, '.json')),
      Buffer.from(JSON.stringify(receipt, null, 2) + '\n'));
    return receipt;
  } finally {
    // Close every acquired source even if another close fails.
    let closeError;
    for (const { source } of groups.values()) {
      try { await source.close(); } catch (error) { closeError ||= error; }
    }
    if (closeError) throw closeError;
  }
}
