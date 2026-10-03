// Standalone MCG 2003 eq.15-19 CSF prototype, NOT runtime integration.
// SI units: h meters, mass kg, sigma N/m, normal threshold 1/m.
// All pairs (including self); host MUST separate the four dispatches.
// This discretization can drift momentum; no mean subtraction or force clamp.
struct Params { control: vec4u, physical: vec4f }
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> positions: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> densities: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> candidate: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> status: array<atomic<u32>, 4>;
@group(0) @binding(5) var<storage, read_write> published: array<vec4f>;
@group(0) @binding(6) var<storage, read> frozen: array<vec4f>;
fn finite(x: f32) -> bool { return abs(x) <= 3.4028234663852886e38; }
fn finite3(v: vec3f) -> bool { return all(abs(v) <= vec3f(3.4028234663852886e38)); }
fn finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(3.4028234663852886e38)); }
fn validParticle(v: vec4f) -> bool { return finite4(v) && all(abs(v.xyz) <= vec3f(4096.0)); }
fn fail() { atomicOr(&status[0], 1u); }
fn amplitude() -> f32 {
  let h = params.physical.x;
  return (315.0 / (64.0 * 3.141592653589793)) / (h * h * h);
}
@compute @workgroup_size(64)
fn clearSurfaceTension(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i > 0u && i < 4u) { atomicStore(&status[i], 0u); }
  if (i != 0u) { return; }
  atomicStore(&status[0], 0u);
  let c = params.control;
  let p = params.physical;
  if (c.x > 512u || c.y == 0u || c.y > 512u ||
      c.z != 0u || c.w != 0u || !finite4(p) || p.x <= 0.0 ||
      p.y <= 0.0 || p.z < 0.0 || p.w < 0.0 ||
      arrayLength(&positions) < c.x || arrayLength(&positions) > 512u ||
      arrayLength(&densities) < c.x || arrayLength(&densities) > 512u ||
      arrayLength(&candidate) < c.x || arrayLength(&candidate) > 512u ||
      arrayLength(&published) < c.x || arrayLength(&published) > 512u ||
      arrayLength(&published) != arrayLength(&frozen)) { fail(); return; }
  let h2 = p.x * p.x;
  let h3 = h2 * p.x;
  let a = amplitude();
  let g = 6.0 * a / h2;
  if (!finite(h2) || h2 <= 0.0 || !finite(h3) || h3 <= 0.0 ||
      !finite(a) || a <= 0.0 || !finite(g) || g <= 0.0) { fail(); }
}
@compute @workgroup_size(64)
fn densitySurfaceTension(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.control.x || atomicLoad(&status[0]) != 0u) { return; }
  let pi = positions[i];
  if (!validParticle(pi)) { fail(); return; }
  let h2 = params.physical.x * params.physical.x;
  let a = amplitude();
  var rho = 0.0;
  for (var j = 0u; j < params.control.x; j++) {
    if (j >= params.control.y) { fail(); return; }
    let pj = positions[j];
    let d = pi.xyz - pj.xyz;
    let r2 = dot(d, d);
    let q2 = r2 / h2;
    if (!validParticle(pj) || !finite3(d) || !finite(r2) || !finite(q2)) { fail(); return; }
    if (q2 < 1.0) {
      let t = 1.0 - q2;
      let term = params.physical.y * (a * t * t * t);
      rho += term;
      if (!finite(term) || !finite(rho)) { fail(); return; }
    }
  }
  if (rho <= 0.0) { fail(); return; }
  densities[i] = vec4f(rho, 0.0, 0.0, 0.0);
  atomicAdd(&status[1], 1u);
}
@compute @workgroup_size(64)
fn forceSurfaceTension(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.control.x || atomicLoad(&status[0]) != 0u) { return; }
  if (atomicLoad(&status[1]) != params.control.x) { fail(); return; }
  let h2 = params.physical.x * params.physical.x;
  let coefficient = -6.0 * amplitude() / h2;
  var n = vec3f(0.0);
  var lap = 0.0;
  for (var j = 0u; j < params.control.x; j++) {
    if (j >= params.control.y) { fail(); return; }
    atomicAdd(&status[2], 1u); // All candidate records, not just in-support neighbors.
    let d = positions[i].xyz - positions[j].xyz;
    let q2 = dot(d, d) / h2;
    let rho = densities[j].x;
    if (!finite(q2) || !finite(rho) || rho <= 0.0) { fail(); return; }
    if (q2 < 1.0) {
      let t = 1.0 - q2;
      let volume = params.physical.y / rho;
      let gradient = coefficient * d * t * t;
      let curvature = coefficient * t * (3.0 - 7.0 * q2);
      n += volume * gradient;
      lap += volume * curvature;
      if (!finite(volume) || !finite3(gradient) || !finite(curvature) ||
          !finite3(n) || !finite(lap)) { fail(); return; }
    }
  }
  // Scaled length avoids overflowing/underflowing the squared normal.
  let scale = max(abs(n.x), max(abs(n.y), abs(n.z)));
  var norm = 0.0;
  if (scale > 0.0) {
    let unitScale = n / scale;
    norm = scale * sqrt(dot(unitScale, unitScale));
  }
  if (!finite(norm)) { fail(); return; }
  var acceleration = vec3f(0.0);
  if (params.physical.z != 0.0 && norm > params.physical.w) {
    let forceDensity = (-params.physical.z * lap) * (n / norm);
    acceleration = forceDensity / densities[i].x;
    if (!finite3(forceDensity) || !finite3(acceleration)) { fail(); return; }
  }
  candidate[i] = vec4f(acceleration, 0.0);
  atomicAdd(&status[3], 1u);
}
@compute @workgroup_size(64)
fn publishSurfaceTension(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&published)) { return; }
  // No status writes here: every lane observes the same final decision.
  let count = params.control.x;
  let accepted = atomicLoad(&status[0]) == 0u &&
    atomicLoad(&status[1]) == count && atomicLoad(&status[2]) == count * count &&
    atomicLoad(&status[3]) == count;
  if (accepted) {
    if (i < count) { published[i] = candidate[i]; }
  } else if (i < arrayLength(&frozen)) { published[i] = frozen[i]; }
}
