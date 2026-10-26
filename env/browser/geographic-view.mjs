// Reproducible free-camera view only. Never teleports an actor or claims terrain support.
export function createGeographicView(search, world, body) {
  const params = new URLSearchParams(search);
  const keys = ['geoLat', 'geoLon', 'geoHeight'];
  if (!keys.some(key => params.has(key))) return null;
  if (keys.some(key => !params.has(key) || !params.get(key).trim())) throw RangeError('Geographic view requires geoLat, geoLon and geoHeight');
  const [lat, lon, height] = keys.map(key => Number(params.get(key)));
  if (![lat, lon, height].every(Number.isFinite) || Math.abs(lat) > 90
    || height < 1 || height > 10000000) throw RangeError('Geographic view coordinates/height');
  const frame = world.geographicFrame({ lat, lon, height }, body);
  return Object.freeze({ eye: Object.freeze({ ...frame.origin }),
    sunDirection: params.get('geoSun') === '1' ? Object.freeze({ ...frame.up }) : null,
    right: Object.freeze({ ...frame.east }), up: Object.freeze({ ...frame.north }),
    forward: Object.freeze({ x: -frame.up.x, y: -frame.up.y, z: -frame.up.z }) });
}
if (typeof window !== 'undefined') window.EngineGeographicView = Object.freeze({ create: createGeographicView });
