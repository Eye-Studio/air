/**
 * Independent binary64 ORIGINAL-ray nearest torus-boundary oracle.
 * Chooses the nearest of BOTH tube radii; never a medium guess.
 * Quartic isolation via recursive derivative critical points + monotone
 * bisection. Numerical near-tangency only, not a formal root certificate.
 */

const DEFAULT_MAJOR = 6571000;
const DEFAULT_INNER = 125;
const DEFAULT_OUTER = Math.fround(125 + Math.fround(0.08));
const DIR_TOL = 3e-5;
const ORIGIN_BOUND = 4096;
const T_MAX_BOUND = 8192;

function evalPoly(c, t) {
  let v = 0;
  for (let i = c.length - 1; i >= 0; i--) v = v * t + c[i];
  return v;
}

function derivative(c) {
  if (c.length <= 1) return [0];
  return c.slice(1).map((v, i) => (i + 1) * v);
}

/** Drop only exact trailing zeros; keep tiny nonzero leading coeffs. */
function dropExactHighZeros(c) {
  let n = c.length;
  while (n > 1 && c[n - 1] === 0) n--;
  return c.slice(0, n);
}

function polyMag(c, t) {
  const at = Math.abs(t);
  let s = 0;
  let p = 1;
  for (let i = 0; i < c.length; i++) {
    s += Math.abs(c[i]) * p;
    p *= at;
  }
  return s;
}

/** Numerical residual scope for near-tangency classification (not a certificate). */
function residualScope(c, t) {
  return 64 * Number.EPSILON * (1 + polyMag(c, t));
}

function bisectPoly(c, lo, hi) {
  let flo = evalPoly(c, lo);
  for (let i = 0; i < 96; i++) {
    const mid = lo + (hi - lo) / 2;
    if (mid === lo || mid === hi) break;
    const fm = evalPoly(c, mid);
    if (fm === 0) return mid;
    if ((fm < 0) === (flo < 0)) {
      lo = mid;
      flo = fm;
    } else {
      hi = mid;
    }
  }
  return lo + (hi - lo) / 2;
}

/**
 * Isolate real roots of ascending polynomial c on closed [lo, hi]
 * by recursively isolating derivative critical points, then bisecting
 * each monotone piece that changes sign (or is numerically tangent).
 */
function isolateRoots(c, lo, hi) {
  c = dropExactHighZeros(c);
  const roots = [];
  if (!(hi >= lo) || c.length === 0) return roots;
  if (c.length === 1) return roots;
  if (c.length === 2) {
    if (c[1] === 0) return roots;
    const t = -c[0] / c[1];
    if (Number.isFinite(t) && t >= lo && t <= hi) roots.push(t);
    return roots;
  }

  const crit = isolateRoots(derivative(c), lo, hi);
  const knots = [lo, ...crit.filter((t) => t > lo && t < hi), hi];
  knots.sort((a, b) => a - b);
  const unique = [];
  for (const t of knots) {
    if (!unique.length || t > unique[unique.length - 1]) unique.push(t);
  }

  const accept = (t) => {
    if (!Number.isFinite(t) || t < lo || t > hi) return;
    if (!roots.length || t !== roots[roots.length - 1]) roots.push(t);
  };

  for (let i = 0; i < unique.length; i++) {
    const a = unique[i];
    const fa = evalPoly(c, a);
    const scopeA = residualScope(c, a);
    if(i>0&&i+1<unique.length&&Math.abs(fa)<=scopeA){
      const error=new RangeError('Uncertain orbital stationary root: binary64 cannot separate nearby contacts');
      error.code='ORBITAL_ROOT_UNCERTAIN';throw error;
    }
    if (Math.abs(fa) <= scopeA) {
      // Near-tangency / endpoint contact within numerical scope.
      accept(a);
    }
    if (i + 1 >= unique.length) break;
    const b = unique[i + 1];
    if (!(b > a)) continue;
    const fb = evalPoly(c, b);
    const scopeB = residualScope(c, b);
    if (Math.abs(fb) <= scopeB) continue;
    if (Math.abs(fa) <= scopeA) continue;
    if ((fa < 0) === (fb < 0)) continue;
    accept(bisectPoly(c, a, b));
  }
  return roots;
}

function torusQuartic(origin, direction, majorRadius, radius) {
  const [ox, oy, oz] = origin;
  const [dx, dy, dz] = direction;
  const M = majorRadius;
  const planar = (ox - radius) * (ox + radius) + oy * oy;
  const radial = planar + oz * oz;
  const od = ox * dx + oy * dy + oz * dz;
  const dd = dx * dx + dy * dy + dz * dz;
  const correction = radial / (2 * M);
  const c0 = ox + correction;
  const c1 = dx + od / M;
  const c2 = dd / (2 * M);
  // Ascending coefficients of the divided torus residual along the ray.
  return [
    // Expanded constant avoids losing an exact tangent in c0*c0-r*r.
    planar + ox * radial / M + correction * correction,
    2 * c0 * c1 + 2 * oy * dy,
    c1 * c1 + 2 * c0 * c2 + dy * dy,
    2 * c1 * c2,
    c2 * c2,
  ];
}

function validate(origin, direction, majorRadius, innerRadius, outerRadius, tMin, tMax) {
  for (const [name, vector] of [['origin', origin], ['direction', direction]]) {
    if (!vector || vector.length !== 3 || !Array.from(vector).every(Number.isFinite)) {
      throw new TypeError(`${name} must contain three finite numbers`);
    }
  }
  if (origin.some((v) => Math.abs(v) > ORIGIN_BOUND)) {
    throw new RangeError(`require abs(origin) <= ${ORIGIN_BOUND}`);
  }
  if (Math.abs(Math.hypot(...direction) - 1) > DIR_TOL) {
    throw new RangeError(`direction must be unit within ${DIR_TOL}`);
  }
  const vals = [majorRadius, innerRadius, outerRadius, tMin, tMax];
  if (!vals.every(Number.isFinite)) {
    throw new RangeError('require finite major/inner/outer/tMin/tMax');
  }
  if (!(majorRadius >= 10000 && majorRadius <= 1e8)) {
    throw new RangeError('require 10000 <= majorRadius <= 1e8');
  }
  if (!(innerRadius >= 8 && innerRadius <= 2048)
      || !(outerRadius >= 8 && outerRadius <= 2048)) {
    throw new RangeError('require radii in [8, 2048]');
  }
  if (!(outerRadius > innerRadius)) {
    throw new RangeError('require outerRadius > innerRadius');
  }
  if (!(majorRadius > 32 * outerRadius)) {
    throw new RangeError('require majorRadius > 32 * outerRadius');
  }
  if (!(tMin >= 0 && tMax <= T_MAX_BOUND && tMin <= tMax)) {
    throw new RangeError(`require 0 <= tMin <= tMax <= ${T_MAX_BOUND}`);
  }
}

function firstForRadius(origin, direction, majorRadius, radius, tMin, tMax) {
  const poly = torusQuartic(origin, direction, majorRadius, radius);
  const roots = isolateRoots(poly, tMin, tMax);
  let best = null;
  for (const t of roots) {
    if (best === null || t < best) best = t;
  }
  return best;
}

/**
 * Nearest ORIGINAL-ray contact of BOTH tube surfaces in closed [tMin,tMax].
 * feature 1 = inner, 2 = outer. Returns null on miss.
 */
export function referenceOrbitalGlobalFirst({
  origin,
  direction,
  majorRadius = DEFAULT_MAJOR,
  innerRadius = DEFAULT_INNER,
  outerRadius = DEFAULT_OUTER,
  tMin = 0.0005,
  tMax = T_MAX_BOUND,
} = {}) {
  validate(origin, direction, majorRadius, innerRadius, outerRadius, tMin, tMax);
  const innerT = firstForRadius(origin, direction, majorRadius, innerRadius, tMin, tMax);
  const outerT = firstForRadius(origin, direction, majorRadius, outerRadius, tMin, tMax);
  let t = null;
  let feature = 0;
  if (innerT !== null && (outerT === null || innerT <= outerT)) {
    t = innerT;
    feature = 1;
  } else if (outerT !== null) {
    t = outerT;
    feature = 2;
  }
  if (t === null) return null;
  const point = Array.from(origin, (v, i) => v + direction[i] * t);
  return { t, feature, point };
}

/** Stable geometric tube residual |hypot(delta,y) - r| (binary64). */
export function orbitalGlobalTubeResidual(point, majorRadius, radius) {
  const [x, y, z] = point;
  const rho = Math.hypot(majorRadius + x, z);
  const delta = (x * (2 * majorRadius + x) + z * z) / (rho + majorRadius);
  return Math.hypot(delta, y) - radius;
}
