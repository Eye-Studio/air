import { GeoTIFF } from 'geotiff';
import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openVerifiedCogSource } from './verified-cog-source.mjs';
import { WORLDCOVER_SOURCE, worldcoverTileAt, worldcoverOutputTileAt,
  worldcoverPixelToLinearRgba, srgbEncodeLinear } from '../engine/world/worldcover-source.mjs';

const EDGE = 512;
const RECIPE = 'worldcover2021-erp-bilinear-linear-srgb-alpha-png-v1';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export function validateWorldcoverImage(image, source) {
  const origin = image.getOrigin(), resolution = image.getResolution();
  const keys = image.getGeoKeys();
  if (image.getWidth() !== 12000 || image.getHeight() !== 12000 || image.getSamplesPerPixel() !== 4
    || keys.GeographicTypeGeoKey !== 4326 || keys.GTRasterTypeGeoKey !== 1
    || origin[0] !== source.bounds.west || origin[1] !== source.bounds.north
    || Math.abs(resolution[0] - 1 / 12000) > 1e-15 || Math.abs(resolution[1] + 1 / 12000) > 1e-15
    || image.getGDALNoData() !== 0 || [0, 1, 2, 3].some(i => image.getBitsPerSample(i) !== 16 || image.getSampleFormat(i) !== 1))
    throw Error('WorldCover source geometry/radiometry mismatch');
  return { origin, resolution };
}

/** Linear reflectance sampling at geographic texel centers; clamp at source tile edges. */
export function sampleWorldcoverWindow({ raster, window, origin, resolution }, latitude, longitude) {
  const width = window[2] - window[0], height = window[3] - window[1];
  if (!(raster instanceof Uint16Array) || raster.length !== width * height * 4)
    throw Error('WorldCover decoded window');
  const gx = Math.max(0, Math.min(11999, (longitude - origin[0]) / resolution[0] - .5));
  const gy = Math.max(0, Math.min(11999, (latitude - origin[1]) / resolution[1] - .5));
  const x = Math.floor(gx), y = Math.floor(gy), fx = gx - x, fy = gy - y;
  const output = [0, 0, 0, 0];
  for (const [dx, dy, weight] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)],
    [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
    if (!weight) continue;
    const sx = Math.min(11999, x + dx) - window[0], sy = Math.min(11999, y + dy) - window[1];
    if (sx < 0 || sx >= width || sy < 0 || sy >= height) throw Error('WorldCover sampler outside decoded halo');
    const offset = (sy * width + sx) * 4;
    const pixel = worldcoverPixelToLinearRgba(raster.subarray(offset, offset + 4));
    for (let c = 0; c < 3; c++) output[c] += pixel[c] * pixel[3] * weight;
    output[3] += pixel[3] * weight;
  }
  return output;
}

async function immutable(path, bytes) {
  await mkdir(dirname(path), { recursive: true });
  try { await writeFile(path, bytes, { flag: 'wx' }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (sha(await readFile(path)) !== sha(bytes)) throw Error(`Foreign WorldCover output: ${path}`);
  }
}

export async function cookWorldcoverTile({ latitude, longitude, zoom = 12,
  root = 'assets/world/imagery/esa-worldcover-2021', signal,
  fetch: fetchPort = globalThis.fetch } = {}) {
  if (!Number.isInteger(zoom) || zoom < 11 || zoom > 14) throw RangeError('WorldCover cook zoom must be11..14');
  const tile = worldcoverOutputTileAt(latitude, longitude, zoom);
  root = resolve(root);
  const sources = new Map();
  const { latMin, latMax, lonMin, lonMax } = tile.bounds;
  // Group the target centers, so degree boundaries never relabel a neighbor's data.
  for (let row = 0; row < EDGE; row++) for (let col = 0; col < EDGE; col++) {
    const lat = latMax - (row + .5) * (latMax - latMin) / EDGE;
    const lon = lonMin + (col + .5) * (lonMax - lonMin) / EDGE;
    const address = worldcoverTileAt(lat, lon);
    if (!address) throw Error('WorldCover source outside coverage; retain planetary parent');
    let group = sources.get(address.id);
    if (!group) {
      if (sources.size >= 4) throw Error('WorldCover source-count budget');
      group = { address, pixels: [], minX: 12000, minY: 12000, maxX: 0, maxY: 0 };
      sources.set(address.id, group);
    }
    const x = Math.max(0, Math.min(11999, (lon - address.bounds.west) * 12000 - .5));
    const y = Math.max(0, Math.min(11999, (address.bounds.north - lat) * 12000 - .5));
    group.minX = Math.min(group.minX, Math.floor(x)); group.minY = Math.min(group.minY, Math.floor(y));
    group.maxX = Math.max(group.maxX, Math.min(12000, Math.floor(x) + 2));
    group.maxY = Math.max(group.maxY, Math.min(12000, Math.floor(y) + 2));
    group.pixels.push({ offset: (row * EDGE + col) * 4, lat, lon });
  }
  const rgba = new Uint8Array(EDGE * EDGE * 4), provenance = [];
  let missing = 0;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(180000)].filter(Boolean));
  for (const group of sources.values()) {
    deadline.throwIfAborted();
    const source = await openVerifiedCogSource({ url: group.address.url,
      directory: join(root, 'source', group.address.id), signal: deadline, fetch: fetchPort });
    try {
      const tiff = await GeoTIFF.fromSource(source, { cache: true }, deadline);
      const image = await tiff.getImage();
      const geometry = validateWorldcoverImage(image, group.address);
      const window = [group.minX, group.minY, group.maxX, group.maxY];
      if ((window[2] - window[0]) * (window[3] - window[1]) > 1200000)
        throw Error('WorldCover decoded pixel budget');
      const raster = await image.readRasters({ window, interleave: true, samples: [0, 1, 2, 3], signal: deadline });
      for (const { offset, lat, lon } of group.pixels) {
        const color = sampleWorldcoverWindow({ raster, window, ...geometry }, lat, lon);
        if (color[3] < 1 - 1e-10) missing++;
        for (let c = 0; c < 3; c++) rgba[offset + c] = color[3] > 0
          ? Math.round(255 * srgbEncodeLinear(color[c] / color[3])) : 0;
        rgba[offset + 3] = Math.round(255 * color[3]);
      }
      provenance.push({ id: group.address.id, url: group.address.url, window, ...source.stats() });
    } finally { await source.close(); }
  }
  const bytes = PNG.sync.write({ data: rgba, width: EDGE, height: EDGE }, { colorType: 6 });
  const file = `tiles/${zoom}/${tile.x}/${tile.y}.png`;
  const receipt = { version: 1, recipe: RECIPE, status: 'complete-tile', tile,
    file, bytes: bytes.length, sha256: sha(bytes), rgbaSha256: sha(rgba), nodataPixels: missing, source: WORLDCOVER_SOURCE,
    provenance, limitations: ['Not whole-planet completion or runtime integration',
      'Source-edge half-texel clamp; no cross-degree halo yet', 'Processed reflectance is not calibrated PBR albedo'] };
  deadline.throwIfAborted();
  await immutable(join(root, file), bytes);
  const receiptPath = join(root, 'tiles', `${zoom}`, `${tile.x}`, `${tile.y}.json`);
  // Transfer counts change on resume; immutable identity excludes that telemetry.
  let previous;
  try { previous = JSON.parse(await readFile(receiptPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous && (previous.sha256 !== receipt.sha256 || previous.recipe !== RECIPE
    || previous.rgbaSha256 && previous.rgbaSha256 !== receipt.rgbaSha256
    || JSON.stringify(previous.tile) !== JSON.stringify(tile))) throw Error('WorldCover receipt generation mismatch');
  if (!previous) {
    await writeFile(receiptPath + '.tmp', JSON.stringify(receipt, null, 2) + '\n');
    await rename(receiptPath + '.tmp', receiptPath);
  }
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [latitude, longitude, zoom = '12'] = process.argv.slice(2);
  if (latitude == null || longitude == null) throw Error('Usage: node tools/cook-worldcover-tile.mjs <latitude> <longitude> [zoom]');
  const receipt = await cookWorldcoverTile({ latitude: Number(latitude), longitude: Number(longitude), zoom: Number(zoom) });
  console.log(JSON.stringify(receipt, null, 2));
}
