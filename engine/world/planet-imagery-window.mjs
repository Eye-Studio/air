import { imageryTileAt } from './planet-surface-source.mjs';

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

/** Pure photographic residency plan; hosts own loading and atlas allocation. */
export function imageryWindowAt(latitude, longitude, zoom) {
  finite(latitude, 'latitude');
  finite(longitude, 'longitude');
  finite(zoom, 'zoom');
  if (latitude < -90 || latitude > 90) {
    throw new RangeError('latitude must be in [-90, 90]');
  }
  if (!Number.isInteger(zoom) || zoom < 1 || zoom > 7) {
    throw new RangeError('zoom must be an integer in [1, 7]');
  }

  const rows = 2 ** zoom;
  const cols = 2 * rows;
  const step = 180 / rows;
  // Reduce first to avoid overflow for large finite longitudes.
  const wrappedLon = ((longitude % 360 + 540) % 360) - 180;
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
