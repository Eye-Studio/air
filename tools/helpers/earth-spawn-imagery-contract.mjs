import { imageryWindowAt } from '../../engine/world/planet-imagery-window.mjs';

export const EARTH_SPAWN_IMAGERY_LATITUDE = 23;
export const EARTH_SPAWN_IMAGERY_LONGITUDE = 0;
export const EARTH_SPAWN_IMAGERY_ZOOM = 7;
export const EARTH_SPAWN_IMAGERY_PACK_REL = 'assets/world/imagery/nasa-blue-marble';
export const EARTH_SPAWN_IMAGERY_MANIFEST_REL = `${EARTH_SPAWN_IMAGERY_PACK_REL}/manifest.json`;
export const EARTH_SPAWN_IMAGERY_SOURCE_ID = 'nasa-blue-marble';
/** Manifest + four tracked spawn JPEGs; excludes other manifest tiles on disk. */
export const EARTH_SPAWN_IMAGERY_PACKAGE_BYTE_BUDGET = 65536;

/** Same window geometry as native `SPAWN_TILES` / browser `imageryWindowAt`. */
export function earthSpawnImageryWindow() {
  return imageryWindowAt(
    EARTH_SPAWN_IMAGERY_LATITUDE,
    EARTH_SPAWN_IMAGERY_LONGITUDE,
    EARTH_SPAWN_IMAGERY_ZOOM,
  );
}

export function earthSpawnImageryTileKeys() {
  return earthSpawnImageryWindow().tiles.map(entry => entry.tile.key);
}

const SPAWN_TILE_KEY = /^imagery\/(\d+)\/(\d+)\/(\d+)$/;

/** Manifest `file` must equal `{z}/{x}/{y}.jpg` derived from the tile key before any JPEG I/O. */
export function earthSpawnImageryTileJpegRelFromKey(key) {
  const match = SPAWN_TILE_KEY.exec(key);
  if (!match) {
    throw new Error(`spawn imagery invalid tile key: ${key}`);
  }
  const [, z, x, y] = match;
  return `${z}/${x}/${y}.jpg`;
}

/** WGSL / `FrameState.terrain_tile`: latMax, lonMin, lonMax, latMin. */
export function earthSpawnImageryTerrainTile() {
  const { bounds } = earthSpawnImageryWindow();
  return [bounds.latMax, bounds.lonMin, bounds.lonMax, bounds.latMin];
}