// Standalone Probst/Teschner 2024 eq.8-12 fluid+solid energy gradient.
// NOT wetting/contact-angle acceptance and NOT solver/runtime integration.
// Host MUST separate the four dispatches. Candidate stores force N, not acceleration.
// ABI 64B: control(countF,countB,maxVisits,0), physical(spacing,epsilon,0,0),
// gamma(gammaFV,gammaFB,gammaBV,gammaBF) J/m^2, reserved u32 zero.
struct Params { control: vec4u, physical: vec4f, gamma: vec4f, reserved: vec4u }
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
fn softWeight(c: f32, epsilon: f32) -> f32 {
  if (c <= 0.0) { return 0.0; }
  return c / sqrt(c * c + epsilon * epsilon);
}
fn combinedCount() -> u32 {
  let f = params.control.x;
  let b = params.control.y;
  if (f > 512u || b > 512u) { return 0xffffffffu; }
  let n = f + b;
  if (n > 512u) { return 0xffffffffu; }
  return n;
}
fn pairWeight(i: u32, j: u32, di: vec4f, dj: vec4f) -> f32 {
  let countF = params.control.x;
  let g = params.gamma;
  let fluidI = i < countF;
  let fluidJ = j < countF;
  if (fluidI && fluidJ) { return g.x * (di.y + dj.y); }
  if (!fluidI && !fluidJ) { return g.z * (di.y + dj.y); }
  if (fluidI) { return g.x * di.y + g.z * dj.y - g.y * di.w - g.w * dj.w; }
  return g.x * dj.y + g.z * di.y - g.y * dj.w - g.w * di.w;
}
@compute @workgroup_size(64)
fn clearSurfaceTension(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i > 0u && i < 4u) { atomicStore(&status[i], 0u); }
  if (i != 0u) { return; }
  atomicStore(&status[0], 0u);
  let c = params.control;
  let p = params.physical;
  let g = params.gamma;
  let r = params.reserved;
  let n = combinedCount();
  if (n == 0xffffffffu || c.z == 0u || c.z > 512u || n > c.z ||
      c.w != 0u ||
      r.x != 0u || r.y != 0u || r.z != 0u || r.w != 0u ||
      !finite4(p) || p.x <= 0.0 || p.y <= 0.0 || p.z != 0.0 || p.w != 0.0 ||
      !finite4(g) || g.x < 0.0 || g.y < 0.0 || g.z < 0.0 || g.w < 0.0 ||
      arrayLength(&positions) < n || arrayLength(&positions) > 512u ||
      arrayLength(&densities) < n || arrayLength(&densities) > 512u ||
      arrayLength(&candidate) < n || arrayLength(&candidate) > 512u ||
      arrayLength(&published) < n || arrayLength(&published) > 512u ||
      arrayLength(&published) != arrayLength(&frozen)) { fail(); return; }
  let h = support();
  let v0 = volume();
  let a0 = area();
  let w0 = kernelPrefactor();
  let g0 = gradientPrefactor();
  let epsilon2 = p.y * p.y;
  if (!finite(h) || h <= 0.0 || !finite(v0) || v0 <= 0.0 ||
      !finite(a0) || a0 <= 0.0 || !finite(w0) || w0 <= 0.0 ||
      !finite(g0) || g0 <= 0.0 || !finite(epsilon2) || epsilon2 <= 0.0) { fail(); }
}
@compute @workgroup_size(64)
fn densitySurfaceTension(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let n = combinedCount();
  if (n == 0xffffffffu) { fail(); return; }
  if (i >= n || atomicLoad(&status[0]) != 0u) { return; }
  let pi = positions[i];
  if (!validParticle(pi)) { fail(); return; }
  let h = support();
  let v0 = volume();
  let w0 = kernelPrefactor();
  let countF = params.control.x;
  var sumF = 0.0;
  var sumB = 0.0;
  for (var j = 0u; j < n; j++) {
    if (j >= params.control.z) { fail(); return; }
    let pj = positions[j];
    let d = pi.xyz - pj.xyz;
    let r2 = dot(d, d);
    if (!validParticle(pj) || !finite3(d) || !finite(r2)) { fail(); return; }
    if (any(d != vec3f(0.0)) && r2 < 1.1754943508222875e-38) { fail(); return; }
    let r = sqrt(r2);
    let q = r / h;
    if (!finite(r) || !finite(q)) { fail(); return; }
    if (q < 1.0) {
      let term = v0 * w0 * shape(q);
      if (j < countF) { sumF += term; } else { sumB += term; }
      if (!finite(term) || !finite(sumF) || !finite(sumB)) { fail(); return; }
    }
  }
  let vapor = 1.0 - sumF - sumB;
  var other = sumF;
  if (i < countF) { other = sumB; }
  let epsilon = params.physical.y;
  let weightVapor = softWeight(vapor, epsilon);
  let weightOther = softWeight(other, epsilon);
  if (!finite(vapor) || !finite(other) || !finite(weightVapor) || !finite(weightOther)) { fail(); return; }
  densities[i] = vec4f(vapor, weightVapor, other, weightOther);
  atomicAdd(&status[1], 1u);
}
@compute @workgroup_size(64)
fn forceSurfaceTension(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let n = combinedCount();
  if (n == 0xffffffffu) { fail(); return; }
  if (i >= n || atomicLoad(&status[0]) != 0u) { return; }
  if (atomicLoad(&status[1]) != n) { fail(); return; }
  let pi = positions[i];
  let di = densities[i];
  if (!validParticle(pi) || !finite4(di)) { fail(); return; }
  let h = support();
  // A*V*(8/(pi*h^4)) = 2*spacing/81 for h=3*spacing.
  // Cancel dimensions before evaluation; never form tiny A*V then amplify it.
  let forcePrefactor = 2.0 * params.physical.x / 81.0;
  var force = vec3f(0.0);
  for (var j = 0u; j < n; j++) {
    if (j >= params.control.z) { fail(); return; }
    atomicAdd(&status[2], 1u); // All candidate records, not just in-support neighbors.
    let pj = positions[j];
    let dj = densities[j];
    let delta = pi.xyz - pj.xyz;
    let r2 = dot(delta, delta);
    if (!validParticle(pj) || !finite4(dj) || !finite3(delta) || !finite(r2)) { fail(); return; }
    if (any(delta != vec3f(0.0)) && r2 < 1.1754943508222875e-38) { fail(); return; }
    let r = sqrt(r2);
    let q = r / h;
    if (!finite(r) || !finite(q)) { fail(); return; }
    // Zero separation has a defined zero kernel gradient; skip singular delta/r.
    if (r > 0.0 && q < 1.0) {
      let wPair = pairWeight(i, j, di, dj);
      let derivative = shapeDerivative(q);
      let scale = forcePrefactor * wPair * derivative;
      let term = scale * (delta / r);
      force += term;
      if (!finite(wPair) || !finite(derivative) || !finite(scale) ||
          !finite3(term) || !finite3(force)) { fail(); return; }
    }
  }
  if (!finite3(force)) { fail(); return; }
  candidate[i] = vec4f(force, 0.0);
  atomicAdd(&status[3], 1u);
}
@compute @workgroup_size(64)
fn publishSurfaceTension(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&published)) { return; }
  // No status writes here: every lane observes the same final decision.
  let count = combinedCount();
  let accepted = count != 0xffffffffu &&
    atomicLoad(&status[0]) == 0u &&
    atomicLoad(&status[1]) == count && atomicLoad(&status[2]) == count * count &&
    atomicLoad(&status[3]) == count;
  if (accepted) {
    // Success writes only the active prefix; inactive tail stays at initial values.
    // Zero-count therefore leaves the whole published buffer untouched.
    if (i < count) { published[i] = candidate[i]; }
  } else if (i < arrayLength(&frozen)) { published[i] = frozen[i]; }
}
