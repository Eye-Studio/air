/**
 * F64 finite-difference oracle for smooth regions away from grid/branch knots.
 * This is a step-dependent comparison reference, not an error certificate.
 * sampleHeight(latitudeDegrees, longitudeDegrees) returns metres from a CPU view.
 * Canonical terrain domain: radius >= 100000 and radius + height > radius / 2
 * at the center and every stencil sample; trusted v5 terrain satisfies this.
 */
export function referenceFineReliefLodNormal(sampleHeight, lat, lon, radius, { stepDeg = 1e-6 } = {}) {
  const invalid = () => [0, 0, 0, 0];
  if (typeof sampleHeight !== 'function' || ![lat, lon, radius, stepDeg].every(Number.isFinite)
    || Math.abs(lat) >= 90 || Math.abs(lon) > 180 || radius < 100000 || stepDeg <= 0
    || lat - stepDeg < -90 || lat + stepDeg > 90
    || lat - stepDeg === lat || lat + stepDeg === lat
    || lon - stepDeg === lon || lon + stepDeg === lon || stepDeg >= 180) return invalid();

  const wrap = value => ((value + 180) % 360 + 360) % 360 - 180;
  const position = (latitude, longitude) => {
    const height = sampleHeight(latitude, longitude);
    const r = radius + height;
    if (!Number.isFinite(height) || !Number.isFinite(r) || !(r > radius * 0.5)) return null;
    const phi = latitude * Math.PI / 180;
    const lambda = longitude * Math.PI / 180;
    return [r * Math.cos(phi) * Math.sin(lambda), r * Math.sin(phi), r * Math.cos(phi) * Math.cos(lambda)];
  };
  const center = position(lat, lon);
  const south = position(lat - stepDeg, lon);
  const north = position(lat + stepDeg, lon);
  const west = position(lat, wrap(lon - stepDeg));
  const east = position(lat, wrap(lon + stepDeg));
  if (![center, south, north, west, east].every(p => p && p.every(Number.isFinite))) return invalid();
  const unit = v => {
    const length = Math.hypot(...v);
    return Number.isFinite(length) && length > 0 ? v.map(x => x / length) : null;
  };
  const latitudeTangent = unit(north.map((v, i) => v - south[i]));
  const longitudeTangent = unit(east.map((v, i) => v - west[i]));
  if (!latitudeTangent || !longitudeTangent) return invalid();
  const [a, b, c] = longitudeTangent;
  const [d, e, f] = latitudeTangent;
  const normal = unit([b * f - c * e, c * d - a * f, a * e - b * d]);
  if (!normal) return invalid();
  // Orient independently of the coordinate chart's cross-product ordering.
  const outward = unit(center);
  if (!outward) return invalid();
  const alignment = normal.reduce((sum, v, i) => sum + v * outward[i], 0);
  if (!Number.isFinite(alignment) || alignment === 0) return invalid();
  return [...normal.map(v => alignment < 0 ? -v : v), 1];
}
