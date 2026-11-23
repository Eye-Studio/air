import { imageryTileAt } from './planet-surface-source.mjs';

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

function wrapLongitude(longitude) {
  return ((longitude % 360 + 540) % 360) - 180;
}

/** True when pose stays inside a prior window's geographic span (lon wrap-safe). */
export function imageryWindowCovers(bounds, latitude, longitude) {
  if (!bounds || typeof bounds !== 'object') return false;
  finite(latitude, 'latitude');
  finite(longitude, 'longitude');
  finite(bounds.latMin, 'bounds.latMin');
  finite(bounds.latMax, 'bounds.latMax');
  finite(bounds.lonMin, 'bounds.lonMin');
  finite(bounds.lonMax, 'bounds.lonMax');
  if (latitude < bounds.latMin || latitude > bounds.latMax) return false;
  const width = bounds.lonMax - bounds.lonMin;
  if (!(width > 0) || width > 360) return false;
  const lon = wrapLongitude(longitude);
  const delta = ((lon - bounds.lonMin) % 360 + 360) % 360;
  return delta <= width + 1e-9;
}

function retainableWindow(previous, zoom) {
  return !!previous
    && typeof previous === 'object'
    && previous.zoom === zoom
    && typeof previous.key === 'string'
    && previous.key.startsWith('imagery-window/')
    && previous.bounds;
}

/** Pure photographic residency plan; hosts own loading and atlas allocation.
 * Optional previous retains the same window only when zoom/LOD matches and the
 * pose still has verified coverage inside that window's geographic bounds.
 * Real moves outside coverage, LOD changes, and missing previous switch immediately.
 */
export function imageryWindowAt(latitude, longitude, zoom, previous = null) {
  finite(latitude, 'latitude');
  finite(longitude, 'longitude');
  finite(zoom, 'zoom');
  if (latitude < -90 || latitude > 90) {
    throw new RangeError('latitude must be in [-90, 90]');
  }
  if (!Number.isInteger(zoom) || zoom < 1 || zoom > 7) {
    throw new RangeError('zoom must be an integer in [1, 7]');
  }

  const wrappedLon = wrapLongitude(longitude);
  if (retainableWindow(previous, zoom)
    && imageryWindowCovers(previous.bounds, latitude, wrappedLon)) {
    return previous;
  }

  const rows = 2 ** zoom;
  const cols = 2 * rows;
  const step = 180 / rows;
  const col = (wrappedLon + 180) / step;
  const x0 = ((Math.floor(col - 0.5) % cols) + cols) % cols;
  const y0 = Math.max(0, Math.min(rows - 2,
    Math.floor((90 - latitude) / step - 0.5)));
  const lonMin = -180 + x0 * step;
  const latMax = 90 - y0 * step;
  const tiles = [];
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 2; x++) {
      tiles.push(Object.freeze({
        tile: imageryTileAt(latMax - (y + 0.5) * step,
          lonMin + (x + 0.5) * step, zoom),
        offsetX: x * 512,
        offsetY: y * 512,
      }));
    }
  }

  return Object.freeze({
    key: `imagery-window/${zoom}/${x0}/${y0}`,
    zoom,
    width: 1024,
    height: 1024,
    bounds: Object.freeze({ latMin: latMax - 2 * step, latMax,
      lonMin, lonMax: lonMin + 2 * step }),
    tiles: Object.freeze(tiles),
  });
}
