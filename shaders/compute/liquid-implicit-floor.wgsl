// Bounded implicit finite-floor force. Not CSR, wetting, pour, or GPU acceptance.
// Host MUST barrier between the five entries. Candidate stores force N.
// ABI 96B: control(countF,countB,maxRealVisits,0), physical(spacing,epsilon,0,0),
// gamma(gammaFV,gammaFB,gammaBV,gammaBF) J/m^2, reserved u32 zero,
// floor(floorY,anchorX,anchorZ,0), limits(capacity,729,0,0).
// countF<=512, n=countF+countB<=capacity<=2048. Virtual cache is per-real 9^3.
// Dispatch: clear 1x64; real/force ceil(n/64); virtual (12,n); publish ceil(capacity/64).
struct Params {
  control: vec4u,
  physical: vec4f,
  gamma: vec4f,
  reserved: vec4u,
  floor: vec4f,
  limits: vec4u,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> positions: array<vec4f>;
@group(0) @binding(2) var<storage, read> volumes: array<f32>;
@group(0) @binding(3) var<storage, read_write> densities: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> virtualDensities: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> candidate: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> status: array<atomic<u32>, 4>;
@group(0) @binding(7) var<storage, read_write> published: array<vec4f>;
@group(0) @binding(8) var<storage, read> frozen: array<vec4f>;
const PI: f32 = 3.141592653589793;
const F32_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const F32_EPS: f32 = 1.1920928955078125e-7;
const CLOSED_ULPS: f32 = 8.0;
const I32_MIN_F: f32 = -2147483648.0;
const I32_MAX_BOUND: f32 = 2147483648.0;
const QUERY_SLOTS: u32 = 729u;
__IMPLICIT_FLOOR_FN_finite__
__IMPLICIT_FLOOR_FN_finite3__
__IMPLICIT_FLOOR_FN_finite4__
__IMPLICIT_FLOOR_FN_validParticle__
__IMPLICIT_FLOOR_FN_support__
__IMPLICIT_FLOOR_FN_shape__
__IMPLICIT_FLOOR_FN_shapeDerivative__
__IMPLICIT_FLOOR_FN_softWeight__
__IMPLICIT_FLOOR_FN_pairWeight__
__IMPLICIT_FLOOR_FN_closedBall__
fn fail() { atomicOr(&status[0], 1u); }
fn volume() -> f32 {
  let s = params.physical.x;
  return s * s * s;
}
fn kernelScale() -> f32 {
  return 8.0 / (27.0 * PI);
}
fn combinedCount() -> u32 {
  let f = params.control.x;
  let b = params.control.y;
  if (f > 512u || b > params.limits.x) { return 0xffffffffu; }
  let n = f + b;
  if (n > params.limits.x || n > 2048u) { return 0xffffffffu; }
  return n;
}
fn localOk(p: vec3f) -> bool {
  return finite3(p) && all(abs(p) <= vec3f(4096.0));
}
fn precisionOk(p: vec3f) -> bool {
  let s = params.physical.x;
  let mag = max(max(abs(p.x), abs(p.y)), max(abs(p.z),
    max(abs(params.floor.x), max(abs(params.floor.y), abs(params.floor.z)))));
  return finite(s) && finite(mag) && !(s < 32.0 * F32_EPS * mag);
}
fn slotOffset(slot: u32) -> vec3i {
  let lx = slot % 9u;
  let ly = (slot / 9u) % 9u;
  let lz = slot / 81u;
  return vec3i(i32(lx) - 4, i32(ly) - 4, i32(lz) - 4);
}
fn latticeBase(relative: f32, spacing: f32) -> vec2i {
  let invalid = vec2i(1, 0);
  if (!finite(relative) || !finite(spacing) || !(spacing > 0.0)) { return invalid; }
  let q = relative / spacing - 0.5;
  if (!finite(q)) { return invalid; }
  if (q < I32_MIN_F + 4.0 || q >= I32_MAX_BOUND - 4.0) { return invalid; }
  return vec2i(0, i32(floor(q)));
}
fn voxelCenter(ix: i32, iy: i32, iz: i32) -> vec3f {
  let s = params.physical.x;
  let hx = f32(ix) + 0.5;
  let hy = f32(iy) + 0.5;
  let hz = f32(iz) + 0.5;
  return vec3f(
    params.floor.y + hx * s,
    params.floor.x - hy * s,
    params.floor.z + hz * s
  );
}
fn realStencil(p: vec3f, s: f32, slot: u32) -> vec4i {
  let bx = latticeBase(p.x - params.floor.y, s);
  let by = latticeBase(params.floor.x - p.y, s);
  let bz = latticeBase(p.z - params.floor.z, s);
  if (bx.x != 0 || by.x != 0 || bz.x != 0) { return vec4i(1, 0, 0, 0); }
  let o = slotOffset(slot);
  return vec4i(0, bx.y + o.x, by.y + o.y, bz.y + o.z);
}
fn floorAdmitted(center: vec3f, radius: f32) -> vec2u {
  let countF = params.control.x;
  if (!localOk(center) || !finite(radius) || !(radius > 0.0)) { return vec2u(1u, 0u); }
  for (var j = 0u; j < countF; j++) {
    if (j >= params.control.z || j >= arrayLength(&positions)) { return vec2u(1u, 0u); }
    let pj = positions[j];
    if (!validParticle(pj) || !precisionOk(pj.xyz)) { return vec2u(1u, 0u); }
    let delta = center - pj.xyz;
    let d2 = dot(delta, delta);
    let band = radius * (1.0 + CLOSED_ULPS * F32_EPS);
    let band2 = band * band;
    if (!finite3(delta) || !finite(d2) || !finite(band) || !finite(band2) || !(band > 0.0)) {
      return vec2u(1u, 0u);
    }
    if (closedBall(center, pj.xyz, radius)) { return vec2u(0u, 1u); }
  }
  return vec2u(0u, 0u);
}
fn floorAdmittedKnown(center: vec3f, radius: f32, witness: u32) -> vec2u {
  // clearImplicitFloor validates every real particle before this pass. A fluid
  // witness uses the same closed-ball predicate; misses retain exhaustive search.
  if (witness < params.control.x && witness < params.control.z && witness < arrayLength(&positions)) {
    if (!localOk(center) || !finite(radius) || !(radius > 0.0)) { return vec2u(1u, 0u); }
    let pj = positions[witness];
    if (!validParticle(pj) || !precisionOk(pj.xyz)) { return vec2u(1u, 0u); }
    if (closedBall(center, pj.xyz, radius)) { return vec2u(0u, 1u); }
  }
  return floorAdmitted(center, radius);
}
fn volumeRatio(i: u32, v0: f32) -> vec2f {
  if (i >= arrayLength(&volumes) || !finite(v0) || v0 < F32_MIN_NORMAL) {
    return vec2f(0.0, 1.0);
  }
  let vi = volumes[i];
  let ratio = vi / v0;
  if (!finite(vi) || vi < F32_MIN_NORMAL || !finite(ratio) || ratio < F32_MIN_NORMAL) {
    return vec2f(0.0, 1.0);
  }
  return vec2f(ratio, 0.0);
}
fn kernelDelta(delta: vec3f, h: f32, wScaled: f32, ratio: f32) -> vec2f {
  let r2 = dot(delta, delta);
  if (!finite3(delta) || !finite(r2) || !finite(ratio) || ratio < F32_MIN_NORMAL) {
    return vec2f(0.0, 1.0);
  }
  if (any(delta != vec3f(0.0)) && r2 < F32_MIN_NORMAL) { return vec2f(0.0, 1.0); }
  let r = sqrt(r2);
  let q = r / h;
  if (!finite(r) || !finite(q) || !finite(h) || !(h > 0.0)) { return vec2f(0.0, 1.0); }
  if (r >= h || q >= 1.0) { return vec2f(0.0, 0.0); }
  let term = wScaled * ratio * shape(q);
  if (!finite(term)) { return vec2f(0.0, 1.0); }
  return vec2f(term, 0.0);
}

@compute @workgroup_size(64)
fn clearImplicitFloor(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i > 0u && i < 4u) { atomicStore(&status[i], 0u); }
  if (i != 0u) { return; }
  atomicStore(&status[0], 0u);
  let c = params.control;
  let p = params.physical;
  let g = params.gamma;
  let r = params.reserved;
  let fl = params.floor;
  let lim = params.limits;
  let n = combinedCount();
  let cap = lim.x;
  if (n == 0xffffffffu || c.z == 0u || c.z > 2048u || n > c.z ||
      c.w != 0u ||
      r.x != 0u || r.y != 0u || r.z != 0u || r.w != 0u ||
      !finite4(p) || p.x <= 0.0 || p.y <= 0.0 || p.z != 0.0 || p.w != 0.0 ||
      !finite4(g) || g.x < 0.0 || g.y < 0.0 || g.z < 0.0 || g.w < 0.0 ||
      !finite4(fl) || fl.w != 0.0 ||
      abs(fl.x) > 4096.0 || abs(fl.y) > 4096.0 || abs(fl.z) > 4096.0 ||
      cap < n || cap > 2048u || cap == 0u ||
      lim.y != QUERY_SLOTS || lim.z != 0u || lim.w != 0u ||
      arrayLength(&positions) < n || arrayLength(&positions) > 2048u ||
      arrayLength(&volumes) < n || arrayLength(&volumes) > 2048u ||
      arrayLength(&densities) < n || arrayLength(&densities) > 2048u ||
      arrayLength(&candidate) < n || arrayLength(&candidate) > 2048u ||
      arrayLength(&virtualDensities) != cap * QUERY_SLOTS ||
      arrayLength(&published) < cap || arrayLength(&published) > 2048u ||
      arrayLength(&published) != arrayLength(&frozen)) { fail(); return; }
  let h = support();
  let v0 = volume();
  let wScaled = kernelScale();
  let forcePrefactor = 2.0 * params.physical.x / 81.0;
  let radius = 6.0 * p.x;
  let epsilon2 = p.y * p.y;
  if (!finite(h) || h <= 0.0 || !finite(v0) || v0 < F32_MIN_NORMAL ||
      !finite(wScaled) || wScaled <= 0.0 || !finite(forcePrefactor) ||
      !finite(radius) || radius <= 0.0 || !finite(epsilon2) || epsilon2 <= 0.0 ||
      !precisionOk(vec3f(fl.y, fl.x, fl.z))) { fail(); return; }
  for (var j = 0u; j < n; j++) {
    if (j >= arrayLength(&positions) || j >= arrayLength(&volumes)) { fail(); return; }
    let pj = positions[j];
    if (!validParticle(pj) || !precisionOk(pj.xyz)) { fail(); return; }
    let ratio = volumeRatio(j, v0);
    if (ratio.y != 0.0) { fail(); return; }
  }
}

@compute @workgroup_size(64)
fn densityImplicitReal(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let n = combinedCount();
  if (n == 0xffffffffu) { fail(); return; }
  if (i >= n || atomicLoad(&status[0]) != 0u) { return; }
  let pi = positions[i];
  let s = params.physical.x;
  let h = support();
  let v0 = volume();
  let wScaled = kernelScale();
  let ratioI = volumeRatio(i, v0);
  if (!validParticle(pi) || !precisionOk(pi.xyz) || ratioI.y != 0.0 ||
      !finite(h) || h <= 0.0 || !finite(wScaled)) { fail(); return; }
  let countF = params.control.x;
  var sumF = 0.0;
  var sumB = 0.0;
  for (var j = 0u; j < n; j++) {
    if (j >= params.control.z) { fail(); return; }
    let pj = positions[j];
    let ratioJ = volumeRatio(j, v0);
    if (!validParticle(pj) || ratioJ.y != 0.0) { fail(); return; }
    let term = kernelDelta(pi.xyz - pj.xyz, h, wScaled, ratioJ.x);
    if (term.y != 0.0) { fail(); return; }
    if (j < countF) { sumF += term.x; } else { sumB += term.x; }
    if (!finite(sumF) || !finite(sumB)) { fail(); return; }
  }
  let radius = 6.0 * s;
  for (var slot = 0u; slot < QUERY_SLOTS; slot++) {
    let cell = realStencil(pi.xyz, s, slot);
    if (cell.x != 0) { fail(); return; }
    if (cell.z < 0) { continue; }
    let c = voxelCenter(cell.y, cell.z, cell.w);
    if (!localOk(c)) { fail(); return; }
    let delta = pi.xyz - c;
    let r2 = dot(delta, delta);
    if (!finite3(delta) || !finite(r2)) { fail(); return; }
    if (any(delta != vec3f(0.0)) && r2 < F32_MIN_NORMAL) { fail(); return; }
    if (r2 >= h * h) { continue; }
    let hit = floorAdmittedKnown(c, radius, i);
    if (hit.x != 0u) { fail(); return; }
    if (hit.y == 0u) { continue; }
    let term = kernelDelta(delta, h, wScaled, 1.0);
    if (term.y != 0.0) { fail(); return; }
    sumB += term.x;
    if (!finite(sumB)) { fail(); return; }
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
fn densityImplicitFloor(@builtin(global_invocation_id) id: vec3u) {
  let slot = id.x;
  let node = id.y;
  let n = combinedCount();
  if (n == 0xffffffffu) { fail(); return; }
  if (slot >= QUERY_SLOTS || node >= n || atomicLoad(&status[0]) != 0u) { return; }
  let index = node * QUERY_SLOTS + slot;
  if (index >= arrayLength(&virtualDensities)) { fail(); return; }
  let pi = positions[node];
  let s = params.physical.x;
  let h = support();
  let v0 = volume();
  let wScaled = kernelScale();
  if (!validParticle(pi) || !precisionOk(pi.xyz) || !finite(h) || h <= 0.0 ||
      !finite(v0) || v0 < F32_MIN_NORMAL || !finite(wScaled)) { fail(); return; }
  let cell = realStencil(pi.xyz, s, slot);
  if (cell.x != 0) { fail(); return; }
  if (cell.z < 0) {
    virtualDensities[index] = vec4f(0.0);
    atomicAdd(&status[2], 1u);
    return;
  }
  let q = voxelCenter(cell.y, cell.z, cell.w);
  if (!localOk(q)) { fail(); return; }
  let toReal = pi.xyz - q;
  let r2q = dot(toReal, toReal);
  if (!finite3(toReal) || !finite(r2q)) { fail(); return; }
  if (any(toReal != vec3f(0.0)) && r2q < F32_MIN_NORMAL) { fail(); return; }
  if (r2q >= h * h) {
    virtualDensities[index] = vec4f(0.0);
    atomicAdd(&status[2], 1u);
    return;
  }
  let radius = 6.0 * s;
  let selfHit = floorAdmittedKnown(q, radius, node);
  if (selfHit.x != 0u) { fail(); return; }
  if (selfHit.y == 0u) {
    virtualDensities[index] = vec4f(0.0);
    atomicAdd(&status[2], 1u);
    return;
  }
  let countF = params.control.x;
  var sumF = 0.0;
  var sumB = 0.0;
  for (var j = 0u; j < n; j++) {
    if (j >= params.control.z) { fail(); return; }
    let pj = positions[j];
    let ratioJ = volumeRatio(j, v0);
    if (!validParticle(pj) || ratioJ.y != 0.0) { fail(); return; }
    let term = kernelDelta(q - pj.xyz, h, wScaled, ratioJ.x);
    if (term.y != 0.0) { fail(); return; }
    if (j < countF) { sumF += term.x; } else { sumB += term.x; }
    if (!finite(sumF) || !finite(sumB)) { fail(); return; }
  }
  for (var nslot = 0u; nslot < QUERY_SLOTS; nslot++) {
    let o = slotOffset(nslot);
    let ix = cell.y + o.x;
    let iy = cell.z + o.y;
    let iz = cell.w + o.z;
    if (iy < 0) { continue; }
    let c = voxelCenter(ix, iy, iz);
    if (!localOk(c)) { fail(); return; }
    let delta = q - c;
    let r2 = dot(delta, delta);
    if (!finite3(delta) || !finite(r2)) { fail(); return; }
    if (any(delta != vec3f(0.0)) && r2 < F32_MIN_NORMAL) { fail(); return; }
    if (r2 >= h * h) { continue; }
    let hit = floorAdmittedKnown(c, radius, node);
    if (hit.x != 0u) { fail(); return; }
    if (hit.y == 0u) { continue; }
    let term = kernelDelta(delta, h, wScaled, 1.0);
    if (term.y != 0.0) { fail(); return; }
    sumB += term.x;
    if (!finite(sumB)) { fail(); return; }
  }
  let vapor = 1.0 - sumF - sumB;
  let other = sumF;
  let epsilon = params.physical.y;
  let weightVapor = softWeight(vapor, epsilon);
  let weightOther = softWeight(other, epsilon);
  if (!finite(vapor) || !finite(other) || !finite(weightVapor) || !finite(weightOther)) { fail(); return; }
  virtualDensities[index] = vec4f(vapor, weightVapor, other, weightOther);
  atomicAdd(&status[2], 1u);
}

@compute @workgroup_size(64)
fn forceImplicitFloor(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let n = combinedCount();
  if (n == 0xffffffffu) { fail(); return; }
  if (i >= n || atomicLoad(&status[0]) != 0u) { return; }
  let needV = n * QUERY_SLOTS;
  if (atomicLoad(&status[1]) != n || atomicLoad(&status[2]) != needV) { fail(); return; }
  let pi = positions[i];
  let di = densities[i];
  let s = params.physical.x;
  let h = support();
  let v0 = volume();
  let ratioI = volumeRatio(i, v0);
  let forcePrefactor = 2.0 * params.physical.x / 81.0;
  if (!validParticle(pi) || !finite4(di) || !precisionOk(pi.xyz) || ratioI.y != 0.0 ||
      !finite(h) || h <= 0.0 || !finite(forcePrefactor)) { fail(); return; }
  var force = vec3f(0.0);
  for (var j = 0u; j < n; j++) {
    if (j >= params.control.z) { fail(); return; }
    let pj = positions[j];
    let dj = densities[j];
    let ratioJ = volumeRatio(j, v0);
    if (!validParticle(pj) || !finite4(dj) || ratioJ.y != 0.0) { fail(); return; }
    let delta = pi.xyz - pj.xyz;
    let r2 = dot(delta, delta);
    if (!finite3(delta) || !finite(r2)) { fail(); return; }
    if (any(delta != vec3f(0.0)) && r2 < F32_MIN_NORMAL) { fail(); return; }
    let r = sqrt(r2);
    let q = r / h;
    if (!finite(r) || !finite(q)) { fail(); return; }
    if (r > 0.0 && q < 1.0) {
      let wPair = pairWeight(i, j, di, dj);
      let derivative = shapeDerivative(q);
      let pairRatio = ratioI.x * ratioJ.x;
      if (!finite(pairRatio) || pairRatio < F32_MIN_NORMAL) { fail(); return; }
      let weightedPrefactor = forcePrefactor * pairRatio;
      if (!finite(weightedPrefactor) || weightedPrefactor < F32_MIN_NORMAL) { fail(); return; }
      let scale = weightedPrefactor * wPair * derivative;
      if (wPair != 0.0 && derivative != 0.0 && abs(scale) < F32_MIN_NORMAL) { fail(); return; }
      let term = scale * (delta / r);
      force += term;
      if (!finite(wPair) || !finite(derivative) || !finite(scale) ||
          !finite3(term) || !finite3(force)) { fail(); return; }
    }
  }
  let radius = 6.0 * s;
  let jFloor = n;
  for (var slot = 0u; slot < QUERY_SLOTS; slot++) {
    let cell = realStencil(pi.xyz, s, slot);
    if (cell.x != 0) { fail(); return; }
    if (cell.z < 0) { continue; }
    let c = voxelCenter(cell.y, cell.z, cell.w);
    if (!localOk(c)) { fail(); return; }
    let delta = pi.xyz - c;
    let r2 = dot(delta, delta);
    if (!finite3(delta) || !finite(r2)) { fail(); return; }
    if (any(delta != vec3f(0.0)) && r2 < F32_MIN_NORMAL) { fail(); return; }
    if (r2 >= h * h) { continue; }
    let hit = floorAdmittedKnown(c, radius, i);
    if (hit.x != 0u) { fail(); return; }
    if (hit.y == 0u) { continue; }
    let index = i * QUERY_SLOTS + slot;
    if (index >= arrayLength(&virtualDensities)) { fail(); return; }
    let dj = virtualDensities[index];
    let r = sqrt(r2);
    let q = r / h;
    if (!finite4(dj) || !finite(r) || !finite(q)) { fail(); return; }
    if (r > 0.0 && q < 1.0) {
      let wPair = pairWeight(i, jFloor, di, dj);
      let derivative = shapeDerivative(q);
      let pairRatio = ratioI.x * 1.0;
      if (!finite(pairRatio) || pairRatio < F32_MIN_NORMAL) { fail(); return; }
      let weightedPrefactor = forcePrefactor * pairRatio;
      if (!finite(weightedPrefactor) || weightedPrefactor < F32_MIN_NORMAL) { fail(); return; }
      let scale = weightedPrefactor * wPair * derivative;
      if (wPair != 0.0 && derivative != 0.0 && abs(scale) < F32_MIN_NORMAL) { fail(); return; }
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
fn publishImplicitFloor(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&published)) { return; }
  // No status writes here: every lane observes the same final decision.
  let count = combinedCount();
  let accepted = count != 0xffffffffu &&
    params.limits.y == QUERY_SLOTS &&
    atomicLoad(&status[0]) == 0u &&
    atomicLoad(&status[1]) == count &&
    atomicLoad(&status[2]) == count * QUERY_SLOTS &&
    atomicLoad(&status[3]) == count;
  if (accepted) {
    // Success writes only the active prefix; inactive tail stays at initial values.
    // Zero-count therefore leaves the whole published buffer untouched.
    if (i < count) { published[i] = candidate[i]; }
  } else if (i < arrayLength(&frozen)) { published[i] = frozen[i]; }
}
