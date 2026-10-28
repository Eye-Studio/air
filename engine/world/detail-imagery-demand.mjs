import { planetImageryTileAt } from './planet-imagery-grid.mjs';

/** Geographic demand, independent of any finite prepared catalog or host IO. */
export function planDetailImageryDemand({ latitude, longitude, height, footprintBounds, provider,
  maximumZoom = provider?.maxZoom ?? 14, maxTiles = 8, metresPerPixel } = {}) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw TypeError('Finite geographic coordinates required');
  if (latitude < -90 || latitude > 90) throw RangeError('Latitude outside planet');
  if (!Number.isFinite(height) || height < 0 || height > 20000) return null;
  const worldcover = !provider || provider.id === 'worldcover-annual-v2';
  const minZoom = provider?.minZoom ?? 8, providerMaxZoom = provider?.maxZoom ?? 14;
  if (!Number.isInteger(minZoom) || !Number.isInteger(providerMaxZoom) || minZoom < 0
    || providerMaxZoom > 20 || minZoom > providerMaxZoom) throw RangeError('Provider demand zoom');
  if (!Number.isInteger(maximumZoom) || maximumZoom < minZoom || maximumZoom > (worldcover ? 14 : 20)) throw RangeError('Detail demand zoom');
  if (!Number.isInteger(maxTiles) || maxTiles < 1 || maxTiles > 8) throw RangeError('Tile budget must be 1..8');
  let maxZoom = Math.min(maximumZoom, providerMaxZoom);
  if (worldcover) maxZoom = Math.min(maxZoom, height <= 1000 ? 14 : height <= 3000 ? 13 : height <= 7000 ? 12 : 11);
  else if (metresPerPixel !== undefined) {
    if (!Number.isFinite(metresPerPixel) || metresPerPixel <= 0) throw RangeError('Positive imagery footprint required');
    // The north-south posting bounds both axes on this spherical 512px grid.
    // Nominal source resolution is not the delivered output resolution.
    const requestedZoom = Math.ceil(Math.log2(Math.PI * 6371000 / (512 * metresPerPixel)));
    maxZoom = Math.min(maxZoom, Math.max(minZoom, requestedZoom));
  }
  const candidate = provider?.candidateBounds;
  let canonicalLon = longitude % 360;
  if (canonicalLon < -180) canonicalLon += 360;
  if (canonicalLon >= 180) canonicalLon -= 360;
  // Candidate bounds admit discovery only, not coverage of tiles or their pixels.
  if (candidate && (latitude < candidate.latMin || latitude > candidate.latMax
    || canonicalLon < candidate.lonMin || canonicalLon > candidate.lonMax)) return null;
  const [coverageMin, coverageMax] = provider?.latitudeCoverage ?? (worldcover ? [-60, 83] : [-90, 90]);
  let bounds = footprintBounds;
  if (!bounds) bounds = planetImageryTileAt(latitude, longitude, maxZoom).bounds;
  const { latMin, latMax, lonMin, lonMax } = bounds;
  if (![latMin, latMax, lonMin, lonMax].every(Number.isFinite)) throw TypeError('Finite footprint required');
  if (!(latMin < latMax) || latMin < -90 || latMax > 90
    || !(lonMin < lonMax) || lonMax - lonMin > 360) throw RangeError('Invalid geographic footprint');
  if (latMin < coverageMin || latMax > coverageMax) return null;
  const west = ((lonMin % 360) + 540) % 360 - 180;
  const east = west + (lonMax - lonMin);
  for (let zoom = maxZoom; zoom >= minZoom; zoom--) {
    const rows = 2 ** zoom, cols = rows * 2, step = 180 / rows;
    const x0 = Math.floor((west + 180) / step), x1 = Math.ceil((east + 180) / step) - 1;
    const y0 = Math.floor((90 - latMax) / step), y1 = Math.ceil((90 - latMin) / step) - 1;
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > maxTiles) continue;
    const tiles = [], seen = new Set();
    let covered = true;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const canonicalX = ((x % cols) + cols) % cols;
      const lat = 90 - (y + .5) * step, lon = -180 + (canonicalX + .5) * step;
      const tile = planetImageryTileAt(lat, lon, zoom);
      if (tile.bounds.latMin < coverageMin || tile.bounds.latMax > coverageMax) covered = false;
      if (!seen.has(tile.key)) {
        seen.add(tile.key); tiles.push({ tile, latitude: lat, longitude: lon, zoom });
      }
    }
    if (!covered) return null;
    tiles.sort((a, b) => a.tile.y - b.tile.y || a.tile.x - b.tile.x);
    return { key: `${worldcover ? 'worldcover' : provider.id}-demand/${tiles.map(item => item.tile.key).join(';')}`, zoom, tiles };
  }
  return null;
}

/** Genuine coarse photographs under fine nodata, sharing the existing eight-layer atlas. */
export function planDetailImageryParents(plan, view) {
  if (!plan || !Array.isArray(plan.tiles) || !Number.isInteger(plan.zoom)
    || plan.zoom < 8 || plan.zoom > 14 || plan.tiles.length > 8) throw TypeError('Photographic parent plan');
  if (plan.zoom === 8 || plan.tiles.length === 8) return [];
  const demand = planDetailImageryDemand({ ...view, footprintBounds: plan.bounds,
    maximumZoom: Math.max(8, plan.zoom - 2), maxTiles: 4 });
  if (!demand || demand.zoom >= plan.zoom) return [];
  const existing = new Set(plan.tiles.map(item => item.tile.key));
  const missing = demand.tiles.filter(item => !existing.has(item.tile.key));
  return plan.tiles.length + missing.length <= 8 ? missing : [];
}
