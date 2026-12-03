import { imageryZoomForHeight } from './planet-surface-source.mjs';

const EPS = 1e-6;

/** Log₂ footprint ratio band aligned with RHI terminal promote (≥0.999) / cancel (≤0.0001). */
export const BMNG_POSTING_DEADBAND_LOG2 = 0.0011;

function finitePositive(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !(value > 0)) {
    throw new TypeError(`${name} must be a finite positive number`);
  }
}

/** Equatorial metres represented by one 512px BMNG ERP texel (matches RHI `reversibleCrossLevelWeight`). */
export function bmngPostingIntervalMeters(bodyRadiusMeters) {
  finitePositive(bodyRadiusMeters, 'bodyRadiusMeters');
  return Math.PI * bodyRadiusMeters / 512;
}

export function bmngFootprintMetersAtZoom(bodyRadiusMeters, zoom) {
  finitePositive(bodyRadiusMeters, 'bodyRadiusMeters');
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 15) throw new RangeError('zoom');
  return bmngPostingIntervalMeters(bodyRadiusMeters) / (2 ** zoom);
}

/** Open-interval crossfade band between neighbouring pyramid zooms (finer -> coarser). */
export function bmngAdjacentBlendBandMeters(bodyRadiusMeters, finerZoom, coarserZoom) {
  finitePositive(bodyRadiusMeters, 'bodyRadiusMeters');
  if (!Number.isInteger(finerZoom) || !Number.isInteger(coarserZoom) || Math.abs(finerZoom - coarserZoom) !== 1) {
    throw new RangeError('adjacent BMNG zoom band');
  }
  const finer = Math.max(finerZoom, coarserZoom);
  const coarser = Math.min(finerZoom, coarserZoom);
  return Object.freeze({
    footFiner: bmngPostingIntervalMeters(bodyRadiusMeters) / (2 ** finer),
    footCoarser: bmngPostingIntervalMeters(bodyRadiusMeters) / (2 ** coarser),
  });
}

/** CPU mirror of `rhi/webgpu-textures.js::reversibleCrossLevelWeight`. */
export function bmngReversibleCrossLevelWeight(footprintMeters, bodyRadiusMeters, primaryZoom, secondaryZoom) {
  finitePositive(footprintMeters, 'footprintMeters');
  finitePositive(bodyRadiusMeters, 'bodyRadiusMeters');
  const posting = bmngPostingIntervalMeters(bodyRadiusMeters);
  const finerZoom = Math.max(primaryZoom, secondaryZoom);
  const coarserZoom = Math.min(primaryZoom, secondaryZoom);
  const footFiner = posting / (2 ** finerZoom);
  const footCoarser = posting / (2 ** coarserZoom);
  const logF = Math.log(Math.max(footprintMeters, Number.MIN_VALUE));
  const logSpan = Math.max(Math.log(footCoarser) - Math.log(footFiner), Number.MIN_VALUE);
  const t = Math.min(1, Math.max(0, (logF - Math.log(footFiner)) / logSpan));
  return secondaryZoom < primaryZoom ? t : 1 - t;
}

export function bmngCrossBlendInterior(weight) {
  return Number.isFinite(weight) && weight > EPS && weight < 1 - EPS;
}

/** Footprint at a given reversible cross-level weight for a primary/secondary zoom pair. */
export function bmngFootprintAtCrossWeight(bodyRadiusMeters, primaryZoom, secondaryZoom, weight) {
  finitePositive(bodyRadiusMeters, 'bodyRadiusMeters');
  if (!Number.isFinite(weight) || weight < 0 || weight > 1) throw new RangeError('weight');
  const finerZoom = Math.max(primaryZoom, secondaryZoom);
  const coarserZoom = Math.min(primaryZoom, secondaryZoom);
  const { footFiner, footCoarser } = bmngAdjacentBlendBandMeters(bodyRadiusMeters, finerZoom, coarserZoom);
  const logSpan = Math.log(footCoarser) - Math.log(footFiner);
  const t = secondaryZoom < primaryZoom ? weight : 1 - weight;
  return Math.exp(Math.log(footFiner) + t * logSpan);
}

export function bmngNearPublishedPostingHold(nadirFootprintMeters, publishedPostingFootMeters) {
  if (!(nadirFootprintMeters > 0) || !(publishedPostingFootMeters > 0)) return false;
  const logRatio = Math.log(nadirFootprintMeters / publishedPostingFootMeters) / Math.LN2;
  return Math.abs(logRatio) <= BMNG_POSTING_DEADBAND_LOG2 + EPS;
}

function stableZoomFromFootprint(footprintMeters, bodyRadiusMeters, fallbackZoom) {
  const posting = bmngPostingIntervalMeters(bodyRadiusMeters);
  for (let zoom = 7; zoom >= 1; zoom--) {
    const coarseLeading = zoom > 1 ? posting / (2 ** (zoom - 1)) : Infinity;
    const fineTrailing = posting / (2 ** (zoom + 1));
    if (footprintMeters < coarseLeading - EPS && footprintMeters >= fineTrailing - EPS) return zoom;
  }
  const clamped = Math.max(1, Math.min(7, fallbackZoom | 0));
  return Number.isInteger(clamped) ? clamped : 1;
}

/**
 * Opt-in indexed demand zoom: keep height-only selection when footprint/radius absent.
 * With a published zoom, compare nadir footprint to that zoom's posting: hard catch-up at ±1
 * pyramid steps; symmetric narrow deadband around `pubFoot` (matches RHI promote weight);
 * interior admits the adjacent cross layer for standby loading.
 */
export function bmngIndexedImageryDemandZoom({
  heightMeters,
  nadirFootprintMeters,
  bodyRadiusMeters,
  publishedZoom = null,
  zoomForHeight = imageryZoomForHeight,
} = {}) {
  const heightZoom = Math.max(1, zoomForHeight(heightMeters));
  if (!(nadirFootprintMeters > 0) || !(bodyRadiusMeters > 0) || !Number.isFinite(nadirFootprintMeters)) {
    return heightZoom;
  }
  if (!Number.isInteger(publishedZoom) || publishedZoom < 1 || publishedZoom > 7) {
    return stableZoomFromFootprint(nadirFootprintMeters, bodyRadiusMeters, heightZoom);
  }
  const posting = bmngPostingIntervalMeters(bodyRadiusMeters);
  const pubFoot = posting / (2 ** publishedZoom);
  const coarserPubFoot = publishedZoom > 1 ? pubFoot * 2 : Infinity;
  const finerPubFoot = publishedZoom < 7 ? pubFoot / 2 : 0;

  if (publishedZoom > 1 && nadirFootprintMeters >= coarserPubFoot - EPS) return publishedZoom - 1;
  if (publishedZoom < 7 && nadirFootprintMeters <= finerPubFoot + EPS) return publishedZoom + 1;

  if (bmngNearPublishedPostingHold(nadirFootprintMeters, pubFoot)) return publishedZoom;

  if (publishedZoom > 1 && nadirFootprintMeters >= pubFoot - EPS) return publishedZoom - 1;
  if (publishedZoom < 7 && nadirFootprintMeters <= pubFoot + EPS) return publishedZoom + 1;

  return publishedZoom;
}