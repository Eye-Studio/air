const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
function tuple(value, length, limit) {
  return Array.isArray(value) && value.length === length
    && Array.from({ length }, (_, i) => i).every(i => Object.hasOwn(value, i)
      && Number.isFinite(value[i]) && Math.abs(value[i]) <= limit);
}
const scaleInterval = (range, scale) => {
  const a = range[0] * scale, b = range[1] * scale;
  return [Math.min(a, b), Math.max(a, b)];
};
const angle = (y, x) => {
  const values = y.flatMap(a => x.map(b => Math.atan2(a, b)));
  return [Math.min(...values), Math.max(...values)];
};

/** Enclose the stored pointHeightCoordinate formula over a line segment.
 * Float64 diagnostic with explicit positional uncertainty, NOT WGSL numerical
 * certification. Correlation is discarded only outward. H crossing zero is
 * unknown; callers must retain canonical traversal in that domain.
 */
export function boundPointSegmentCoordinates({ start, end, anchor, east, north, up,
  anchorRadius, sinLatitude, cosLatitude, gridOrigin, gridScale, positionErrorMetres }) {
  if (![start, end, anchor].every(p => tuple(p, 3, 1e12))
    || ![east, north, up].every(p => tuple(p, 3, 2) && Math.hypot(...p) <= 2)
    || !tuple(gridOrigin, 2, 1e9) || !tuple(gridScale, 2, 1e9) || gridScale.some(v => v === 0)
    || ![anchorRadius, sinLatitude, cosLatitude, positionErrorMetres].every(Number.isFinite)
    || !(anchorRadius > 0 && anchorRadius <= 1e12) || Math.abs(sinLatitude) > 1
    || Math.abs(cosLatitude) > 1 || positionErrorMetres < 0 || positionErrorMetres > 1e6) {
    throw TypeError('Finite stored point frame and segment required');
  }
  const q = [start, end].map(p => p.map((v, i) => v - anchor[i]));
  const arithmetic = 512 * Number.EPSILON * Math.max(1, anchorRadius,
    Math.hypot(...start), Math.hypot(...end), Math.hypot(...anchor));
  const error = positionErrorMetres + arithmetic;
  const range = (axis, offset = 0) => {
    const values = q.map(p => dot(p, axis) + offset);
    const padding = error * Math.hypot(...axis) + arithmetic;
    return [Math.min(...values) - padding, Math.max(...values) + padding];
  };
  const x = range(east), y = range(north), z = range(up, anchorRadius);
  const h = range(up.map((v, i) => cosLatitude * v - sinLatitude * north[i]), cosLatitude * anchorRadius);
  if (!(h[0] > 0)) return null;
  const minX = x[0] <= 0 && x[1] >= 0 ? 0 : Math.min(Math.abs(x[0]), Math.abs(x[1]));
  const maxX = Math.max(Math.abs(x[0]), Math.abs(x[1]));
  // x*x/(sqrt(h*h+x*x)+h) increases with |x| and decreases with h>0.
  const correction = [minX * minX / (Math.hypot(h[1], minX) + h[1]),
    maxX * maxX / (Math.hypot(h[0], maxX) + h[0])];
  const sy = scaleInterval(correction, sinLatitude), cz = scaleInterval(correction, cosLatitude);
  const correctedY = [y[0] - sy[1] - arithmetic, y[1] - sy[0] + arithmetic];
  const correctedZ = [z[0] + cz[0] - arithmetic, z[1] + cz[1] + arithmetic];
  if (!(correctedZ[0] > 0)) return null;
  const longitude = scaleInterval(angle(x, h), gridScale[0]);
  const latitude = scaleInterval(angle(correctedY, correctedZ), gridScale[1]);
  const expand = (a, origin) => {
    const scale = Math.max(Math.abs(a[0]), Math.abs(a[1]), Math.abs(origin), 1);
    const padding = 512 * Number.EPSILON * scale;
    return Object.freeze([origin + a[0] - padding, origin + a[1] + padding]);
  };
  return Object.freeze({ x: expand(longitude, gridOrigin[0]), y: expand(latitude, gridOrigin[1]) });
}
