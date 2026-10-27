/** Pure source preference; hosts own readiness, nodata fallback and delivered grids. */
const WORLDCOVER = Object.freeze({
  id: 'worldcover-annual-v2',
  label: 'ESA WorldCover annual composite',
  baseUrl: '/world-data/imagery-detail/worldcover-annual-v2',
  minZoom: 8,
  maxZoom: 14,
  sourceResolutionMeters: 10,
  latitudeCoverage: Object.freeze([-60, 83]),
  coverage: 'Latitude [-60, 83); individual assets may contain nodata.',
  attribution: '\u00a9 ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium',
});

export const SWISSIMAGE = Object.freeze({
  id: 'swissimage-v1',
  label: 'SWISSIMAGE',
  baseUrl: '/world-data/imagery-detail/swissimage-v1',
  minZoom: 12,
  maxZoom: 18,
  sourceResolutionMeters: 0.1,
  acquisitionResolutionMeters: Object.freeze([0.1, 0.25]),
  candidateBounds: Object.freeze({ lonMin: 5.8, lonMax: 10.6, latMin: 45.7, latMax: 47.9 }),
  coverage: 'Discovery-admission candidate only; bbox does not establish actual data coverage.',
  attribution: 'Federal Office of Topography swisstopo',
  thirdPartyNotice: 'Centers of 20 large lakes can include Planet material; preserve product-specific attribution.',
});

/**
 * metresPerPixel is the requested ground footprint, not source or output resolution.
 * Source resolution is nominal; selection guarantees neither data nor delivered detail.
 * null retains the global NASA parent, including poles. Invalid inputs throw.
 */
export function selectImageryProvider({ latitude, longitude, metresPerPixel } = {}) {
  for (const value of [latitude, longitude, metresPerPixel]) {
    if (!Number.isFinite(value)) throw new TypeError('Finite numeric imagery coordinates and footprint required');
  }
  if (latitude < -90 || latitude > 90) throw new RangeError('Latitude outside planet');
  if (metresPerPixel <= 0) throw new RangeError('Positive imagery footprint required');
  // Reduce first, then shift only if necessary: no huge-value overflow or tiny-value loss.
  let lon = longitude % 360;
  if (lon < -180) lon += 360;
  if (lon >= 180) lon -= 360;
  const bounds = SWISSIMAGE.candidateBounds;
  if (metresPerPixel < 8 && latitude >= bounds.latMin && latitude <= bounds.latMax
      && lon >= bounds.lonMin && lon <= bounds.lonMax) return SWISSIMAGE;
  return latitude >= -60 && latitude < 83 ? WORLDCOVER : null;
}
