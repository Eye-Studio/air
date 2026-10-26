export const TILE_CELLS = 300;
export const TILE_SIZE = 302;
export const TILE_BYTES = 32 + TILE_SIZE * TILE_SIZE * 4;

const MAGIC = 'AIRTILE1';
const WIDTH = 21600;
const HEIGHT = 10800;

function wrappedLongitude(lon) {
  if (!Number.isFinite(lon)) throw new RangeError('relief tile longitude');
  // Reduce before adding so even the largest finite longitudes remain usable.
  const reduced = lon % 360;
  return reduced < -180 ? reduced + 360 : reduced >= 180 ? reduced - 360 : reduced;
}

function tileKey(x, y) {
  return `relief60/${x}/${y}`;
}

function validateTile(x, y) {
  if (!Number.isInteger(x) || x < 0 || x >= 72
    || !Number.isInteger(y) || y < 0 || y >= 36) throw new RangeError('relief tile indices');
}

function validateHeight(value) {
  if (!Number.isFinite(value) || value < -12000 || value > 10000) {
    throw new RangeError('relief tile elevation');
  }
  return value;
}

export function reliefTileAt(lat, lon) {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new RangeError('relief tile latitude');
  const wrapped = wrappedLongitude(lon);
  const x = Math.max(0, Math.min(71, Math.floor((wrapped + 180) / 5)));
  const y = Math.max(0, Math.min(35, Math.floor((90 - lat) / 5)));
  return Object.freeze({ x, y, key: tileKey(x, y) });
}

/** Fixed ETOPO60s pixel-area tile, including one wrapped/clamped halo pixel. */
export function encodeReliefTile({ x, y, values, northPole, southPole } = {}) {
  validateTile(x, y);
  if (!(Array.isArray(values) || (ArrayBuffer.isView(values) && !(values instanceof DataView)))
    || values.length !== TILE_SIZE * TILE_SIZE) throw new RangeError('relief tile dimensions');
  validateHeight(northPole);
  validateHeight(southPole);
  const bytes = new Uint8Array(TILE_BYTES);
  const view = new DataView(bytes.buffer);
  bytes.set(Array.from(MAGIC, char => char.charCodeAt(0)));
  view.setUint32(8, 1, true);
  view.setUint32(12, x, true);
  view.setUint32(16, y, true);
  view.setFloat32(20, northPole, true);
  view.setFloat32(24, southPole, true);
  for (let i = 0; i < values.length; i++) view.setFloat32(32 + i * 4, validateHeight(values[i]), true);
  return bytes;
}

/** AIRTILE1/version 1 implies EGM2008 (EPSG:3855); other headers are rejected. */
export function decodeReliefTile(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== TILE_BYTES) throw new RangeError('relief tile bytes');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(0, 8)) !== MAGIC
    || view.getUint32(8, true) !== 1 || view.getUint32(28, true) !== 0) {
    throw new RangeError('relief tile header/datum');
  }
  const x = view.getUint32(12, true), y = view.getUint32(16, true);
  validateTile(x, y);
  const northPole = validateHeight(view.getFloat32(20, true));
  const southPole = validateHeight(view.getFloat32(24, true));
  const elevations = new Float32Array(TILE_SIZE * TILE_SIZE);
  for (let i = 0; i < elevations.length; i++) elevations[i] = validateHeight(view.getFloat32(32 + i * 4, true));

  function sampleHeight(lat, lon) {
    const tile = reliefTileAt(lat, lon);
    if (tile.x !== x || tile.y !== y) throw new RangeError('relief tile coordinate outside tile');
    const gx = (wrappedLongitude(lon) + 180) / 360 * WIDTH - .5;
    const rawY = (90 - lat) / 180 * HEIGHT - .5;
    const gy = Math.max(0, Math.min(HEIGHT - 1, rawY));
    const localX = gx - x * TILE_CELLS + 1;
    const localY = gy - y * TILE_CELLS + 1;
    const ix = Math.floor(localX), iy = Math.floor(localY);
    const fx = localX - ix, fy = localY - iy;
    const row = cy => elevations[cy * TILE_SIZE + ix] * (1 - fx)
      + elevations[cy * TILE_SIZE + ix + 1] * fx;
    // Match global-relief's half-cell polar caps, using the global pole headers.
    if (rawY < 0) return northPole + (row(iy) - northPole) * (rawY + .5) * 2;
    if (rawY > HEIGHT - 1) return southPole + (row(iy) - southPole) * (HEIGHT - .5 - rawY) * 2;
    return row(iy) * (1 - fy) + row(iy + 1) * fy;
  }

  return Object.freeze({ x, y, key: tileKey(x, y), verticalDatum: 'EGM2008', verticalCrs: 3855, sampleHeight });
}
