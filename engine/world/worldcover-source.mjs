// Pure source addressing and pixel conversion; no network, TIFF, or host IO.
export const WORLDCOVER_SOURCE = Object.freeze({
  year: 2021,
  version: 'v200',
  projection: 'EPSG:4326',
  sourceResolutionMeters: 10,
  pixelSizeDegrees: 1 / 12000,
  baseUrl: 'https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021',
  bands: Object.freeze(['B02', 'B03', 'B04', 'B08']),
  bandNames: Object.freeze(['blue', 'green', 'red', 'nir']),
  sampleType: 'uint16',
  scale: 0.0001,
  offset: 0,
  nodata: 0,
  nominalRawRange: Object.freeze([0, 10000]),
  latitudeCoverage: Object.freeze([-60, 83]),
  license: 'CC-BY-4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  attribution: '\u00a9 ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium',
  citationUrl: 'https://doi.org/10.5281/zenodo.7254221',
  documentation: Object.freeze([
    'https://esa-worldcover.org/en/data-access',
    'https://remotesensing.vito.be/news/simplify-your-processing-worldcover-annual-composites',
  ]),
  recipe: Object.freeze({
    id: 'worldcover2021-bgrnir-reflectance-srgb-v1',
    gain: 1,
    white: 1,
    rgbBandIndices: Object.freeze([2, 1, 0]),
    alpha: 'all-rgb-zero-transparent',
    display: 'clamp-linear-0-1-then-iec-srgb-round-uint8',
  }),
});

/**
 * Degrees, latitude first. Bounds are half-open, anchored at the southwest
 * integer corner. Longitude wraps to [-180, 180); poles are not covered.
 * This constructs an address, not a guarantee that an object exists there.
 */
export function worldcoverTileAt(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)
      || lat < -60 || lat >= 83) return null;
  // Reduce before shifting to avoid overflow and preserve small signed values.
  let longitude = lon % 360;
  if (longitude < -180) longitude += 360;
  if (longitude >= 180) longitude -= 360;
  const south = Math.floor(lat) || 0;
  const west = Math.floor(longitude) || 0;
  const row = `${south < 0 ? 'S' : 'N'}${String(Math.abs(south)).padStart(2, '0')}`;
  const column = `${west < 0 ? 'W' : 'E'}${String(Math.abs(west)).padStart(3, '0')}`;
  const id = `${row}${column}`;
  return {
    id,
    south,
    west,
    bounds: { west, south, east: west + 1, north: south + 1 },
    url: `${WORLDCOVER_SOURCE.baseUrl}/${row}/ESA_WorldCover_10m_2021_v200_${id}_S2RGBNIR.tif`,
  };
}

/**
 * General 512x512 output tiles in a 2:1 equirectangular pyramid, north-first.
 * Not source coverage or an existence guarantee: polar output addresses are
 * valid even though worldcoverTileAt returns null there. Exact interior edges
 * select the east/south tile; exact poles clamp to the first/last row.
 * Invalid coordinate types/nonfinite values throw TypeError; out-of-range
 * latitude or noninteger/out-of-range zoom throws RangeError.
 */
export function worldcoverOutputTileAt(lat, lon, zoom = 12) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(zoom)) {
    throw new TypeError('Latitude, longitude, and zoom must be finite numbers');
  }
  if (lat < -90 || lat > 90) throw new RangeError('Latitude must be in [-90, 90]');
  if (!Number.isInteger(zoom) || zoom < 8 || zoom > 14) {
    throw new RangeError('Output zoom must be an integer in [8, 14]');
  }
  let longitude = lon % 360;
  if (longitude < -180) longitude += 360;
  if (longitude >= 180) longitude -= 360;
  const rows = 2 ** zoom;
  const step = 180 / rows;
  const x = Math.min(rows * 2 - 1, Math.floor((longitude + 180) / step));
  const y = Math.min(rows - 1, Math.floor((90 - lat) / step));
  return {
    key: `imagery/${zoom}/${x}/${y}`,
    zoom,
    x,
    y,
    bounds: {
      latMin: 90 - (y + 1) * step,
      latMax: 90 - y * step,
      lonMin: -180 + x * step,
      lonMax: -180 + (x + 1) * step,
    },
  };
}

function validatePixel(raw) {
  if (raw == null || raw.length !== 4) {
    throw new TypeError('Expected four uint16 samples in B02, B03, B04, B08 order');
  }
  for (let i = 0; i < 4; i++) {
    if (!Number.isInteger(raw[i]) || raw[i] < 0 || raw[i] > 65535) {
      throw new RangeError('WorldCover samples must be uint16 integers');
    }
  }
}

/**
 * Raw B02/B03/B04/B08 -> linear [red, green, blue, alpha], gain=1.
 * Preserve scaled reflectance, including values above 1; no sRGB decoding.
 * These processed annual composites are NOT physically calibrated PBR albedo.
 * All-zero visible bands mean nodata even if NIR is nonzero; partial zeros
 * remain valid. Validate all four samples before applying this nodata policy.
 */
export function worldcoverPixelToLinearRgba(raw) {
  validatePixel(raw);
  const alpha = raw[0] === 0 && raw[1] === 0 && raw[2] === 0 ? 0 : 1;
  return [raw[2] * WORLDCOVER_SOURCE.scale, raw[1] * WORLDCOVER_SOURCE.scale,
    raw[0] * WORLDCOVER_SOURCE.scale, alpha];
}

/** IEC sRGB encoding of nonnegative linear light; saturate only for display. */
export function srgbEncodeLinear(value) {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError('Linear light must be finite and nonnegative');
  }
  const x = Math.min(value, 1);
  return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
}

/** Cook one display pixel to RGBA8; pinned recipe above, no hidden exposure. */
export function worldcoverPixelToSrgbRgba(raw) {
  const [r, g, b, a] = worldcoverPixelToLinearRgba(raw);
  return [Math.round(255 * srgbEncodeLinear(r)),
    Math.round(255 * srgbEncodeLinear(g)),
    Math.round(255 * srgbEncodeLinear(b)), a * 255];
}
