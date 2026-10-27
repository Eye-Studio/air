import { worldcoverOutputTileAt } from './worldcover-source.mjs';

/** Geographic demand, independent of any finite prepared catalog or host IO. */
export function planDetailImageryDemand({ latitude, longitude, height, footprintBounds, maximumZoom = 14 } = {}) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw TypeError('Finite geographic coordinates required');
  if (latitude < -90 || latitude > 90) throw RangeError('Latitude outside planet');
  if (!Number.isFinite(height) || height < 0 || height > 20000) return null;
  if (!Number.isInteger(maximumZoom) || maximumZoom < 8 || maximumZoom > 14) throw RangeError('Detail demand zoom');
  const maxZoom = Math.min(maximumZoom, height <= 1000 ? 14 : height <= 3000 ? 13 : height <= 7000 ? 12 : 11);
  let bounds = footprintBounds;
  if (!bounds) bounds = worldcoverOutputTileAt(latitude, longitude, maxZoom).bounds;
  const { latMin, latMax, lonMin, lonMax } = bounds;
  if (![latMin, latMax, lonMin, lonMax].every(Number.isFinite)) throw TypeError('Finite footprint required');
  if (!(latMin < latMax) || latMin < -90 || latMax > 90
    || !(lonMin < lonMax) || lonMax - lonMin > 360) throw RangeError('Invalid geographic footprint');
  if (latMin < -60 || latMax > 83) return null;
  const west = ((lonMin % 360) + 540) % 360 - 180;
  const east = west + (lonMax - lonMin);
  for (let zoom = maxZoom; zoom >= 8; zoom--) {
    const rows = 2 ** zoom, cols = rows * 2, step = 180 / rows;
    const x0 = Math.floor((west + 180) / step), x1 = Math.ceil((east + 180) / step) - 1;
    const y0 = Math.floor((90 - latMax) / step), y1 = Math.ceil((90 - latMin) / step) - 1;
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 8) continue;
    const tiles = [], seen = new Set();
    let covered = true;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const canonicalX = ((x % cols) + cols) % cols;
      const lat = 90 - (y + .5) * step, lon = -180 + (canonicalX + .5) * step;
      const tile = worldcoverOutputTileAt(lat, lon, zoom);
      if (tile.bounds.latMin < -60 || tile.bounds.latMax > 83) covered = false;
      if (!seen.has(tile.key)) {
        seen.add(tile.key); tiles.push({ tile, latitude: lat, longitude: lon, zoom });
      }
    }
    if (!covered) return null;
    tiles.sort((a, b) => a.tile.y - b.tile.y || a.tile.x - b.tile.x);
    return { key: `worldcover-demand/${tiles.map(item => item.tile.key).join(';')}`, zoom, tiles };
  }
  return null;
}
