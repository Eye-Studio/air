// Shared geographic addressing only: hosts own IO, decoding and residency.
const MERCATOR_LIMIT = 85.05112878;
const IMAGERY_ENDPOINT = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi';
const TERRAIN_ENDPOINT = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';

export const SOURCE_METADATA = Object.freeze({
  imagery: Object.freeze({
    id: 'nasa-blue-marble',
    kind: 'imagery',
    attribution: 'NASA Earth Observatory / NASA GIBS, Blue Marble Next Generation',
    attributionUrl: 'https://visibleearth.nasa.gov/collection/1484/blue-marble',
    licenseUrl: 'https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs/faq',
    license: 'NASA imagery usage guidelines apply; retain NASA attribution.',
    projection: 'EPSG:4326',
    tileSize: 512,
    minZoom: 0,
    maxZoom: 8,
    sourceResolutionMeters: 500,
    coverage: 'Global, including both poles; equirectangular 2:1 grid, north-first rows.',
    limitations: 'Optical color mosaic, not numerical elevation or live photography. Higher zoom does not create finer source detail. Hosted availability and throughput are not guaranteed.',
  }),
  terrain: Object.freeze({
    id: 'nextzen-terrarium',
    kind: 'elevation',
    attribution: 'Nextzen / Tilezen Terrain Tiles and their regional elevation providers',
    attributionUrl: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
    licenseUrl: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
    license: 'Mixed regional source licenses; preserve provider-specific attribution and terms.',
    projection: 'EPSG:3857',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 15,
    sourceResolutionMeters: null,
    encoding: 'Terrarium: heightMeters = R * 256 + G + B / 256 - 32768',
    colorSpace: 'numeric (not sRGB)',
    coverage: 'Web Mercator only: latitude within +/-85.05112878 degrees; no polar DEM.',
    limitations: 'Source resolution, accuracy and vertical datum vary regionally. Tile pixel spacing is not survey resolution. Decode numeric heights before geometry/physics use; not optical imagery or a reconciled GPS ellipsoidal datum.',
  }),
});

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
}

function integer(value, min, max, name) {
  finite(value, name);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

function coordinates(lat, lon) {
  finite(lat, 'latitude');
  finite(lon, 'longitude');
  if (lat < -90 || lat > 90) throw new RangeError('latitude must be in [-90, 90]');
  // Reduce before adding 180, so large finite longitudes cannot overflow.
  return ((lon % 360 + 540) % 360) - 180;
}

function keyFor(kind, zoom, x, y) {
  return `${kind}/${zoom}/${x}/${y}`;
}

function tileRecord(kind, zoom, x, y, bounds) {
  return Object.freeze({ zoom, x, y, key: keyFor(kind, zoom, x, y),
    bounds: Object.freeze(bounds) });
}

function imageryBounds(zoom, x, y) {
  const step = 180 / 2 ** zoom;
  return { latMin: 90 - (y + 1) * step, latMax: 90 - y * step,
    lonMin: -180 + x * step, lonMax: -180 + (x + 1) * step };
}

/** Degrees, longitude wraps to [-180, 180); exact poles select edge rows. */
export function imageryTileAt(lat, lon, zoom) {
  const wrapped = coordinates(lat, lon);
  integer(zoom, 0, 8, 'zoom');
  const rows = 2 ** zoom;
  const step = 180 / rows;
  const x = Math.min(rows * 2 - 1, Math.floor((wrapped + 180) / step));
  const y = Math.min(rows - 1, Math.floor((90 - lat) / step));
  return tileRecord('imagery', zoom, x, y, imageryBounds(zoom, x, y));
}

function validateTile(tile, kind, maxZoom, columnFactor) {
  if (tile === null || typeof tile !== 'object' || Array.isArray(tile)) {
    throw new TypeError('tile must be an object with zoom, x and y');
  }
  const { zoom, x, y } = tile;
  integer(zoom, 0, maxZoom, 'zoom');
  const rows = 2 ** zoom;
  integer(x, 0, rows * columnFactor - 1, 'x');
  integer(y, 0, rows - 1, 'y');
  if ('key' in tile && tile.key !== keyFor(kind, zoom, x, y)) {
    throw new RangeError(`tile key must match ${kind} indices`);
  }
  return { zoom, x, y };
}

/** WMS 1.1.1 EPSG:4326 uses longitude, latitude BBOX axis order. */
export function imageryTileUrl(tile) {
  const { zoom, x, y } = validateTile(tile, 'imagery', 8, 2);
  const { lonMin, latMin, lonMax, latMax } = imageryBounds(zoom, x, y);
  return `${IMAGERY_ENDPOINT}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap`
    + '&LAYERS=BlueMarble_NextGeneration&STYLES=&SRS=EPSG:4326'
    + '&FORMAT=image/jpeg&WIDTH=512&HEIGHT=512'
    + `&BBOX=${lonMin},${latMin},${lonMax},${latMax}`;
}

export const IMAGERY_ZOOM_HEIGHT_SCALE_M = 20_000_000;
export const IMAGERY_ZOOM_HEIGHT_FLOOR_M = 1_000;

export function imageryZoomForHeight(heightMeters) {
  finite(heightMeters, 'heightMeters');
  return Math.max(0, Math.min(7,
    Math.floor(Math.log2(IMAGERY_ZOOM_HEIGHT_SCALE_M / Math.max(heightMeters, IMAGERY_ZOOM_HEIGHT_FLOOR_M)))));
}

/** XYZ Web Mercator; valid geographic coordinates outside coverage return null. */
export function terrainTileAt(lat, lon, zoom = 14) {
  const wrapped = coordinates(lat, lon);
  integer(zoom, 0, 15, 'zoom');
  if (Math.abs(lat) > MERCATOR_LIMIT) return null;
  const count = 2 ** zoom;
  const x = Math.min(count - 1, Math.floor((wrapped + 180) / 360 * count));
  const mercator = Math.asinh(Math.tan(lat * Math.PI / 180));
  const y = Math.max(0, Math.min(count - 1,
    Math.floor((1 - mercator / Math.PI) / 2 * count)));
  const latitudeAtRow = row => Math.atan(Math.sinh(Math.PI * (1 - 2 * row / count))) * 180 / Math.PI;
  return tileRecord('terrain', zoom, x, y, {
    latMin: latitudeAtRow(y + 1), latMax: latitudeAtRow(y),
    lonMin: x / count * 360 - 180, lonMax: (x + 1) / count * 360 - 180,
  });
}

export function terrainTileUrl(tile) {
  const { zoom, x, y } = validateTile(tile, 'terrain', 15, 1);
  return `${TERRAIN_ENDPOINT}/${zoom}/${x}/${y}.png`;
}
