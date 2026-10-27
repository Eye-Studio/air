/** Planet-wide 2:1 equirectangular output grid; independent of source coverage. */
export function planetImageryTileAt(latitude, longitude, zoom = 12) {
  if (![latitude, longitude, zoom].every(Number.isFinite)) {
    throw new TypeError('Latitude, longitude, and zoom must be finite numbers');
  }
  if (latitude < -90 || latitude > 90) throw new RangeError('Latitude must be in [-90, 90]');
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 20) {
    throw new RangeError('Planet imagery zoom must be an integer in [0, 20]');
  }
  // Reduce before shifting: large longitudes must not erase their local remainder.
  let lon = longitude % 360;
  if (lon < -180) lon += 360;
  if (lon >= 180) lon -= 360;
  const rows = 2 ** zoom;
  const step = 180 / rows;
  const x = Math.min(rows * 2 - 1, Math.floor((lon + 180) / step));
  const y = Math.min(rows - 1, Math.floor((90 - latitude) / step));
  return {
    key: `imagery/${zoom}/${x}/${y}`,
    zoom,
    x,
    y,
    bounds: {
      latMin: 90 - (y + 1) * step,
      latMax: 90 - y * step,
      lonMin: -180 + x * step,
      lonMax: -180 + (x + 1) * step,
    },
  };
}
