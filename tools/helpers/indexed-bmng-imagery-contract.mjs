import { BMNG_PACK } from '../../engine/world/bmng-source.mjs';
import { BMNG_PYRAMID, BMNG_PYRAMID_RECIPE } from '../../engine/world/bmng-pyramid-source.mjs';

/** Matches `env/browser/indexed-imagery-pack.mjs` metadata and tile byte budgets. */
export const INDEXED_BMNG_METADATA_BYTE_LIMIT = 65536;
export const INDEXED_BMNG_TILE_BYTE_LIMIT = 2 * 1024 * 1024;
export const INDEXED_BMNG_TILE_SIZE = 512;

/** Browser catalog root (`/assets/...`); native filesystem admission strips the leading slash. */
export const INDEXED_BMNG_PACK_ROOT = BMNG_PYRAMID.root;
export const INDEXED_BMNG_PACK_ROOT_REL = INDEXED_BMNG_PACK_ROOT.slice(1);

export const INDEXED_BMNG_CONTRACT = Object.freeze({
  recipe: BMNG_PYRAMID_RECIPE,
  manifestBytes: BMNG_PYRAMID.bytes,
  manifestSha256: BMNG_PYRAMID.sha256,
  baseManifestSha256: BMNG_PACK.sha256,
  sourceSha256: BMNG_PACK.sourceSha256,
  minZoom: BMNG_PYRAMID.minZoom,
  maxZoom: BMNG_PYRAMID.maxZoom,
});

const TILE_KEY = /^imagery\/([1-7])\/(\d+)\/(\d+)$/;

/** Canonical on-disk JPEG path for one indexed BMNG tile key. */
export function indexedBmngTileJpegRelFromKey(key) {
  const match = TILE_KEY.exec(key);
  if (!match) throw new Error(`indexed BMNG invalid tile key: ${key}`);
  const [, z, x, y] = match;
  return `${z}/${x}/${y}.jpg`;
}

/** Column catalog key for pyramid level `z` and column `x`. */
export function indexedBmngColumnKey(zoom, x) {
  return `${zoom}/${x}`;
}

/**
 * z7 2×2 window placement from grid anchor `(x0, y0)` — same layout as `imageryWindowAt` tiles/bounds.
 * Hosts pass the anchor directly; latitude/longitude snap happens before admission.
 */
export function indexedBmngZ7WindowPlan(x0, y0) {
  const zoom = 7;
  const rows = 2 ** zoom;
  if (!Number.isInteger(x0) || x0 < 0 || x0 >= rows * 2) {
    throw new RangeError('indexed BMNG window x0 out of range');
  }
  if (!Number.isInteger(y0) || y0 < 0 || y0 > rows - 2) {
    throw new RangeError('indexed BMNG window y0 out of range');
  }
  const step = 180 / rows;
  const lonMin = -180 + x0 * step;
  const latMax = 90 - y0 * step;
  const bounds = Object.freeze({
    latMin: latMax - 2 * step,
    latMax,
    lonMin,
    lonMax: lonMin + 2 * step,
  });
  const tiles = [];
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 2; x++) {
      tiles.push(Object.freeze({
        key: `imagery/${zoom}/${(x0 + x) % (rows * 2)}/${y0 + y}`,
        offsetX: x * INDEXED_BMNG_TILE_SIZE,
        offsetY: y * INDEXED_BMNG_TILE_SIZE,
      }));
    }
  }
  return Object.freeze({
    key: `imagery-window/${zoom}/${x0}/${y0}`,
    zoom,
    width: INDEXED_BMNG_TILE_SIZE * 2,
    height: INDEXED_BMNG_TILE_SIZE * 2,
    bounds,
    terrainTile: [bounds.latMax, bounds.lonMin, bounds.lonMax, bounds.latMin],
    tiles: Object.freeze(tiles),
  });
}
