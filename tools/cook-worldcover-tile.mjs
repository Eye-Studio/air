import { GeoTIFF } from 'geotiff';
import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openVerifiedCogSource } from './verified-cog-source.mjs';
import { writeImmutableAsset } from './immutable-asset.mjs';
import { WORLDCOVER_SOURCE, worldcoverTileAt, worldcoverOutputTileAt,
  worldcoverPixelToLinearRgba, srgbEncodeLinear } from '../engine/world/worldcover-source.mjs';

const EDGE = 512;
export const RECIPE = 'worldcover2021-erp-rgbnir-bilinear-linear-srgb-alpha-png-v2';
export const ANNUAL_RECIPE = 'worldcover2021-2020-erp-rgbnir-overview-linear-srgb-alpha-png-v3';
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

/** Physical TIFF order is authoritative, not the collection's wavelength list. */
export async function validateWorldcoverBands(image) {
  const metadata = await image.getGDALMetadata();
  const bands = metadata?.bands;
  if (typeof bands !== 'string' || bands.replace(/\s+/g, '').toLowerCase()
    !== 'band1:b04(red),band2:b03(green),band3:b02(blue),band4:b08(infrared)') {
    throw Error('WorldCover GDAL bands metadata missing or physical order mismatch');
  }
}

/** Linear reflectance sampling at geographic texel centers; clamp at source tile edges. */
export function sampleWorldcoverWindow({ raster, window, origin, resolution,
  sourceWidth = 12000, sourceHeight = 12000 }, latitude, longitude) {
  const width = window[2] - window[0], height = window[3] - window[1];
  if (!(raster instanceof Uint16Array) || raster.length !== width * height * 4)
    throw Error('WorldCover decoded window');
  const gx = Math.max(0, Math.min(sourceWidth - 1, (longitude - origin[0]) / resolution[0] - .5));
  const gy = Math.max(0, Math.min(sourceHeight - 1, (latitude - origin[1]) / resolution[1] - .5));
  const x = Math.floor(gx), y = Math.floor(gy), fx = gx - x, fy = gy - y;
  const output = [0, 0, 0, 0];
  for (const [dx, dy, weight] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)],
    [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
    if (!weight) continue;
    const sx = Math.min(sourceWidth - 1, x + dx) - window[0], sy = Math.min(sourceHeight - 1, y + dy) - window[1];
    if (sx < 0 || sx >= width || sy < 0 || sy >= height) throw Error('WorldCover sampler outside decoded halo');
    const offset = (sy * width + sx) * 4;
    const pixel = worldcoverPixelToLinearRgba(raster.subarray(offset, offset + 4));
    for (let c = 0; c < 3; c++) output[c] += pixel[c] * pixel[3] * weight;
    output[3] += pixel[3] * weight;
  }
  return output;
}

export function selectWorldcoverOverview(sizes, texelDegrees) {
  if (!Number.isFinite(texelDegrees) || texelDegrees <= 0 || !Array.isArray(sizes) || !sizes.length)
    throw Error('WorldCover overview request');
  let selected = 0, previous = 12001;
  for (let i = 0; i < sizes.length; i++) {
    const { width, height } = sizes[i];
    if (!Number.isInteger(width) || width !== height || width < 1 || width >= previous
      || 12000 % width !== 0) throw Error('WorldCover overview geometry');
    previous = width;
    if (1 / width <= texelDegrees * (1 + 1e-10)) selected = i;
  }
  return selected;
}

export function fillWorldcoverNodata(primary, alternate) {
  const remaining = 1 - primary[3];
  return [primary[0] + alternate[0] * remaining, primary[1] + alternate[1] * remaining,
    primary[2] + alternate[2] * remaining, primary[3] + alternate[3] * remaining];
}

async function readWorldcoverCrop(group, { sourceRoot, texelDegrees, year, deadline, fetchPort, overviews }) {
  const address = group.address;
  const url = year === 2021 ? address.url : address.url.replace('/2021/', '/2020/').replace('_2021_v200_', '_2020_v100_');
  const source = await openVerifiedCogSource({ url,
    directory: join(sourceRoot, ...(year === 2021 ? [] : ['2020']), address.id), signal: deadline, fetch: fetchPort });
  try {
    const tiff = await GeoTIFF.fromSource(source, { cache: true }, deadline);
    const base = await tiff.getImage(); validateWorldcoverImage(base, address);
    await validateWorldcoverBands(base);
    const images = [base];
    if (overviews) for (let i = 1, count = await tiff.getImageCount(); i < count; i++) images.push(await tiff.getImage(i));
    const level = selectWorldcoverOverview(images.map(image => ({ width: image.getWidth(), height: image.getHeight() })), texelDegrees);
    const image = images[level], sourceWidth = image.getWidth(), sourceHeight = image.getHeight();
    const origin = base.getOrigin(), resolution = image.getResolution(base);
    if (image.getSamplesPerPixel() !== 4 || [0, 1, 2, 3].some(i => image.getBitsPerSample(i) !== 16 || image.getSampleFormat(i) !== 1)
      || Math.abs(resolution[0] - 1 / sourceWidth) > 1e-15 || Math.abs(resolution[1] + 1 / sourceHeight) > 1e-15)
      throw Error('WorldCover overview format/resolution');
    let minX = sourceWidth, minY = sourceHeight, maxX = 0, maxY = 0;
    for (const { lat, lon } of group.pixels) {
      const x = Math.max(0, Math.min(sourceWidth - 1, (lon - origin[0]) / resolution[0] - .5));
      const y = Math.max(0, Math.min(sourceHeight - 1, (lat - origin[1]) / resolution[1] - .5));
      minX = Math.min(minX, Math.floor(x)); minY = Math.min(minY, Math.floor(y));
      maxX = Math.max(maxX, Math.min(sourceWidth, Math.floor(x) + 2));
      maxY = Math.max(maxY, Math.min(sourceHeight, Math.floor(y) + 2));
    }
    const window = [minX, minY, maxX, maxY];
    if ((maxX - minX) * (maxY - minY) > 1200000) throw Error('WorldCover decoded pixel budget');
    const raster = await image.readRasters({ window, interleave: true, samples: [0, 1, 2, 3], signal: deadline });
    return { raster, window, origin, resolution, sourceWidth, sourceHeight,
      provenance: { id: address.id, year, url, overview: level, window, ...source.stats() } };
  } finally { await source.close(); }
}

async function immutable(path, bytes) {
  await writeImmutableAsset(path, bytes);
}

export async function cookWorldcoverTile({ latitude, longitude, zoom = 12,
  root = 'assets/world/imagery/esa-worldcover-2021', signal,
  sourceRoot, annualFallback = false, fetch: fetchPort = globalThis.fetch } = {}) {
  if (!Number.isInteger(zoom) || zoom < (annualFallback ? 8 : 11) || zoom > 14) throw RangeError('WorldCover cook zoom');
  const tile = worldcoverOutputTileAt(latitude, longitude, zoom);
  root = resolve(root);
  sourceRoot = resolve(sourceRoot || join(root, 'source'));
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
      group = { address, pixels: [] };
      sources.set(address.id, group);
    }
    group.pixels.push({ offset: (row * EDGE + col) * 4, lat, lon });
  }
  const rgba = new Uint8Array(EDGE * EDGE * 4), provenance = [];
  let missing = 0;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(180000)].filter(Boolean));
  for (const group of sources.values()) {
    deadline.throwIfAborted();
    const options = { sourceRoot, texelDegrees: (latMax - latMin) / EDGE,
      deadline, fetchPort, overviews: annualFallback };
    const primary = await readWorldcoverCrop(group, { ...options, year: 2021 });
    let alternate;
    if (annualFallback && group.pixels.some(({ lat, lon }) => sampleWorldcoverWindow(primary, lat, lon)[3] < 1 - 1e-10))
      alternate = await readWorldcoverCrop(group, { ...options, year: 2020 });
    for (const { offset, lat, lon } of group.pixels) {
        let color = sampleWorldcoverWindow(primary, lat, lon);
        if (alternate && color[3] < 1 - 1e-10) color = fillWorldcoverNodata(color, sampleWorldcoverWindow(alternate, lat, lon));
        if (color[3] < 1 - 1e-10) missing++;
        for (let c = 0; c < 3; c++) rgba[offset + c] = color[3] > 0
          ? Math.round(255 * srgbEncodeLinear(color[c] / color[3])) : 0;
        rgba[offset + 3] = Math.round(255 * color[3]);
    }
    provenance.push(primary.provenance);
    if (alternate) provenance.push(alternate.provenance);
  }
  const bytes = PNG.sync.write({ data: rgba, width: EDGE, height: EDGE }, { colorType: 6 });
  const file = `tiles/${zoom}/${tile.x}/${tile.y}.png`;
  const recipe = annualFallback ? ANNUAL_RECIPE : RECIPE;
  const receipt = { version: 1, recipe, status: 'complete-tile', tile,
    file, bytes: bytes.length, sha256: sha(bytes), rgbaSha256: sha(rgba), nodataPixels: missing,
    source: annualFallback ? { ...WORLDCOVER_SOURCE, years: [2021, 2020],
      attribution: 'ESA WorldCover project 2020/2021 / Contains modified Copernicus Sentinel data (2020/2021) processed by ESA WorldCover consortium' } : WORLDCOVER_SOURCE,
    provenance, limitations: ['Not whole-planet completion or runtime integration',
      'Source-edge half-texel clamp; no cross-degree halo yet', 'Processed reflectance is not calibrated PBR albedo'] };
  deadline.throwIfAborted();
  await immutable(join(root, file), bytes);
  const receiptPath = join(root, 'tiles', `${zoom}`, `${tile.x}`, `${tile.y}.json`);
  // Transfer counts change on resume; immutable identity excludes that telemetry.
  let previous;
  try { previous = JSON.parse(await readFile(receiptPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous && (previous.sha256 !== receipt.sha256 || previous.recipe !== recipe
    || previous.rgbaSha256 && previous.rgbaSha256 !== receipt.rgbaSha256
    || JSON.stringify(previous.tile) !== JSON.stringify(tile))) throw Error('WorldCover receipt generation mismatch');
  if (!previous) {
    await writeImmutableAsset(receiptPath, Buffer.from(JSON.stringify(receipt, null, 2) + '\n'));
  }
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [latitude, longitude, zoom = '12'] = process.argv.slice(2);
  if (latitude == null || longitude == null) throw Error('Usage: node tools/cook-worldcover-tile.mjs <latitude> <longitude> [zoom]');
  const receipt = await cookWorldcoverTile({ latitude: Number(latitude), longitude: Number(longitude), zoom: Number(zoom) });
  console.log(JSON.stringify(receipt, null, 2));
}
