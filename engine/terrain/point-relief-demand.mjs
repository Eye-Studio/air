export const POINT_RELIEF_HTTP_ROOT = '/world-data/terrain-detail/copernicus-point-v1';
export const POINT_RELIEF_REGION_RECIPE = 'copernicus-point-region-v1';
export const POINT_RELIEF_REGION_SIZE = 513;

/** Fixed global demand cells, independent of ETOPO residency and render origin. */
export function pointReliefRegion(x, y) {
  if (!Number.isInteger(x) || x < 0 || x >= 5760 || !Number.isInteger(y) || y < 81 || y > 2798) {
    throw RangeError('Point relief region address');
  }
  return Object.freeze({ x, y, latitude: 90 - (y + .5) / 16,
    longitude: -180 + (x + .5) / 16, key: `terrain/16/${x}/${y}`,
    file: `regions/16/${x}/${y}.bin`, width: POINT_RELIEF_REGION_SIZE,
    height: POINT_RELIEF_REGION_SIZE, resolution: 30 });
}

export function pointReliefPlan(latitude, longitude, current = null) {
  if (![latitude, longitude].every(Number.isFinite) || Math.abs(latitude) > 90) {
    throw RangeError('Point relief demand coordinates');
  }
  const reduced = longitude % 360;
  const lon = reduced < -180 ? reduced + 360 : reduced >= 180 ? reduced - 360 : reduced;
  if (current) {
    const previous = pointReliefRegion(current.x, current.y);
    const delta = ((lon - previous.longitude + 540) % 360) - 180;
    if (Math.abs(latitude - previous.latitude) <= .6 / 16 && Math.abs(delta) <= .6 / 16) return previous;
  }
  const x = Math.floor((lon + 180) * 16), y = Math.floor((90 - latitude) * 16);
  return y < 81 || y > 2798 ? null : pointReliefRegion(x, y);
}
