const DEG = 180 / Math.PI;
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const clamp = value => Math.max(0, Math.min(1, value));
function vector(value) {
  return Array.isArray(value) && value.length === 3
    && value.every(v => Number.isFinite(v) && Math.abs(v) <= 1e12);
}

/** Float64 diagnostic geometry, NOT a WGSL/f32 skip certificate.
 * Inputs share a body-centred frame. Position uncertainty bounds every point
 * of the segment, not just its endpoints. Returns null outside one fine602
 * weight-one parent domain; it never substitutes or samples terrain heights.
 */
export function boundParentSegment({ start, end, radius, west, north,
  positionErrorMetres, excludedBall }) {
  if (!vector(start) || !vector(end) || !Number.isFinite(radius) || radius <= 0
    || radius > 1e12 || !Number.isFinite(west) || west < -180 || west >= 180
    || !Number.isFinite(north) || north < -80 || north > 90
    || !Number.isFinite(positionErrorMetres) || positionErrorMetres < 0
    || positionErrorMetres > 1e6) throw TypeError('Bounded parent segment inputs required');
  if (excludedBall !== undefined && (!vector(excludedBall?.center)
    || !Number.isFinite(excludedBall.radius) || excludedBall.radius < 0 || excludedBall.radius > 1e12)) {
    throw TypeError('Finite excluded support ball required');
  }
  const delta = end.map((v, i) => v - start[i]);
  const vv = dot(delta, delta);
  const at = t => start.map((v, i) => v + delta[i] * t);
  const nearest = vv ? clamp(-dot(start, delta) / vv) : 0;
  const norm = p => Math.hypot(...p);
  const nominalMin = norm(at(nearest));
  const roundoff = 256 * Number.EPSILON * Math.max(radius, norm(start), norm(end),
    excludedBall ? norm(excludedBall.center) : 0, excludedBall?.radius ?? 0, 1);
  const error = positionErrorMetres + roundoff;
  const radialMin = nominalMin - error;
  if (!(radialMin > 0)) return null;
  if (excludedBall) {
    const q = start.map((v, i) => v - excludedBall.center[i]);
    const t = vv ? clamp(-dot(q, delta) / vv) : 0;
    if (!(norm(q.map((v, i) => v + delta[i] * t)) - error > excludedBall.radius)) return null;
  }
  const a = start[0] ** 2 + start[2] ** 2;
  const b = start[0] * delta[0] + start[2] * delta[2];
  const c = delta[0] ** 2 + delta[2] ** 2;
  // y/sqrt(x*x+z*z) has a linear derivative numerator along a line.
  const slope = delta[1] * b - start[1] * c;
  const constant = delta[1] * a - start[1] * b;
  const times = [0, 1];
  if (slope !== 0) {
    const critical = -constant / slope;
    if (critical > 0 && critical < 1) times.push(critical);
  }
  const latitudes = times.map(t => {
    const p = at(t);
    return Math.atan2(p[1], Math.hypot(p[0], p[2]));
  });
  const angularError = Math.asin(Math.min(1, error / nominalMin));
  const minLat = Math.min(...latitudes) - angularError;
  const maxLat = Math.max(...latitudes) + angularError;
  if (!(Math.max(Math.abs(minLat), Math.abs(maxLat)) < Math.PI / 2)) return null;
  const cosine = Math.cos(Math.max(Math.abs(minLat), Math.abs(maxLat)));
  const longitudeError = angularError / cosine;
  const longitude = p => Math.atan2(p[0], p[2]);
  const lon0 = longitude(start), lon1 = longitude(end);
  const change = Math.atan2(Math.sin(lon1 - lon0), Math.cos(lon1 - lon0));
  // Reject paths through/too near the polar axis where longitude is undefined.
  const axisT = c ? clamp(-b / c) : 0;
  const axisP = at(axisT);
  if (Math.hypot(axisP[0], axisP[2]) <= error) return null;
  const east0 = ((lon0 * DEG - west) % 360 + 360) % 360;
  // A segment crossing the tile's west boundary is not a weight-one domain.
  const east1 = east0 + change * DEG;
  const minEast = Math.min(east0, east1) - longitudeError * DEG;
  const maxEast = Math.max(east0, east1) + longitudeError * DEG;
  const minSouth = north - maxLat * DEG;
  const maxSouth = north - minLat * DEG;
  if (!(minEast > 0.5 && maxEast < 9.5 && minSouth > 0.5 && maxSouth < 9.5)) return null;
  return Object.freeze({
    minAltitude: radialMin - radius,
    maxAltitude: Math.max(norm(start), norm(end)) + error - radius,
    minLongitude: west + minEast, maxLongitude: west + maxEast,
    minLatitude: minLat * DEG, maxLatitude: maxLat * DEG,
    cells: Object.freeze({ minX: Math.floor(minEast * 60 + 0.5),
      maxX: Math.floor(maxEast * 60 + 0.5) + 1,
      minY: Math.floor(minSouth * 60 + 0.5),
      maxY: Math.floor(maxSouth * 60 + 0.5) + 1 }),
  });
}

/** Exclude only the point field's longitude support using linear meridian
 * half-planes in the actual stored frame. Latitude is deliberately unused.
 * This remains float64 diagnostic geometry, not a portable f32 certificate.
 */
export function pointLongitudeOutsideSegment({ start, end, anchor, east, north, up,
  anchorRadius, sinLatitude, cosLatitude, gridOriginX, gridScaleX, width, positionErrorMetres }) {
  if (![start, end, anchor, east, north, up].every(vector)
    || ![anchorRadius, sinLatitude, cosLatitude, gridOriginX, gridScaleX, positionErrorMetres].every(Number.isFinite)
    || !(anchorRadius > 0 && anchorRadius <= 1e12)
    || Math.abs(sinLatitude) > 1 || Math.abs(cosLatitude) > 1 || gridScaleX === 0
    || !Number.isInteger(width) || width < 3 || width > 1025
    || positionErrorMetres < 0 || positionErrorMetres > 1e6) throw TypeError('Point longitude frame required');
  const limits = [-gridOriginX / gridScaleX, (width - 1 - gridOriginX) / gridScaleX].sort((a, b) => a - b);
  if (limits[0] <= -Math.PI / 4 || limits[1] >= Math.PI / 4) return false;
  const h = up.map((v, i) => cosLatitude * v - sinLatitude * north[i]);
  const q = [start, end].map(p => p.map((v, i) => v - anchor[i]));
  const scale = Math.max(1, anchorRadius, Math.hypot(...anchor), Math.hypot(...start), Math.hypot(...end));
  const uncertainty = positionErrorMetres + 256 * Number.EPSILON * scale;
  const hError = uncertainty * Math.hypot(...h);
  const hOffset = cosLatitude * anchorRadius;
  const hs = q.map(p => dot(p, h) + hOffset);
  if (Math.max(...hs) < -hError) return true;
  if (!(Math.min(...hs) > hError)) return false;
  const lower = east.map((v, i) => Math.tan(limits[0]) * h[i] - v);
  const upper = east.map((v, i) => v - Math.tan(limits[1]) * h[i]);
  return [[lower, Math.tan(limits[0]) * hOffset], [upper, -Math.tan(limits[1]) * hOffset]]
    .some(([plane, offset]) => Math.min(...q.map(p => dot(p, plane) + offset))
      > uncertainty * Math.hypot(...plane));
}
