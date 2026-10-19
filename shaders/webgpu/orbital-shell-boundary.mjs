// Short, monotone continuation through a torus wall, not a whole-orbit ray query.
// The caller keeps the original ray and supplies its inner/outer boundary identity.
export const orbitalShellBoundaryWGSL = `
const ORBITAL_SHELL_MISS: u32 = 0u;
const ORBITAL_SHELL_HIT: u32 = 1u;
const ORBITAL_SHELL_UNRESOLVED: u32 = 2u;
struct OrbitalShellBoundary {
  point: vec3f,
  t: f32,
  normal: vec3f,
  error: f32,
  status: u32,
  feature: u32,
}

fn orbitalShellProfileLocal(p: vec3f, major: f32) -> vec2f {
  let rho = length(vec2f(major + p.x, p.z));
  let delta = fma(p.x, 2.0 * major + p.x, p.z * p.z) / (rho + major);
  return vec2f(delta, p.y);
}

fn orbitalShellGradientLocal(p: vec3f, major: f32) -> vec3f {
  let radial = normalize(vec2f(major + p.x, p.z));
  let profile = orbitalShellProfileLocal(p, major);
  return normalize(vec3f(profile.x * radial.x, profile.y, profile.x * radial.y));
}

fn orbitalShellBoundaryLocal(o: vec3f, d: vec3f, major: f32, radius: f32,
    feature: u32, tMin: f32, tMax: f32) -> OrbitalShellBoundary {
  var result: OrbitalShellBoundary;
  result.status = ORBITAL_SHELL_UNRESOLVED;
  // Restrict this near-wall solver's numerical contract; never return a false miss
  // for an arbitrary distant ray, a nonunit direction or an unknown boundary.
  if (!(major >= 10000.0 && major <= 100000000.0 && radius >= 8.0 && radius <= 2048.0
      && major > radius * 32.0 && all(abs(o) <= vec3f(4096.0))
      && all(abs(d) <= vec3f(1.001)) && abs(dot(d, d) - 1.0) <= 0.00002
      && (feature == 1u || feature == 2u) && tMin >= 0.0 && tMax > tMin && tMax <= 0.5)) {
    return result;
  }
  let profile0 = length(orbitalShellProfileLocal(o, major));
  let rho0 = length(vec2f(major + o.x, o.z));
  let reach = tMax * length(d);
  if (!(profile0 > reach && rho0 > reach)) { return result; }
  // The rationalized numerator can cancel at a large tangential offset. Its
  // absolute terms, not the small resulting profile, own the roundoff budget.
  let xBound = abs(o.x) + reach;
  let zBound = abs(o.z) + reach;
  let radialBudget = (xBound * (2.0 * major + xBound) + zBound * zBound) / (rho0 - reach + major);
  let residualError = 32.0 * 0.00000011920928955078125
    * max(radius, radialBudget + abs(o.y) + reach);
  let directionSlope = dot(orbitalShellGradientLocal(o, major), d);
  // Hessian norm of distance to a circular centreline is bounded by these
  // principal curvatures throughout the short segment. A positive lower bound
  // certifies one crossing at most; grazing/nonmonotone rays remain unresolved.
  let curvature = (1.0 / (profile0 - reach) + 1.0 / (rho0 - reach)) * dot(d, d);
  let slopeError = 8.0 * residualError / (profile0 - reach) + 0.00000762939453125;
  let slopeLower = abs(directionSlope) - tMax * curvature - slopeError;
  if (!(slopeLower > 0.25)) { return result; }
  let sign = select(-1.0, 1.0, directionSlope > 0.0);
  var lo = tMin;
  var hi = tMax;
  let first = sign * (length(orbitalShellProfileLocal(fma(d, vec3f(lo), o), major)) - radius);
  let last = sign * (length(orbitalShellProfileLocal(fma(d, vec3f(hi), o), major)) - radius);
  if (first > residualError || last < -residualError) {
    result.status = ORBITAL_SHELL_MISS;
    return result;
  }
  // A root too close to a clipping boundary is not a certified in-range hit.
  if (!(first < -residualError && last > residualError)) { return result; }
  for (var i = 0u; i < 24u; i++) {
    let mid = (lo + hi) * 0.5;
    let value = sign * (length(orbitalShellProfileLocal(fma(d, vec3f(mid), o), major)) - radius);
    if (value < 0.0) { lo = mid; } else { hi = mid; }
    if (hi - lo <= residualError * 0.125) { break; }
  }
  result.t = (lo + hi) * 0.5;
  result.point = fma(d, vec3f(result.t), o);
  let residual = abs(length(orbitalShellProfileLocal(result.point, major)) - radius);
  result.error = (residualError + residual) / slopeLower + (hi - lo) * 0.5;
  result.normal = orbitalShellGradientLocal(result.point, major) * select(-1.0, 1.0, feature == 2u);
  result.feature = feature;
  result.status = ORBITAL_SHELL_HIT;
  return result;
}
`;


