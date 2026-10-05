// Render partition only. Not solver mass transfer, wetting, or scene claim.
// Host MUST barrier between clearRouting, classifyRouting, packRouting, publishRouting.
// ABI 48B: count,capacity,words,0 then floorY,radius,tolerance,footprint,
// vesselRadius,maxVerticalSpeed,volumeM3,0. Combined u32 words=4+10*capacity:
// header[version1,count,bulkCount,filmCount], bulkIds n, filmIds n,
// bulkPositions n vec4f, filmDeposits n vec4f. Tails stay zero; count 0 is legal.
// Dispatch: clear 1 serial (cap 8192); classify ceil(max(1,count)/64);
// pack 1 serial (bulk IDs <=i, never overwrite unread tag); publish ceil(words/64).
// Status acceptance [0,count,filmCount,bulkCount]. Failure restores every frozen word.
struct Params {
  count: u32,
  capacity: u32,
  words: u32,
  reserved: u32,
  floorY: f32,
  radiusM: f32,
  contactToleranceM: f32,
  footprintM: f32,
  vesselRadiusM: f32,
  maxVerticalSpeedMps: f32,
  volumeM3: f32,
  padding: f32,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> positions: array<vec4f>;
@group(0) @binding(2) var<storage, read> velocities: array<vec4f>;
@group(0) @binding(3) var<storage, read> vessel: array<vec4f>;
@group(0) @binding(4) var<storage, read> rootStatus: array<u32>;
@group(0) @binding(5) var<storage, read_write> candidate: array<u32>;
@group(0) @binding(6) var<storage, read_write> status: array<atomic<u32>, 4>;
@group(0) @binding(7) var<storage, read_write> published: array<u32>;
@group(0) @binding(8) var<storage, read> frozen: array<u32>;

const F32_MAX: f32 = 3.4028234663852886e38;
const F32_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const F32_EPS: f32 = 1.1920928955078125e-7;
const LOCAL: f32 = 4096.0;
const MAX_COUNT: u32 = 8192u;
const FILM_TAG: u32 = 1u;

fn finite(v: f32) -> bool { return abs(v) <= F32_MAX; }
fn finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(F32_MAX)); }
fn fail() { atomicOr(&status[0], 1u); }
fn guard(v: f32) -> f32 { return 32.0 * F32_EPS * abs(v); }
fn storeVec4(base: u32, v: vec4f) {
  candidate[base] = bitcast<u32>(v.x);
  candidate[base + 1u] = bitcast<u32>(v.y);
  candidate[base + 2u] = bitcast<u32>(v.z);
  candidate[base + 3u] = bitcast<u32>(v.w);
}

// decodePublishedGlassPose; do not normalize.
fn poseOk() -> bool {
  if (arrayLength(&vessel) != 3u) { return false; }
  let position = vessel[0];
  let quaternion = vessel[1];
  let clock = vessel[2];
  if (!finite4(position) || !finite4(quaternion) || !finite4(clock)) { return false; }
  if (position.w != 0.0 || clock.z != 0.0 || clock.w != 0.0) { return false; }
  if (any(abs(position.xyz) > vec3f(LOCAL))) { return false; }
  let n2 = dot(quaternion, quaternion);
  let residualBound = max(1.0e-30, clock.x * F32_EPS);
  let decoded = clock.x + clock.y;
  if (abs(n2 - 1.0) > 2.0e-5) { return false; }
  if (clock.x < 0.0 || abs(clock.y) > residualBound || decoded < 0.0 || !finite(decoded)) {
    return false;
  }
  return true;
}

fn specOk() -> bool {
  let r = params.radiusM;
  let floorY = params.floorY;
  let tol = params.contactToleranceM;
  let foot = params.footprintM;
  let vr = params.vesselRadiusM;
  let vy = params.maxVerticalSpeedMps;
  let vol = params.volumeM3;
  if (!finite(r) || !finite(floorY) || !finite(tol) || !finite(foot) || !finite(vr)
      || !finite(vy) || !finite(vol) || params.padding != 0.0) { return false; }
  if (abs(floorY) > LOCAL || r < F32_MIN_NORMAL || r > 1.0 || foot < r || foot > 1.0
      || vr < F32_MIN_NORMAL || vr > 10.0 || tol < F32_MIN_NORMAL || !(tol < r)
      || vy < F32_MIN_NORMAL || vy > 10.0 || vol < F32_MIN_NORMAL || vol > 0.001) {
    return false;
  }
  let center = floorY + r;
  if (!finite(center) || !(center > floorY) || tol < guard(center)) { return false; }
  return true;
}

fn paramsOk() -> bool {
  let n = params.count;
  let cap = params.capacity;
  let words = params.words;
  if (params.reserved != 0u || cap < 1u || cap > MAX_COUNT || n > cap
      || words != 4u + 10u * cap) { return false; }
  if (!specOk() || !poseOk()) { return false; }
  if (arrayLength(&rootStatus) < 1u || rootStatus[0] != 0u) { return false; }
  if (arrayLength(&positions) < n || arrayLength(&positions) > cap) { return false; }
  if (arrayLength(&velocities) < n || arrayLength(&velocities) > cap) { return false; }
  if (arrayLength(&candidate) != words || arrayLength(&published) != words
      || arrayLength(&frozen) != words) { return false; }
  return true;
}

fn particleOk(p: vec4f, v: vec4f) -> bool {
  return finite4(p) && finite4(v) && p.w == 1.0 && v.w == 0.0 && all(abs(p.xyz) <= vec3f(LOCAL));
}

fn isFilm(p: vec4f, v: vec4f) -> bool {
  let center = params.floorY + params.radiusM;
  let guardY = guard(p.y) + guard(center);
  let vesselPos = vessel[0];
  let guardXZ = max(guard(p.x), guard(p.z)) + max(guard(vesselPos.x), guard(vesselPos.z));
  let nearGround = abs(p.y - center) + guardY < params.contactToleranceM;
  let slow = abs(v.y) + guard(v.y) < params.maxVerticalSpeedMps;
  // hypot(x-vessel.x,z-vessel.z)>boundRadius+footprint+guardXZ
  let distance = length(vec2f(p.x - vesselPos.x, p.z - vesselPos.z));
  let outside = distance > params.vesselRadiusM + params.footprintM + guardXZ;
  if (!finite(center) || !finite(distance) || !finite(guardY) || !finite(guardXZ)) { return false; }
  let filmPrecision = params.footprintM >= max(guard(p.x), guard(p.z));
  return nearGround && slow && outside && filmPrecision;
}

@compute @workgroup_size(64)
fn clearRouting(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u) { return; }
  let words = arrayLength(&candidate);
  for (var i = 0u; i < words; i++) { candidate[i] = 0u; }
  atomicStore(&status[0], 0u);
  atomicStore(&status[1], 0u);
  atomicStore(&status[2], 0u);
  atomicStore(&status[3], 0u);
  if (!paramsOk()) { fail(); }
}

@compute @workgroup_size(64)
fn classifyRouting(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (atomicLoad(&status[0]) != 0u) { return; }
  if (!paramsOk()) { fail(); return; }
  if (i >= params.count) { return; }
  if (i >= arrayLength(&positions) || i >= arrayLength(&velocities)) { fail(); return; }
  let p = positions[i];
  let v = velocities[i];
  if (!particleOk(p, v)) { fail(); return; }
  // Poison in inactive tails is ignored; uncertainty stays bulk (tag 0).
  if (isFilm(p, v)) { candidate[4u + i] = FILM_TAG; }
}

@compute @workgroup_size(64)
fn packRouting(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u) { return; }
  if (atomicLoad(&status[0]) != 0u) { return; }
  if (!paramsOk()) { fail(); return; }
  let n = params.count;
  let cap = params.capacity;
  var bulkCount = 0u;
  var filmCount = 0u;
  for (var i = 0u; i < n; i++) {
    let tag = candidate[4u + i];
    if (i >= arrayLength(&positions)) { fail(); return; }
    let p = positions[i];
    if (tag == FILM_TAG) {
      candidate[4u + cap + filmCount] = i;
      storeVec4(4u + 6u * cap + 4u * filmCount, vec4f(p.x, p.z, params.volumeM3, 0.0));
      filmCount += 1u;
    } else {
      // Compact bulk IDs at 4+bulkCount <= 4+i after the tag at 4+i was read.
      candidate[4u + bulkCount] = i;
      storeVec4(4u + 2u * cap + 4u * bulkCount, p);
      bulkCount += 1u;
    }
  }
  candidate[0] = 1u;
  candidate[1] = n;
  candidate[2] = bulkCount;
  candidate[3] = filmCount;
  // Classification tags shared the bulk-ID region. Clear their unused tail
  // only after all original tags have been consumed by the compaction loop.
  for (var i = bulkCount; i < cap; i++) { candidate[4u + i] = 0u; }
  atomicStore(&status[1], n);
  atomicStore(&status[2], filmCount);
  atomicStore(&status[3], bulkCount);
}

@compute @workgroup_size(64)
fn publishRouting(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&published)) { return; }
  let accepted = paramsOk() &&
    atomicLoad(&status[0]) == 0u &&
    atomicLoad(&status[1]) == params.count &&
    atomicLoad(&status[2]) + atomicLoad(&status[3]) == params.count;
  if (accepted) {
    published[i] = candidate[i];
  } else if (i < arrayLength(&frozen)) {
    published[i] = frozen[i];
  }
}
