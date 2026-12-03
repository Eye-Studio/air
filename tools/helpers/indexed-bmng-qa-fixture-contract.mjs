import { BMNG_PYRAMID } from '../../engine/world/bmng-pyramid-source.mjs';
import { imageryWindowAt } from '../../engine/world/planet-imagery-window.mjs';
import {
  INDEXED_BMNG_PACK_ROOT_REL,
  indexedBmngTileJpegRelFromKey,
} from './indexed-bmng-imagery-contract.mjs';

/** Pinned public BMNG pyramid host for bounded QA fixture fetches. */
export const INDEXED_BMNG_QA_FIXTURE_PUBLIC_SITE = 'https://airengine.tech/';

/** Same z7 anchor as native Earth spawn satellite window (23°N, 0°E). */
export const INDEXED_BMNG_QA_FIXTURE_LATITUDE = 23;
export const INDEXED_BMNG_QA_FIXTURE_LONGITUDE_WEST = 0;
export const INDEXED_BMNG_QA_FIXTURE_ZOOM = 7;

export const INDEXED_BMNG_QA_FIXTURE_COLUMNS = Object.freeze([127, 128, 129]);
export const INDEXED_BMNG_QA_FIXTURE_ROWS = Object.freeze([47, 48]);

/** Live-verified sum for manifest + levels/7 + three columns + six JPEGs (not whole pyramid). */
export const INDEXED_BMNG_QA_FIXTURE_VERIFIED_CHAIN_BYTES = 232832;
export const INDEXED_BMNG_QA_FIXTURE_BYTE_BUDGET = 512 * 1024;

/** Explicit on-disk tiles-lod root under the user-supplied destination directory. */
export const INDEXED_BMNG_QA_FIXTURE_PACK_REL = `${INDEXED_BMNG_PACK_ROOT_REL}`;

export const INDEXED_BMNG_QA_FIXTURE_MANIFEST = Object.freeze({
  bytes: BMNG_PYRAMID.bytes,
  sha256: BMNG_PYRAMID.sha256,
});

/** West 2×2 (`imageryWindowAt(23, 0, 7)`). */
export function indexedBmngQaFixtureWestWindow() {
  return imageryWindowAt(
    INDEXED_BMNG_QA_FIXTURE_LATITUDE,
    INDEXED_BMNG_QA_FIXTURE_LONGITUDE_WEST,
    INDEXED_BMNG_QA_FIXTURE_ZOOM,
  );
}

/** East-adjacent 2×2 sharing column 128 with the west window. */
export function indexedBmngQaFixtureEastWindow() {
  const west = indexedBmngQaFixtureWestWindow();
  return imageryWindowAt(
    INDEXED_BMNG_QA_FIXTURE_LATITUDE,
    west.bounds.lonMax,
    INDEXED_BMNG_QA_FIXTURE_ZOOM,
  );
}

export function indexedBmngQaFixtureTileKeys() {
  const keys = new Set();
  for (const window of [indexedBmngQaFixtureWestWindow(), indexedBmngQaFixtureEastWindow()]) {
    for (const entry of window.tiles) {
      keys.add(entry.tile.key);
    }
  }
  return [...keys].sort();
}

export function indexedBmngQaFixtureChainRelPaths() {
  const tiles = indexedBmngQaFixtureTileKeys().map(indexedBmngTileJpegRelFromKey);
  return Object.freeze([
    'manifest.json',
    'levels/7.json',
    ...INDEXED_BMNG_QA_FIXTURE_COLUMNS.map(x => `columns/7/${x}.json`),
    ...tiles,
  ]);
}