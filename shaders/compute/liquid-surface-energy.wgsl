// Standalone Probst/Teschner 2024 eq.8-12 single-phase fluid-vapor energy prototype.
// NOT prior CSF and NOT runtime integration. Host MUST separate the four dispatches.
// SI: spacing m, mass kg, sigma N/m, epsilon dimensionless. All pairs including self.
// Force is the actual kernel gradient of surface energy; no cohesion clamp or mean subtraction.
struct Params { control: vec4u, physical: vec4f, reserved: vec4u }
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> positions: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> densities: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> candidate: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> status: array<atomic<u32>, 4>;
@group(0) @binding(5) var<storage, read_write> published: array<vec4f>;
@group(0) @binding(6) var<storage, read> frozen: array<vec4f>;
const PI: f32 = 3.141592653589793;
fn finite(x: f32) -> bool { return abs(x) <= 3.4028234663852886e38; }
fn finite3(v: vec3f) -> bool { return all(abs(v) <= vec3f(3.4028234663852886e38)); }
fn finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(3.4028234663852886e38)); }
fn validParticle(v: vec4f) -> bool { return finite4(v) && all(abs(v.xyz) <= vec3f(4096.0)); }
fn fail() { atomicOr(&status[0], 1u); }
fn support() -> f32 { return 3.0 * params.physical.x; }
fn volume() -> f32 {
  let s = params.physical.x;
  return s * s * s;
}
fn area() -> f32 {
  let s = params.physical.x;
  return PI * s * s / 4.0;
}
fn kernelPrefactor() -> f32 {
  let h = support();
  return 8.0 / (PI * h * h * h);
}
fn gradientPrefactor() -> f32 {
  let h = support();
  let h2 = h * h;
  return 8.0 / (PI * h2 * h2);
}
fn shape(q: f32) -> f32 {
  if (q < 0.5) {
    let q2 = q * q;
    return 1.0 - 6.0 * q2 + 6.0 * q2 * q;
  }
  let t = 1.0 - q;
  return 2.0 * t * t * t;
}
fn shapeDerivative(q: f32) -> f32 {
  if (q < 0.5) {
    return -12.0 * q + 18.0 * q * q;
  }
  let t = 1.0 - q;
  return -6.0 * t * t;
}
@compute @workgroup_size(64)
fn clearSurfaceTension(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i > 0u && i < 4u) { atomicStore(&status[i], 0u); }
  if (i != 0u) { return; }
  atomicStore(&status[0], 0u);
  let c = params.control;
  let p = params.physical;
  let r = params.reserved;
  if (c.x > 512u || c.y == 0u || c.y > 512u ||
      c.z != 0u || c.w != 0u ||
      r.x != 0u || r.y != 0u || r.z != 0u || r.w != 0u ||
      !finite4(p) || p.x <= 0.0 || p.y <= 0.0 || p.z < 0.0 || p.w <= 0.0 ||
      arrayLength(&positions) < c.x || arrayLength(&positions) > 512u ||
      arrayLength(&densities) < c.x || arrayLength(&densities) > 512u ||
      arrayLength(&candidate) < c.x || arrayLength(&candidate) > 512u ||
      arrayLength(&published) < c.x || arrayLength(&published) > 512u ||
      arrayLength(&published) != arrayLength(&frozen)) { fail(); return; }
  let h = support();
  let v0 = volume();
  let a0 = area();
  let w0 = kernelPrefactor();
  let g0 = gradientPrefactor();
  let epsilon2 = p.w * p.w;
  if (!finite(h) || h <= 0.0 || !finite(v0) || v0 <= 0.0 ||
      !finite(a0) || a0 <= 0.0 || !finite(w0) || w0 <= 0.0 ||
      !finite(g0) || g0 <= 0.0 || !finite(epsilon2) || epsilon2 <= 0.0) { fail(); }
}
@compute @workgroup_size(64)
fn densitySurfaceTension(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.control.x || atomicLoad(&status[0]) != 0u) { return; }
  let pi = positions[i];
  if (!validParticle(pi)) { fail(); return; }
  let h = support();
  let v0 = volume();
  let w0 = kernelPrefactor();
  var numberDensity = 0.0;
  for (var j = 0u; j < params.control.x; j++) {
    if (j >= params.control.y) { fail(); return; }
    let pj = positions[j];
    let d = pi.xyz - pj.xyz;
    let r2 = dot(d, d);
    if (!validParticle(pj) || !finite3(d) || !finite(r2)) { fail(); return; }
    let r = sqrt(r2);
    let q = r / h;
    if (!finite(r) || !finite(q)) { fail(); return; }
    if (q < 1.0) {
      let term = v0 * w0 * shape(q);
      numberDensity += term;
      if (!finite(term) || !finite(numberDensity)) { fail(); return; }
    }
  }
  let contribution = 1.0 - numberDensity;
  var weight = 0.0;
  if (contribution > 0.0) {
    weight = contribution / sqrt(contribution * contribution + params.physical.w * params.physical.w);
  }
  if (!finite(contribution) || !finite(weight)) { fail(); return; }
  densities[i] = vec4f(contribution, weight, 0.0, 0.0);
  atomicAdd(&status[1], 1u);
}
@compute @workgroup_size(64)
fn forceSurfaceTension(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.control.x || atomicLoad(&status[0]) != 0u) { return; }
  if (atomicLoad(&status[1]) != params.control.x) { fail(); return; }
  let pi = positions[i];
  let di = densities[i];
  if (!validParticle(pi) || !finite4(di)) { fail(); return; }
  let h = support();
  let v0 = volume();
  let a0 = area();
  let g0 = gradientPrefactor();
  let mass = params.physical.y;
  let sigma = params.physical.z;
  var acceleration = vec3f(0.0);
  for (var j = 0u; j < params.control.x; j++) {
    if (j >= params.control.y) { fail(); return; }
    atomicAdd(&status[2], 1u); // All candidate records, not just in-support neighbors.
    let pj = positions[j];
    let dj = densities[j];
    let delta = pi.xyz - pj.xyz;
    let r2 = dot(delta, delta);
    if (!validParticle(pj) || !finite4(dj) || !finite3(delta) || !finite(r2)) { fail(); return; }
    let r = sqrt(r2);
    let q = r / h;
    if (!finite(r) || !finite(q)) { fail(); return; }
    // Zero separation has a defined zero kernel gradient; skip singular delta/r.
    if (r > 0.0 && q < 1.0) {
      let weightSum = di.y + dj.y;
      let derivative = shapeDerivative(q);
      let scale = sigma * a0 * v0 * weightSum * g0 * derivative / (r * mass);
      let term = scale * delta;
      acceleration += term;
      if (!finite(weightSum) || !finite(derivative) || !finite(scale) ||
          !finite3(term) || !finite3(acceleration)) { fail(); return; }
    }
  }
  if (!finite3(acceleration)) { fail(); return; }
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
    // Success writes only the active prefix; inactive tail stays at initial values.
    // Zero-count therefore leaves the whole published buffer untouched.
    if (i < count) { published[i] = candidate[i]; }
  } else if (i < arrayLength(&frozen)) { published[i] = frozen[i]; }
}
