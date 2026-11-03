// Reproducible free-camera view only. Never teleports an actor or claims terrain support.
export function createGeographicView(search, world, body) {
  const params = new URLSearchParams(search);
  const keys = ['geoLat', 'geoLon', 'geoHeight'];
  if (!keys.some(key => params.has(key)) && !params.has('geoPitch')) return null;
  if (keys.some(key => !params.has(key) || !params.get(key).trim())) throw RangeError('Geographic view requires geoLat, geoLon and geoHeight');
  const [lat, lon, height] = keys.map(key => Number(params.get(key)));
  if (![lat, lon, height].every(Number.isFinite) || Math.abs(lat) > 90
    || height < 1 || height > 10000000) throw RangeError('Geographic view coordinates/height');
  const pitch = params.has('geoPitch') ? Number(params.get('geoPitch')) : -90;
  if (params.getAll('geoPitch').length > 1 || params.has('geoPitch') && !params.get('geoPitch').trim()
      || !Number.isFinite(pitch) || pitch < -90 || pitch > 90) throw RangeError('Geographic view pitch');
  const frame = world.geographicFrame({ lat, lon, height }, body);
  const sine = pitch === -90 ? -1 : pitch === 90 ? 1 : Math.sin(pitch * Math.PI / 180);
  const cosine = Math.abs(pitch) === 90 ? 0 : Math.cos(pitch * Math.PI / 180);
  const combine = (north, radial) => Object.freeze({
    x: north * frame.north.x + radial * frame.up.x,
    y: north * frame.north.y + radial * frame.up.y,
    z: north * frame.north.z + radial * frame.up.z,
  });
  return Object.freeze({ eye: Object.freeze({ ...frame.origin }),
    sunDirection: params.get('geoSun') === '1' ? Object.freeze({ ...frame.up }) : null,
    // Match EngineCamera's forward x right = up optical basis, not ENU handedness.
    right: Object.freeze({ x: -frame.east.x, y: -frame.east.y, z: -frame.east.z }),
    up: pitch === -90 ? Object.freeze({ ...frame.north }) : combine(-sine, cosine),
    forward: pitch === -90 ? Object.freeze({ x: -frame.up.x, y: -frame.up.y, z: -frame.up.z }) : combine(cosine, sine) });
}
if (typeof window !== 'undefined') window.EngineGeographicView = Object.freeze({ create: createGeographicView });
