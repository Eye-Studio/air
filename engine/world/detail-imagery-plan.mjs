/** Shared pure planet-detail residency planner; no IO, DOM, or host deps. */

import { planetImageryTileAt } from './planet-imagery-grid.mjs';

const MAX_CATALOG = 64;
const MAX_LAYERS = 8;
const ATLAS = 1024;

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

function wrapLon(lon) {
  return ((lon % 360) + 540) % 360 - 180;
}

function mod(value, divisor) {
  return ((value % divisor) + divisor) % divisor;
}

function unwrapLon(lon, center) {
  let x = lon - center;
  x = ((x + 180) % 360 + 360) % 360 - 180;
  return center + x;
}

function lonCenter(bounds) {
  return 0.5 * (bounds.lonMin + bounds.lonMax);
}

function containsPoint(bounds, lat, lon) {
  if (!(lat >= bounds.latMin && lat <= bounds.latMax)) return false;
  const lonU = unwrapLon(lon, lonCenter(bounds));
  return lonU >= bounds.lonMin && lonU <= bounds.lonMax;
}

function normalizedLonSpan(bounds, center) {
  const lo = unwrapLon(bounds.lonMin, center);
  let hi = unwrapLon(bounds.lonMax, center);
  if (hi <= lo) hi += 360;
  const span = bounds.lonMax - bounds.lonMin;
  if (span > 0 && hi - lo + 1e-12 < span) hi = lo + span;
  return { lo, hi };
}

function coversBounds(window, footprint) {
  if (!(window.latMin <= footprint.latMin && window.latMax >= footprint.latMax)) {
    return false;
  }
  const center = lonCenter(window);
  const foot = normalizedLonSpan(footprint, center);
  return window.lonMin <= foot.lo && window.lonMax >= foot.hi;
}

function boundsOverlap(window, tileBounds) {
  if (!(window.latMin < tileBounds.latMax && tileBounds.latMin < window.latMax)) {
    return false;
  }
  const center = lonCenter(window);
  const tile = normalizedLonSpan(tileBounds, center);
  return window.lonMin < tile.hi && tile.lo < window.lonMax;
}

function validateFootprint(bounds) {
  if (!bounds || typeof bounds !== 'object') throw new TypeError('footprintBounds');
  const { latMin, latMax, lonMin, lonMax } = bounds;
  finite(latMin, 'footprint latMin');
  finite(latMax, 'footprint latMax');
  finite(lonMin, 'footprint lonMin');
  finite(lonMax, 'footprint lonMax');
  if (!(latMin < latMax) || latMin < -90 || latMax > 90) {
    throw new RangeError('footprint latitude bounds');
  }
  const span = lonMax - lonMin;
  if (!(span > 0) || span > 360) throw new RangeError('footprint longitude span');
  return bounds;
}

function catalogEntries(catalog) {
  if (!catalog || !Array.isArray(catalog.tiles)) {
    throw new TypeError('Detailed imagery catalog tiles');
  }
  if (catalog.tiles.length > MAX_CATALOG) {
    throw new RangeError('Detailed imagery catalog budget');
  }
  return catalog.tiles;
}

function validateCatalog(catalog) {
  const entries = catalogEntries(catalog);
  const prepared = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') throw new TypeError('Detailed imagery entry');
    const tile = planetImageryTileAt(entry.latitude, entry.longitude, entry.zoom);
    if (entry.key !== tile.key) throw new Error('Detailed imagery malformed key');
    const expectedFile = `tiles/${tile.zoom}/${tile.x}/${tile.y}.png`;
    if (entry.file != null && entry.file !== expectedFile) {
      throw new Error('Detailed imagery malformed address');
    }
    prepared.push({ tile, entry });
  }
  return prepared;
}

/** Two-tile extent, quarter-tile center buckets: reuse residency without edge-grid over-coarsening. */
function windowAt(latitude, longitude, zoom) {
  const rows = 2 ** zoom;
  const cols = rows * 2;
  const step = 180 / rows;
  const bucket = step * .25;
  const lon = wrapLon(longitude);
  const x = mod(Math.floor((lon + 180) / bucket), cols * 4);
  const y = Math.min(rows * 4 - 1, Math.max(0, Math.floor((90 - latitude) / bucket)));
  let lonMin = -180 + (x + .5) * bucket - step;
  if (lonMin < -180) lonMin += 360;
  const latMin = Math.max(-90, Math.min(90 - 2 * step, 90 - (y + .5) * bucket - step));
  return {
    zoom,
    x,
    y,
    bounds: {
      latMin,
      latMax: latMin + 2 * step,
      lonMin,
      lonMax: lonMin + 2 * step,
    },
  };
}

function coversInterest(window, view, footprint) {
  if (footprint) return coversBounds(window.bounds, footprint);
  return containsPoint(window.bounds, view.latitude, view.longitude);
}

/** Wrap-safe point coverage for a prior detail window (matches containsPoint). */
export function detailWindowCovers(bounds, latitude, longitude) {
  if (!bounds || typeof bounds !== 'object') return false;
  finite(latitude, 'latitude');
  finite(longitude, 'longitude');
  finite(bounds.latMin, 'bounds.latMin');
  finite(bounds.latMax, 'bounds.latMax');
  finite(bounds.lonMin, 'bounds.lonMin');
  finite(bounds.lonMax, 'bounds.lonMax');
  return containsPoint(bounds, latitude, longitude);
}

/** True when view interest (footprint or camera) stays inside a prior detail plan. */
export function detailPlanCoversView(plan, view) {
  if (!plan?.bounds || !view || typeof view !== 'object') return false;
  finite(view.latitude, 'latitude');
  finite(view.longitude, 'longitude');
  const footprint = view.footprintBounds == null ? null : validateFootprint(view.footprintBounds);
  return coversInterest(plan, view, footprint);
}

function detailSourceIdentity(plan) {
  if (!plan || typeof plan !== 'object') return '';
  if (plan.source?.id) return String(plan.source.id);
  if (plan.source?.label) return String(plan.source.label);
  if (plan.regional) return 'regional';
  if (plan.streamed) return 'streamed';
  return 'prepared';
}

function detailBlocksImprovement(previous, fresh) {
  if (!fresh) return false;
  if (previous.blocked && !fresh.blocked) return true;
  const prevPartial = previous.blocked || String(previous.key || '').includes('/partial');
  const freshPartial = fresh.blocked || String(fresh.key || '').includes('/partial');
  if (prevPartial && !freshPartial) return true;
  if (!previous.regional && fresh.regional) return true;
  return false;
}

/**
 * Retain a pending/installed detail plan for local jitter only while the prior
 * footprint still covers, parent/source/LOD match, and retention would not block
 * a usable improvement. Returns previous or null (caller uses fresh).
 * Explicit view.allowDetail===false clears retention even when fresh is null;
 * other fresh=null cases (no coverage / temporary planner miss) may still retain.
 */
export function retainPlanetDetailPlan(previous, parentPlan, view, {
  fresh = null, refresh = false, failed = false,
} = {}) {
  if (refresh || failed || !previous || !parentPlan || !view) return null;
  if (view.allowDetail === false) return null;
  if (!previous.bounds || previous.zoom == null || !previous.key) return null;
  if (previous.parentPlan?.key !== parentPlan.key) return null;
  if (!Number.isFinite(view.height) || view.height < 0 || view.height > 20000) return null;
  if (!detailPlanCoversView(previous, view)) return null;
  if (fresh) {
    if (fresh.zoom !== previous.zoom) return null;
    if (detailSourceIdentity(fresh) !== detailSourceIdentity(previous)) return null;
    if (detailBlocksImprovement(previous, fresh)) return null;
  }
  return previous;
}

function collectLayers(prepared, window) {
  const seen = new Set();
  const layers = [];
  for (const item of prepared) {
    // One finer source level still supplies proper2x2 downsampling into this atlas.
    if (item.tile.zoom > window.zoom + 1) continue;
    if (!boundsOverlap(window.bounds, item.tile.bounds)) continue;
    if (seen.has(item.tile.key)) continue;
    seen.add(item.tile.key);
    layers.push(item);
  }
  layers.sort((a, b) => a.tile.zoom - b.tile.zoom
    || a.tile.y - b.tile.y
    || a.tile.x - b.tile.x
    || (a.tile.key < b.tile.key ? -1 : a.tile.key > b.tile.key ? 1 : 0));
  return layers;
}

/**
 * Plan a bounded 1024 ERP detail atlas over prepared geographic photo tiles.
 * Returns null when height is out of range or no admissible prepared coverage.
 * Does not claim whole-world residency.
 */
function planPlanetDetailInternal(parentPlan, view, catalog, preparedCatalog) {
  if (!view || typeof view !== 'object') throw new TypeError('view');
  finite(view.latitude, 'latitude');
  finite(view.longitude, 'longitude');
  if (view.latitude < -90 || view.latitude > 90) {
    throw new RangeError('latitude must be in [-90, 90]');
  }
  if (!Number.isFinite(view.height) || view.height < 0 || view.height > 20000) {
    return null;
  }
  const footprint = view.footprintBounds == null
    ? null
    : validateFootprint(view.footprintBounds);
  const prepared = preparedCatalog?.entries ?? validateCatalog(catalog);
  if (prepared.length === 0) return null;

  const levels = preparedCatalog?.levels ?? [...new Set(prepared.map(item => item.tile.zoom))]
    .sort((a, b) => b - a);

  for (const zoom of levels) {
    const window = windowAt(footprint ? .5 * (footprint.latMin + footprint.latMax) : view.latitude,
      footprint ? .5 * (footprint.lonMin + footprint.lonMax) : view.longitude, zoom);
    if (!coversInterest(window, view, footprint)) continue;
    const tiles = collectLayers(prepared, window);
    if (tiles.length === 0) continue;
    if (tiles.length > MAX_LAYERS) continue;
    return {
      key: `planet-detail-window/${zoom}/${window.x}/${window.y}/${parentPlan.key}`,
      zoom,
      width: ATLAS,
      height: ATLAS,
      bounds: window.bounds,
      tiles,
      parentPlan,
    };
  }
  return null;
}

export function planPlanetDetail(parentPlan, view, catalog, previous = null) {
  const fresh = planPlanetDetailInternal(parentPlan, view, catalog, null);
  return retainPlanetDetailPlan(previous, parentPlan, view, { fresh }) || fresh;
}

/** Prepare an immutable geometry/address snapshot once per catalog generation.
 * Source metadata nested inside entries is not geometry and is not deep-frozen.
 * New catalogs require a new planner; changing view/source readiness is never cached.
 */
export function createPlanetDetailPlanner(catalog) {
  const snapshot = {tiles:catalogEntries(catalog).map(entry =>
    entry && typeof entry === 'object' ? {...entry} : entry)};
  const entries = validateCatalog(snapshot).map(({tile,entry}) => Object.freeze({
    tile:Object.freeze({...tile,bounds:Object.freeze({...tile.bounds})}),
    entry:Object.freeze(entry),
  }));
  const prepared = {entries:Object.freeze(entries),
    levels:Object.freeze([...new Set(entries.map(item=>item.tile.zoom))].sort((a,b)=>b-a))};
  return (parent, view, previous = null) => {
    const fresh = planPlanetDetailInternal(parent, view, null, prepared);
    return retainPlanetDetailPlan(previous, parent, view, { fresh }) || fresh;
  };
}
