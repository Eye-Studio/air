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