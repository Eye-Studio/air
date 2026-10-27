import { GeoTIFF } from 'geotiff';
import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { SWISSIMAGE_SOURCE, SWISSIMAGE_RECIPE, swissimageOutputTileAt } from '../engine/world/swissimage-source.mjs';
import { geographicToSwiss } from './swissimage-projection.mjs';
import { discoverSwissimage } from './swissimage-discovery.mjs';
import { createSwissimageFetch } from './swissimage-fetch.mjs';
import { openVerifiedCogSource } from './verified-cog-source.mjs';
import { writeImmutableAsset } from './immutable-asset.mjs';

export { SWISSIMAGE_RECIPE };
const EDGE = 512,
  MAX_BYTES = 32 * 1024 * 1024,
  MAX_REQUESTS = 128;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const decode = Float64Array.from({ length: 256 }, (_, value) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const encode = (value) =>
  Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055));

export function swissimageCell(id) {
  const match = /^swissimage-dop10_(\d{4})_(\d{4})-(\d{4})$/.exec(id);
  if (!match) throw Error('Swissimage source identity');
  return { easting: Number(match[2]) * 1000, northing: Number(match[3]) * 1000 };
}

export function selectSwissOverview(widths, metresPerPixel) {
  if (
    !Array.isArray(widths) ||
    !widths.length ||
    !Number.isFinite(metresPerPixel) ||
    metresPerPixel <= 0
  )
    throw RangeError('Swiss overview demand');
  let selected = 0,
    previous = Infinity;
  for (let i = 0; i < widths.length; i++) {
    if (!Number.isInteger(widths[i]) || widths[i] < 1 || widths[i] >= previous)
      throw Error('Swiss overview geometry');
    previous = widths[i];
    if (1000 / widths[i] <= metresPerPixel) selected = i;
  }
  return selected;
}

/** Coverage-weighted linear RGB; clamp only inside the actual source tile boundary. */
export function sampleSwissWindow(
  { raster, window, origin, resolution, sourceWidth, sourceHeight, nodata },
  easting,
  northing,
) {
  const width = window[2] - window[0],
    height = window[3] - window[1];
  if (!(raster instanceof Uint8Array || raster instanceof Uint8ClampedArray) || raster.length !== width * height * 3)
    throw Error('Swiss RGB window');
  if (!Number.isFinite(easting) || !Number.isFinite(northing))
    throw Error('Swiss sample coordinate');
  if (
    easting < origin[0] ||
    easting >= origin[0] + sourceWidth * resolution[0] ||
    northing > origin[1] ||
    northing <= origin[1] + sourceHeight * resolution[1]
  )
    return [0, 0, 0, 0];
  const x = Math.max(0, Math.min(sourceWidth - 1, (easting - origin[0]) / resolution[0] - 0.5));
  const y = Math.max(0, Math.min(sourceHeight - 1, (northing - origin[1]) / resolution[1] - 0.5));
  const ix = Math.floor(x),
    iy = Math.floor(y),
    fx = x - ix,
    fy = y - iy,
    color = [0, 0, 0, 0];
  for (const [dx, dy, w] of [
    [0, 0, (1 - fx) * (1 - fy)],
    [1, 0, fx * (1 - fy)],
    [0, 1, (1 - fx) * fy],
    [1, 1, fx * fy],
  ]) {
    if (!w) continue;
    const sx = Math.min(sourceWidth - 1, ix + dx) - window[0];
    const sy = Math.min(sourceHeight - 1, iy + dy) - window[1];
    if (sx < 0 || sy < 0 || sx >= width || sy >= height)
      throw Error('Swiss sample outside decoded halo');
    const offset = (sy * width + sx) * 3;
    if (
      nodata !== null &&
      raster[offset] === nodata &&
      raster[offset + 1] === nodata &&
      raster[offset + 2] === nodata
    )
      continue;
    for (let c = 0; c < 3; c++) color[c] += decode[raster[offset + c]] * w;
    color[3] += w;
  }
  return color;
}

async function readCrop(item, indices, positions, metresPerPixel, options) {
  const { root, fetch, signal, remainingBytes, remainingRequests, onProgress } = options;
  const cell = swissimageCell(item.id);
  onProgress({ phase: 'source-metadata', id: item.id });
  const source = await openVerifiedCogSource({
    url: item.href,
    directory: join(root, 'source', item.id),
    fetch,
    signal,
    maxBytes: Math.min(8 * 1024 * 1024, remainingBytes),
    maxRequests: Math.min(64, remainingRequests),
    readBlockBytes: 8 * 1024,
  });
  try {
    const tiff = await GeoTIFF.fromSource(source, { cache: true }, signal),
      base = await tiff.getImage();
    const origin = base.getOrigin(),
      res = base.getResolution(),
      keys = base.getGeoKeys();
    if (
      keys.ProjectedCSTypeGeoKey !== 2056 ||
      keys.GTRasterTypeGeoKey !== 1 ||
      origin[0] !== cell.easting ||
      origin[1] !== cell.northing + 1000 ||
      Math.abs(res[0] - item.resolution) > 1e-9 ||
      Math.abs(res[1] + item.resolution) > 1e-9 ||
      base.getWidth() * res[0] !== 1000 ||
      base.getHeight() * -res[1] !== 1000
    )
      throw Error('Swiss source CRS/extent mismatch');
    const images = [base];
    for (let i = 1, n = await tiff.getImageCount(); i < n; i++) images.push(await tiff.getImage(i));
    if (
      images.some(
        (image) =>
          image.getWidth() !== image.getHeight() ||
          image.getSamplesPerPixel() !== 3 ||
          [0, 1, 2].some((i) => image.getBitsPerSample(i) !== 8 || image.getSampleFormat(i) !== 1),
      )
    )
      throw Error('Swiss source RGB8 mismatch');
    const overview = selectSwissOverview(
      images.map((image) => image.getWidth()),
      metresPerPixel,
    );
    const image = images[overview],
      resolution = image.getResolution(base),
      sourceWidth = image.getWidth(),
      sourceHeight = image.getHeight();
    const nodata = base.getGDALNoData();
    if (nodata !== null && (!Number.isInteger(nodata) || nodata < 0 || nodata > 255))
      throw Error('Swiss source nodata');
    let x0 = sourceWidth,
      y0 = sourceHeight,
      x1 = 0,
      y1 = 0;
    for (const i of indices) {
      const x = Math.max(
        0,
        Math.min(sourceWidth - 1, (positions[i * 2] - origin[0]) / resolution[0] - 0.5),
      );
      const y = Math.max(
        0,
        Math.min(sourceHeight - 1, (positions[i * 2 + 1] - origin[1]) / resolution[1] - 0.5),
      );
      x0 = Math.min(x0, Math.floor(x));
      y0 = Math.min(y0, Math.floor(y));
      x1 = Math.max(x1, Math.min(sourceWidth, Math.floor(x) + 2));
      y1 = Math.max(y1, Math.min(sourceHeight, Math.floor(y) + 2));
    }
    const window = [x0, y0, x1, y1];
    if ((x1 - x0) * (y1 - y0) > 1200000) throw Error('Swiss decoded pixel budget');
    onProgress({ phase: 'source-raster', id: item.id, overview, window });
    const raster = await image.readRGB({ window, interleave: true, signal });
    onProgress({ phase: 'source-decoded', id: item.id, bytes: raster.byteLength, arrayType: raster.constructor.name, ...source.stats() });
    return {
      raster,
      window,
      origin,
      resolution,
      sourceWidth,
      sourceHeight,
      nodata,
      provenance: {
        id: item.id,
        url: item.href,
        datetime: item.datetime,
        overview,
        window,
        sourceResolution: item.resolution,
        ...source.stats(),
      },
    };
  } finally {
    await source.close();
  }
}

export async function cookSwissimageTile({
  latitude,
  longitude,
  zoom = 15,
  root = 'assets/world/imagery/swissimage/v1',
  fetch = globalThis.fetch,
  signal,
  discover = discoverSwissimage,
  onProgress = () => {},
} = {}) {
  if (typeof onProgress !== 'function') throw TypeError('Swiss progress port');
  const tile = swissimageOutputTileAt(latitude, longitude, zoom);
  fetch = createSwissimageFetch({ fetchPort: fetch });
  root = resolve(root);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(180000)].filter(Boolean));
  const b = tile.bounds,
    mid = (b.latMin + b.latMax) / 2;
  const metresPerPixel =
    (((6371000 * Math.PI) / 180) *
      Math.min(b.latMax - b.latMin, (b.lonMax - b.lonMin) * Math.cos((mid * Math.PI) / 180))) /
    EDGE;
  onProgress({ phase: 'discovery', key: tile.key });
  const discovery = await discover({
    bounds: b,
    targetResolutionMeters: metresPerPixel,
    fetch,
    signal: deadline,
  });
  if (!Array.isArray(discovery.items) || discovery.items.length > 16)
    throw Error('Swiss source count budget');
  onProgress({ phase: 'projection', sources: discovery.items.length });
  const positions = new Float64Array(EDGE * EDGE * 2),
    groups = new Map();
  const sources = new Map(
    discovery.items.map((item) => {
      const c = swissimageCell(item.id);
      return [`${c.easting}/${c.northing}`, item];
    }),
  );
  for (let y = 0; y < EDGE; y++)
    for (let x = 0; x < EDGE; x++) {
      if (x === 0) deadline.throwIfAborted();
      if (!sources.size) continue;
      const i = y * EDGE + x;
      const [east, north] = geographicToSwiss(
        b.latMax - ((y + 0.5) / EDGE) * (b.latMax - b.latMin),
        b.lonMin + ((x + 0.5) / EDGE) * (b.lonMax - b.lonMin),
      );
      positions.set([east, north], i * 2);
      const item = sources.get(
        `${Math.floor(east / 1000) * 1000}/${Math.floor(north / 1000) * 1000}`,
      );
      if (item) {
        let group = groups.get(item.id);
        if (!group) {
          group = { item, indices: [] };
          groups.set(item.id, group);
        }
        group.indices.push(i);
      }
    }
  const rgba = new Uint8Array(EDGE * EDGE * 4),
    provenance = [];
  let transferred = 0,
    requests = 0,
    coveredPixels = 0;
  for (const { item, indices } of groups.values()) {
    if (transferred >= MAX_BYTES || requests >= MAX_REQUESTS)
      throw Error('Swiss total transfer budget');
    const crop = await readCrop(item, indices, positions, metresPerPixel, {
      root,
      fetch,
      signal: deadline,
      remainingBytes: MAX_BYTES - transferred,
      remainingRequests: MAX_REQUESTS - requests,
      onProgress,
    });
    transferred += crop.provenance.transferred;
    requests += crop.provenance.requests;
    provenance.push(crop.provenance);
    for (const i of indices) {
      const c = sampleSwissWindow(crop, positions[i * 2], positions[i * 2 + 1]);
      if (c[3] > 0) coveredPixels++;
      for (let k = 0; k < 3; k++)
        rgba[i * 4 + k] = c[3] > 0 ? encode(Math.max(0, Math.min(1, c[k] / c[3]))) : 0;
      rgba[i * 4 + 3] = Math.round(c[3] * 255);
    }
  }
  deadline.throwIfAborted();
  onProgress({ phase: 'publication', coveredPixels });
  const bytes = PNG.sync.write({ width: EDGE, height: EDGE, data: rgba }, { colorType: 6 });
  const file = `tiles/${zoom}/${tile.x}/${tile.y}.png`;
  const receipt = {
    version: 1,
    status: 'complete-tile',
    recipe: SWISSIMAGE_RECIPE,
    tile,
    file,
    bytes: bytes.length,
    sha256: sha(bytes),
    rgbaSha256: sha(rgba),
    coveredPixels,
    nodataPixels: EDGE * EDGE - coveredPixels,
    targetMetresPerPixel: metresPerPixel,
    source: SWISSIMAGE_SOURCE,
    provenance,
    limitations: [
      'Regional Swiss coverage, not global submeter imagery',
      'Static datum transform, no epoch correction or centimetre accuracy claim',
      'Source-edge half-texel clamp, no cross-source pixel halo',
      'Photographs are not calibrated PBR albedo',
    ],
  };
  const receiptPath = join(root, 'tiles', `${zoom}`, `${tile.x}`, `${tile.y}.json`);
  let previous;
  try {
    previous = JSON.parse(await readFile(receiptPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (
    previous &&
    (previous.recipe !== receipt.recipe ||
      previous.sha256 !== receipt.sha256 ||
      previous.rgbaSha256 !== receipt.rgbaSha256 ||
      JSON.stringify(previous.tile) !== JSON.stringify(tile))
  )
    throw Error('Swiss immutable generation mismatch');
  await writeImmutableAsset(join(root, file), bytes);
  if (!previous)
    await writeImmutableAsset(receiptPath, Buffer.from(JSON.stringify(receipt, null, 2) + '\n'));
  onProgress({ phase: 'complete', file, bytes: bytes.length, coveredPixels });
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [lat, lon, zoom = '15'] = process.argv.slice(2);
  if (lat === undefined || lon === undefined)
    throw Error('Usage: node tools/cook-swissimage-tile.mjs <lat> <lon> [zoom]');
  console.log(
    JSON.stringify(
      await cookSwissimageTile({
        latitude: Number(lat),
        longitude: Number(lon),
        zoom: Number(zoom),
        onProgress: event => process.stderr.write(JSON.stringify(event) + '\n'),
      }),
      null,
      2,
    ),
  );
}
