// Independent binary64 numerical reference, not a GPU solver or certificate.
const DEFAULT_MAJOR_RADIUS = 6571000;
const SEGMENTS = 2048;

function bisect(fn, lo, hi) {
  let flo = fn(lo);
  for (let i = 0; i < 80; i++) {
    const mid = lo + (hi - lo) / 2;
    if (mid === lo || mid === hi) break;
    const fm = fn(mid);
    if (fm === 0) return mid;
    if ((fm < 0) === (flo < 0)) {
      lo = mid;
      flo = fm;
    } else hi = mid;
  }
  return lo + (hi - lo) / 2;
}

/**
 * Nearest surface contact (including tangency) in the CLOSED [tMin,tMax].
 * Local axes: X radial offset, Y torus axis, Z toroidal tangent; metres.
 * Inputs are not rounded or renormalized here. Case generation rounds to f32.
 * feature is 'inner' or 'outer' and controls the outward-from-glass normal.
 * Numerical scope is a near-wall segment of at most 0.5 m, not a global torus
 * intersection certificate. Contacts within binary64 roundoff are unresolved
 * geometrically and treated as tangencies (8 epsilon times the tube radius).
 */
export function referenceOrbitalShellBoundary({
  origin, direction, majorRadius = DEFAULT_MAJOR_RADIUS, radius,
  feature, tMin = 0, tMax = 0.5,
}) {
  if (feature !== 'inner' && feature !== 'outer') {
    throw new RangeError('feature must be inner or outer');
  }
  radius ??= feature === 'inner' ? 125 : 125.08;
  for (const [name, vector] of [['origin', origin], ['direction', direction]]) {
    if (!vector || vector.length !== 3 || !Array.from(vector).every(Number.isFinite)) {
      throw new TypeError(`${name} must contain three finite numbers`);
    }
  }
  if (![majorRadius, radius, tMin, tMax].every(Number.isFinite)
      || radius <= 0 || majorRadius <= radius
      || tMin < 0 || tMax > 0.5 || tMin > tMax) {
    throw new RangeError('require 0 <= tMin <= tMax <= 0.5 and 0 < radius < majorRadius');
  }
  if (Math.abs(Math.hypot(...direction) - 1) > 2e-6) {
    throw new RangeError('direction must be normalized (f32 rounding allowed)');
  }
  const sample = (t) => {
    const [x, y, z] = origin.map((v, i) => v + direction[i] * t);
    const rho = Math.hypot(majorRadius + x, z);
    // Never subtract two approximately Earth-sized radii.
    const delta = (x * (2 * majorRadius + x) + z * z) / (rho + majorRadius);
    const deltaPrime = ((majorRadius + x) * direction[0] + z * direction[2]) / rho;
    return { x, y, z, rho, delta, distance: Math.hypot(delta, y),
      slope: delta * deltaPrime + y * direction[1] };
  };
  const residual = (t) => sample(t).distance - radius;
  const slope = (t) => sample(t).slope;
  const tolerance = 8 * Number.EPSILON * radius;
  const knots = [tMin, tMax];
  // Stationary points expose double roots and pairs too close for a sign-only
  // distance scan. Dense bracketing is deliberately unlike a shader solver.
  let a = tMin;
  let sa = slope(a);
  for (let i = 1; i <= SEGMENTS; i++) {
    const b = tMin + (tMax - tMin) * i / SEGMENTS;
    const sb = slope(b);
    if (sa === 0) knots.push(a);
    if (sb === 0) knots.push(b);
    if (sa * sb < 0) knots.push(bisect(slope, a, b));
    a = b;
    sa = sb;
  }
  knots.sort((a, b) => a - b);
  let t = null;
  for (let i = 0; i < knots.length; i++) {
    const lo = knots[i];
    const flo = residual(lo);
    if (Math.abs(flo) <= tolerance) { t = lo; break; }
    if (i + 1 < knots.length) {
      const hi = knots[i + 1];
      if (flo * residual(hi) < 0) { t = bisect(residual, lo, hi); break; }
    }
  }
  if (t === null) return null;
  const p = sample(t);
  const sign = feature === 'inner' ? -1 : 1;
  const gradient = [p.delta * (majorRadius + p.x) / p.rho, p.y,
    p.delta * p.z / p.rho];
  const length = Math.hypot(...gradient);
  return { t, point: [p.x, p.y, p.z], normal: gradient.map(v => sign * v / length) };
}

/**
 * Flat f32 inputs with independent geometric expectedHit and GPU expectedStatus.
 * Status metadata describes the bounded GPU admission contract, NOT CPU roots:
 * 0 = certified miss, 1 = certified hit, 2 = unresolved (grazing/clip envelope).
 * Feature remains a string; GPU fixtures own its 1-inner/2-outer conversion.
 */
export function orbitalShellBoundaryCases() {
  const cases = [];
  const add = (name, origin, direction, feature, expectedHit = true,
    range = [0, 0.5], expectedStatus = expectedHit ? 1 : 0) => {
    const length = Math.hypot(...direction);
    cases.push({ name, origin: origin.map(Math.fround),
      direction: direction.map(v => Math.fround(v / length)),
      majorRadius: Math.fround(DEFAULT_MAJOR_RADIUS),
      radius: Math.fround(feature === 'inner' ? 125 : 125.08), feature,
      tMin: Math.fround(range[0]), tMax: Math.fround(range[1]), expectedHit, expectedStatus });
  };
  for (const feature of ['inner', 'outer']) {
    add(`cavity-to-${feature}`, [124.9, 0, 0], [1, 0, 0], feature);
    add(`outside-to-${feature}`, [125.2, 0, 0], [-1, 0, 0], feature);
    add(`oblique-entry-${feature}`, [125.2, 0, 0], [-1, 0.4, 0.3], feature);
    add(`oblique-exit-${feature}`, [124.9, 0, 0], [1, 0.4, 0.3], feature);
    add(`glass-outward-${feature}`, [125.04, 0, 0], [1, 0, 0], feature, feature === 'outer');
    add(`glass-inward-${feature}`, [125.04, 0, 0], [-1, 0, 0], feature, feature === 'inner');
    add(`pole-${feature}`, [0, 124.9, 0], [0, 1, 0], feature);
    add(`negative-pole-${feature}`, [0, -125.2, 0], [0, 1, 0], feature);
    add(`away-miss-${feature}`, [125.2, 0, 0], [1, 0, 0], feature, false);
    const r = Math.fround(feature === 'inner' ? 125 : 125.08);
    add(`tube-tangent-${feature}`, [r, -0.25, 0], [0, 1, 0], feature, true, [0, 0.5], 2);
    add(`toroidal-tangent-${feature}`, [r, 0, -0.25], [0, 0, 1], feature, true, [0, 0.5], 2);
    add(`tangent-miss-${feature}`, [r + 0.0001, -0.25, 0], [0, 1, 0], feature, false, [0, 0.5], 2);
    add(`near-tangent-pair-${feature}`, [r - 0.00001, -0.25, 0], [0, 1, 0], feature, true, [0, 0.5], 2);
    add(`near-tangent-second-${feature}`, [r - 0.00001, -0.25, 0], [0, 1, 0], feature, true, [0.25, 0.5], 2);
    add(`near-zero-${feature}`, [r - 0.00001, 0, 0], [1, 0, 0], feature, true, [0, 0.5], 2);
    // A 1 mm crossing clears the roughly 0.477 mm residual envelope, but
    // deliberately fails any legacy 5 cm minimum-distance launch cutoff.
    add(`inside-glass-1mm-${feature}`, [r + (feature === 'inner' ? 0.001 : -0.001), 0, 0],
      [feature === 'inner' ? -1 : 1, 0, 0], feature, true, [0, 0.01]);
    add(`clip-before-${feature}`, [r - 0.25, 0, 0], [1, 0, 0], feature, false, [0, 0.125]);
    add(`clip-after-${feature}`, [r - 0.25, 0, 0], [1, 0, 0], feature, false, [0.375, 0.5]);
    add(`clip-endpoint-${feature}`, [r - 0.25, 0, 0], [1, 0, 0], feature, true, [0.25, 0.25], 2);
    for (const z of [-1000, 1000]) {
      const rho = DEFAULT_MAJOR_RADIUS + r - 0.1;
      const x = r - 0.1 - z * z / (rho + Math.sqrt(rho * rho - z * z));
      add(`toroidal-offset-${z}-${feature}`, [x, 0, z], [1, 0, 0], feature);
      const poleX = -z * z / (DEFAULT_MAJOR_RADIUS
        + Math.sqrt(DEFAULT_MAJOR_RADIUS ** 2 - z * z));
      add(`pole-offset-${z}-${feature}`, [poleX, 124.9, z], [0, 1, 0], feature);
    }
  }
  // In-domain rational-numerator cancellation: the geometric root is positive,
  // but too close to the initial clip plane for a certified GPU classification.
  cases.push({ name: 'rational-cancellation-clip-root-outer',
    origin: [-804.05181884765625, 0, 3949].map(Math.fround),
    direction: [1, 0, 0].map(Math.fround), majorRadius: Math.fround(10000),
    radius: Math.fround(8), feature: 'outer', tMin: Math.fround(0),
    tMax: Math.fround(0.5), expectedHit: true, expectedStatus: 2 });
  return cases;
}


