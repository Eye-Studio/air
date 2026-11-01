import { boundSphericalSourceGradient } from './spherical-source-gradient.mjs';

const RAD = Math.PI / 180;
const TAU = 2 * Math.PI;
const ROUND = 64 * Number.EPSILON;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const length = a => Math.hypot(a.x, a.y, a.z);
const along = (p, d, t) => ({ x: p.x + d.x * t, y: p.y + d.y * t, z: p.z + d.z * t });
const validVector = p => p && [p.x, p.y, p.z].every(finite);

/** Ideal single-source diagnostic only. Not an IEEE interval proof, composed
 * world admission or a certificate for the GPU solver's first-return policy.
 * Construct on source/domain changes, never on every render frame.
 */
export function createSphericalPrefixDiagnostic({ grid, rectangle, radius, generation } = {}) {
  if (!finite(radius) || radius <= 0 || typeof generation !== 'string' || !generation.trim()
      || generation.length > 1024 || /[\x00-\x1f]/.test(generation)) throw TypeError('Prefix radius/generation');
  // Validate the original (including shared storage) before creating the owned copy.
  boundSphericalSourceGradient({ grid, rectangle });
  const owned = { ...grid, origin: [...grid.origin], step: [...grid.step], samples: grid.samples.slice() };
  const rect = { ...rectangle };
  const bounds = boundSphericalSourceGradient({ grid: owned, rectangle: rect });
  if (!(radius + bounds.minimumHeight > 0) || !finite(radius + bounds.maximumHeight)) {
    throw RangeError('Prefix source radial range');
  }
  const [south, north] = bounds.latitudeRadians, [west, east] = bounds.longitudeRadians;
  const middle = (west + east) / 2;
  const westNormal = { x: Math.cos(west), y: 0, z: -Math.sin(west) };
  const eastNormal = { x: -Math.cos(east), y: 0, z: Math.sin(east) };
  const minimumCosine = Math.cos(Math.max(Math.abs(south), Math.abs(north)));
  const latitude = p => Math.atan2(p.y, Math.hypot(p.x, p.z));
  function field(p) {
    const r = length(p), phi = latitude(p), raw = Math.atan2(p.x, p.z);
    const lambda = raw + TAU * Math.round((middle - raw) / TAU);
    const x = (lambda - owned.origin[0] * RAD) / (owned.step[0] * RAD);
    const y = (phi - owned.origin[1] * RAD) / (owned.step[1] * RAD);
    if (x < rect.x0 || x > rect.x1 || y < rect.y0 || y > rect.y1) return null;
    const i = Math.min(owned.width - 2, Math.floor(x)), j = Math.min(owned.height - 2, Math.floor(y));
    const u = x - i, v = y - j, at = j * owned.width + i, h = owned.samples;
    const height = (1 - v) * ((1 - u) * h[at] + u * h[at + 1])
      + v * ((1 - u) * h[at + owned.width] + u * h[at + owned.width + 1]);
    return { value: r - radius - height, allowance: ROUND * (r + radius + Math.abs(height)) };
  }
  function assess({ origin, direction, tMin = 0, tMax, positionErrorMeters = 0 } = {}) {
    if (!validVector(origin) || !validVector(direction) || !finite(tMin) || !finite(tMax)
        || tMin < 0 || tMax <= tMin || !finite(positionErrorMeters) || positionErrorMeters < 0) {
      throw TypeError('Finite body-relative ray prefix and position error required');
    }
    const state = { generation, scope: 'ideal single-source geometry; no blends, masks, GPU arithmetic or canonical-return certificate',
      runtimeAdmission: false, idealQualified: false, positionErrorMeters };
    const finish = (reason, extra = {}) => Object.freeze({ ...state, ...extra, reason });
    const speed = length(direction), start = along(origin, direction, tMin), end = along(origin, direction, tMax);
    const r0 = length(start), r1 = length(end);
    if (!(speed > 0) || !finite(speed) || !validVector(start) || !validVector(end)
        || !(r0 > 0 && r1 > 0) || !finite(r0) || !finite(r1)) return finish('arithmetic-range');
    // Radial dot(direction) increases along a straight ray, so an inward END
    // bounds inwardness and minimum radius for the WHOLE preceding interval.
    const inward = -dot(end, direction) / r1 / speed;
    if (!finite(inward) || !(inward > ROUND)) return finish('not-wholly-inward');
    if (dot(start, westNormal) < 0 || dot(end, westNormal) < 0
        || dot(start, eastNormal) < 0 || dot(end, eastNormal) < 0) return finish('outside-longitude-prefix');
    const latitudes = [latitude(start), latitude(end)];
    // Extrema of y/|p| have a linear numerator: b*A-a*B+(b*B-a*C)*t.
    // Include its interior zero; endpoint membership alone is insufficient.
    const scale = 1 / Math.max(r0, r1);
    const p = { x: start.x * scale, y: start.y * scale, z: start.z * scale };
    // Parameterize the finite segment by [0,1]. Squaring the caller's direction
    // can underflow merely because its equivalent ray uses huge t values.
    const delta = { x: end.x - start.x, y: end.y - start.y, z: end.z - start.z };
    const d = { x: delta.x * scale, y: delta.y * scale, z: delta.z * scale };
    const a = p.y, b = d.y, A = dot(p, p), B = dot(p, d), C = dot(d, d);
    const divisor = b * B - a * C;
    const critical = divisor === 0 ? NaN : (a * B - b * A) / divisor;
    if (finite(critical) && critical > 0 && critical < 1) latitudes.push(latitude(along(start, delta, critical)));
    const minLatitude = Math.min(...latitudes), maxLatitude = Math.max(...latitudes);
    if (minLatitude < south || maxLatitude > north) return finish('outside-latitude-prefix', { minLatitude, maxLatitude });
    const gradient = Math.hypot(bounds.maxAbsLatitudeDerivative,
      bounds.maxAbsLongitudeDerivative / minimumCosine) / r1;
    const conservativeInward = Math.min(1, inward) - ROUND;
    const tangent = Math.sqrt(Math.max(0, 1 - conservativeInward * conservativeInward));
    const margin = conservativeInward - gradient * (1 + ROUND) * tangent;
    const metrics = { minLatitude, maxLatitude, minimumRadius: r1, inwardMinimum: conservativeInward,
      sourceGradientBound: gradient, decreasingMarginPerMeter: margin };
    if (!finite(gradient) || !finite(margin) || !(margin > 1e-8)) return finish('no-decreasing-margin', metrics);
    const first = field(start), last = field(end);
    if (!first || !last) return finish('outside-source-lattice', metrics);
    metrics.startField = first.value; metrics.endField = last.value;
    if (!(first.value > first.allowance && last.value < -last.allowance)) return finish('no-strict-sign-bracket', metrics);
    // Use coordinate/chord bounds, not a gradient along an unverified straight
    // segment between mesh and source points (that segment can leave the domain).
    const commonRadius = Math.min(r1, radius + bounds.minimumHeight);
    const latitudeError = Math.min(north - south,
      2 * Math.asin(Math.min(1, positionErrorMeters / (2 * commonRadius))));
    const longitudeError = Math.min(east - west,
      2 * Math.asin(Math.min(1, positionErrorMeters / (2 * commonRadius * minimumCosine))));
    const residual = positionErrorMeters + bounds.maxAbsLatitudeDerivative * latitudeError
      + bounds.maxAbsLongitudeDerivative * longitudeError + Math.max(first.allowance, last.allowance);
    const rootDistanceBoundMeters = residual / margin;
    if (!finite(rootDistanceBoundMeters)) return finish('arithmetic-range', metrics);
    return finish('ideal-monotone-bracket', { ...metrics, idealQualified: true,
      fieldResidualBoundMeters: residual, rootDistanceBoundMeters, rootParameterBound: rootDistanceBoundMeters / speed });
  }
  return Object.freeze({ generation, bounds, assess });
}
