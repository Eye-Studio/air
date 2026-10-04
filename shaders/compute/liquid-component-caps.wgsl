// Render-only isolated-component cap packet. Assemble AFTER liquid-mass-cap.wgsl.
// Never writes solver particles. No freeze: mutated isolationStatus[0] must make
// downstream joint/tags reject, so partial caps cannot mix with coarse tags.
const CAP_F32_MAX: f32 = 3.4028234663852886e38;
const CAP_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const CAP_LOCAL_ABS: f32 = 4096.0;
const CAP_OUTPUT: u32 = 8194u;
const CAP_MAX_PARTICLES: u32 = 8192u;
const CAP_MIN_MASS: f32 = 1.0e-18;
const CAP_MAX_MASS: f32 = 0.5;
const CAP_REL_TOL: f32 = 2.0e-5;

struct CapParams {
  control: vec4u, // count, 0, 0, 0
  metric: vec4f,  // floorY, particleVolumeM3, freeRadiusM, influenceM
}

@group(0) @binding(0) var<uniform> caps: CapParams;
@group(0) @binding(1) var<storage, read> rawComponents: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> isolationStatus: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> capCandidate: array<vec4f>;

fn cap_finite(x: f32) -> bool { return abs(x) <= CAP_F32_MAX; }
fn cap_finite3(v: vec3f) -> bool { return cap_finite(v.x) && cap_finite(v.y) && cap_finite(v.z); }
fn cap_finite4(v: vec4f) -> bool { return cap_finite3(v.xyz) && cap_finite(v.w); }
fn cap_normal(x: f32) -> bool { return cap_finite(x) && abs(x) >= CAP_MIN_NORMAL; }

fn cap_fail() {
  if (arrayLength(&isolationStatus) > 0u) { atomicOr(&isolationStatus[0], 1u); }
}

fn cap_failed() -> bool {
  return arrayLength(&isolationStatus) < 4u || atomicLoad(&isolationStatus[0]) != 0u;
}

fn cap_coord_ok(p: vec4f) -> bool {
  return cap_finite4(p) && all(abs(p.xyz) <= vec3f(CAP_LOCAL_ABS));
}

fn cap_raw_metrics_ok(m: vec4f) -> bool {
  if (!cap_finite4(m)) { return false; }
  if (!cap_normal(m.x) || !(m.x > 0.0)) { return false; }
  if (!cap_normal(m.y) || !(m.y > 0.0) || m.y > 1.0) { return false; }
  if (!cap_normal(m.z) || !(m.z > 0.0) || !(m.z < m.y)) { return false; }
  if (m.w < 2.0 || m.w > 16.0 || floor(m.w) != m.w) { return false; }
  return true;
}

fn cap_volume_radius_ok() -> bool {
  let volume = caps.metric.y;
  let freeRadius = caps.metric.z;
  if (!(volume >= CAP_MIN_MASS && volume <= CAP_MAX_MASS)) { return false; }
  if (!cap_normal(freeRadius) || !(freeRadius > 0.0 && freeRadius <= 1.0)) { return false; }
  let achieved = massCapVolume(freeRadius, freeRadius);
  if (!cap_finite(achieved) || !(achieved > 0.0)) { return false; }
  return abs(achieved - volume) / volume <= CAP_REL_TOL;
}

fn cap_buffers_ok() -> bool {
  let count = caps.control.x;
  if (count > CAP_MAX_PARTICLES) { return false; }
  if (any(caps.control.yzw != vec3u(0u))) { return false; }
  if (!cap_finite4(caps.metric)) { return false; }
  if (!(abs(caps.metric.x) <= CAP_LOCAL_ABS)) { return false; }
  if (!cap_volume_radius_ok()) { return false; }
  if (!cap_normal(caps.metric.w)) { return false; }
  if (arrayLength(&rawComponents) < CAP_OUTPUT) { return false; }
  if (arrayLength(&isolationStatus) < 4u) { return false; }
  if (arrayLength(&capCandidate) < CAP_OUTPUT) { return false; }
  return true;
}

fn cap_ready() -> bool {
  return cap_buffers_ok() && !cap_failed();
}

@compute @workgroup_size(1)
fn prepareComponentCaps(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!cap_buffers_ok()) { cap_fail(); return; }
  if (atomicLoad(&isolationStatus[0]) != 0u) { cap_fail(); return; }
  let count = caps.control.x;
  if (atomicLoad(&isolationStatus[1]) != count) { cap_fail(); return; }
  let header = bitcast<vec4u>(rawComponents[0]);
  if (header.x != 1u || header.y != count || header.z > count || header.w != 0u) {
    cap_fail();
    return;
  }
  if (atomicLoad(&isolationStatus[3]) != header.z) { cap_fail(); return; }
  let rawMetrics = rawComponents[1];
  if (!cap_raw_metrics_ok(rawMetrics)) { cap_fail(); return; }
  if (bitcast<u32>(caps.metric.w) != bitcast<u32>(rawMetrics.y)
    || bitcast<u32>(caps.metric.z) != bitcast<u32>(rawMetrics.z)) {
    cap_fail();
    return;
  }
  var eligible = 0u;
  for (var i = 0u; i < count; i++) {
    let rec = rawComponents[2u + i];
    if (!cap_coord_ok(rec) || (rec.w != 0.0 && rec.w != 1.0)) { cap_fail(); return; }
    if (rec.w == 1.0) { eligible = eligible + 1u; }
  }
  if (eligible != header.z) { cap_fail(); return; }
  for (var i = count; i < CAP_MAX_PARTICLES; i++) {
    if (any(rawComponents[2u + i] != vec4f(0.0))) { cap_fail(); return; }
  }
}

@compute @workgroup_size(64)
fn buildComponentCaps(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= CAP_OUTPUT) { return; }
  if (i >= arrayLength(&capCandidate)) { return; }
  let failed = !cap_ready();
  let count = caps.control.x;
  if (failed || i < 2u || i >= 2u + count) {
    capCandidate[i] = vec4f(0.0);
    return;
  }
  let rec = rawComponents[i];
  var radius = 0.0;
  if (rec.w == 1.0) {
    let recon = massCapReconstruct(rec.xyz, caps.metric.x, caps.metric.y);
    if (recon.w != 1.0) { cap_fail(); return; }
    radius = recon.x;
  }
  capCandidate[i] = vec4f(rec.xyz, radius);
}

@compute @workgroup_size(1)
fn finalizeComponentCaps(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!cap_ready()) { cap_fail(); return; }
  let count = caps.control.x;
  var eligible = 0u;
  for (var i = 0u; i < count; i++) {
    let raw = rawComponents[2u + i];
    let rec = capCandidate[2u + i];
    if (any(rec.xyz != raw.xyz) || !cap_coord_ok(rec) || rec.w < 0.0) { cap_fail(); return; }
    if (rec.w == 0.0) {
      if (raw.w == 1.0) { cap_fail(); return; }
      continue;
    }
    if (raw.w != 1.0) { cap_fail(); return; }
    let recon = massCapReconstruct(raw.xyz, caps.metric.x, caps.metric.y);
    if (recon.w != 1.0 || rec.w != recon.x) { cap_fail(); return; }
    eligible = eligible + 1u;
  }
  for (var i = count; i < CAP_MAX_PARTICLES; i++) {
    if (any(capCandidate[2u + i] != vec4f(0.0))) { cap_fail(); return; }
  }
  if (any(capCandidate[0] != vec4f(0.0)) || any(capCandidate[1] != vec4f(0.0))) {
    cap_fail();
    return;
  }
  if (cap_failed()) { return; }
  if (eligible != atomicLoad(&isolationStatus[3])) { cap_fail(); return; }
  capCandidate[0] = bitcast<vec4f>(vec4u(2u, count, eligible, 0u));
  capCandidate[1] = caps.metric;
}
