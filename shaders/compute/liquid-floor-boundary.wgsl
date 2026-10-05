// GPU adaptive fixed half-space floor voxel enumeration.
// Staging only: not wetting, solver, CSR, or puddle acceptance.
// Host barriers between clearFloor, enumerateFloor, linkFloor, selectFloor, publishFloor.
// ABI uniform 64B. Eight storage buffers; every entry calls layoutOk().
struct FloorParams {
  control: vec4u, // countF, candidateCapacity, hashCapacity, sampleCapacity
  metrics: vec4f, // spacing, floorY, anchorX, anchorZ
  bounds: vec4u,  // axisCandidates, maxChain, 0, 0
  reserved: vec4u,
}
@group(0) @binding(0) var<uniform> fp: FloorParams;
@group(0) @binding(1) var<storage, read> fluid: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> candidates: array<vec4i>;
@group(0) @binding(3) var<storage, read_write> links: array<u32>;
@group(0) @binding(4) var<storage, read_write> heads: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> selected: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> outPos: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> outVol: array<f32>;
@group(0) @binding(8) var<storage, read_write> status: array<atomic<u32>>;

const SENTINEL: u32 = 0xffffffffu;
const F32_MAX: f32 = 3.4028234663852886e38;
const F32_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const F32_EPS: f32 = 1.1920928955078125e-7;
const LOCAL: f32 = 4096.0;
const CLOSED_ULPS: f32 = 8.0;
const MAX_FLUID: u32 = 512u;
const MAX_CANDIDATE: u32 = 3000000u;
const MAX_SAMPLES: u32 = 65536u;
const AXIS_REQUIRED: u32 = 18u;
const I32_MIN_F: f32 = -2147483648.0;
const I32_MAX_BOUND: f32 = 2147483648.0;

fn finite(v: f32) -> bool { return abs(v) <= F32_MAX; }
fn finite3(v: vec3f) -> bool { return all(abs(v) <= vec3f(F32_MAX)); }
fn finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(F32_MAX)); }
fn normalPos(v: f32) -> bool { return finite(v) && v >= F32_MIN_NORMAL; }
fn power2(v: u32) -> bool { return v >= 1u && (v & (v - 1u)) == 0u; }
fn fail() {
  if (arrayLength(&status) >= 4u) { atomicOr(&status[0], 1u); }
}
fn ready() -> bool {
  if (arrayLength(&status) < 4u) { return false; }
  return atomicLoad(&status[0]) == 0u;
}
fn axis3() -> u32 {
  let a = fp.bounds.x;
  return a * a * a;
}
fn layoutOk() -> bool {
  let countF = fp.control.x;
  let cand = fp.control.y;
  let hashCap = fp.control.z;
  let samples = fp.control.w;
  var ok = true;
  if (arrayLength(&fluid) < countF) { ok = false; }
  if (arrayLength(&candidates) < cand) { ok = false; }
  if (arrayLength(&links) < cand) { ok = false; }
  if (arrayLength(&heads) < hashCap) { ok = false; }
  if (arrayLength(&selected) < cand + 1u) { ok = false; }
  if (arrayLength(&outPos) < samples) { ok = false; }
  if (arrayLength(&outVol) < samples) { ok = false; }
  if (arrayLength(&status) < 4u) { ok = false; }
  return ok;
}
fn paramsOk() -> bool {
  let countF = fp.control.x;
  let cand = fp.control.y;
  let hashCap = fp.control.z;
  let samples = fp.control.w;
  let s = fp.metrics.x;
  let floorY = fp.metrics.y;
  let ax = fp.metrics.z;
  let az = fp.metrics.w;
  let axis = fp.bounds.x;
  let maxChain = fp.bounds.y;
  if (countF > MAX_FLUID) { return false; }
  if (cand > MAX_CANDIDATE) { return false; }
  if (!power2(hashCap) || hashCap > 2097152u) { return false; }
  if (samples > MAX_SAMPLES) { return false; }
  if (axis != AXIS_REQUIRED) { return false; }
  if (maxChain < 1u || maxChain > MAX_CANDIDATE) { return false; }
  if (fp.bounds.z != 0u || fp.bounds.w != 0u) { return false; }
  if (any(fp.reserved != vec4u(0u))) { return false; }
  if (!normalPos(s)) { return false; }
  if (!finite(floorY) || !finite(ax) || !finite(az)) { return false; }
  if (abs(floorY) > LOCAL || abs(ax) > LOCAL || abs(az) > LOCAL) { return false; }
  let support = 3.0 * s;
  let radius = 6.0 * s;
  let vol = s * s * s;
  let band = 1.0 + CLOSED_ULPS * F32_EPS;
  let rBand = radius * band;
  if (!normalPos(support) || !normalPos(radius) || !normalPos(vol) || !normalPos(rBand)) { return false; }
  if (!finite(support) || !finite(radius) || !finite(vol) || !finite(rBand)) { return false; }
  let a3 = axis3();
  if (countF > 0u && a3 > 0xffffffffu / countF) { return false; }
  if (countF * a3 > cand) { return false; }
  if (!layoutOk()) { return false; }
  return true;
}
fn hashKey(ix: i32, iy: i32, iz: i32) -> u32 {
  var h = bitcast<u32>(ix) * 73856093u;
  h = h ^ (bitcast<u32>(iy) * 19349663u);
  h = h ^ (bitcast<u32>(iz) * 83492791u);
  return h;
}
fn f32ToI32(v: f32) -> i32 {
  return i32(v);
}
fn indexOk(v: f32) -> bool {
  return finite(v) && v >= I32_MIN_F && v < I32_MAX_BOUND;
}
fn latticeSpan(relative: f32, radius: f32, spacing: f32, clipY: bool) -> vec4i {
  let invalid = vec4i(1, 0, 0, 0);
  if (!finite(relative) || !finite(radius) || !finite(spacing) || !(spacing > 0.0)) {
    return invalid;
  }
  let lo = (relative - radius) / spacing - 0.5;
  let hi = (relative + radius) / spacing - 0.5;
  if (!finite(lo) || !finite(hi)) { return invalid; }
  let f0 = floor(min(lo, hi));
  let c1 = ceil(max(lo, hi));
  if (!indexOk(f0) || !indexOk(c1)) { return invalid; }
  if (f0 < I32_MIN_F + 2.0) { return invalid; }
  if (c1 >= I32_MAX_BOUND - 2.0) { return invalid; }
  var start = f32ToI32(f0) - 2;
  let end = f32ToI32(c1) + 2;
  if (clipY) { start = max(0, start); }
  if (end < start) { return vec4i(0, start, end, 0); }
  let span = u32(end - start);
  if (span == 0xffffffffu) { return invalid; }
  let n = span + 1u;
  if (n > fp.bounds.x) { return invalid; }
  return vec4i(0, start, end, i32(n));
}
fn voxelCenter(ix: i32, iy: i32, iz: i32) -> vec3f {
  let s = fp.metrics.x;
  let hx = f32(ix) + 0.5;
  let hy = f32(iy) + 0.5;
  let hz = f32(iz) + 0.5;
  return vec3f(
    fp.metrics.z + hx * s,
    fp.metrics.y - hy * s,
    fp.metrics.w + hz * s
  );
}
fn localOk(p: vec3f) -> bool {
  return finite3(p) && all(abs(p) <= vec3f(LOCAL));
}
fn ballFinite(delta: vec3f, radius: f32) -> bool {
  let d2 = dot(delta, delta);
  let r = radius * (1.0 + CLOSED_ULPS * F32_EPS);
  let r2 = r * r;
  return finite3(delta) && finite(d2) && finite(r) && finite(r2) && r > 0.0;
}
fn closedBall(center: vec3f, point: vec3f, radius: f32) -> bool {
  // Include absolute coordinate rounding, not only relative squared-distance error.
  let metricMagnitude = abs(vec3f(fp.metrics.z, fp.metrics.y, fp.metrics.w));
  let allowance = 8.0 * F32_EPS * (length(abs(center) + abs(point) + metricMagnitude) + radius);
  let r = radius * (1.0 + CLOSED_ULPS * F32_EPS) + allowance;
  let delta = center - point;
  return dot(delta, delta) <= r * r;
}
fn slotNeed() -> u32 {
  return fp.control.x * axis3();
}

@compute @workgroup_size(64)
fn clearFloor(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let cand = fp.control.y;
  let hashCap = fp.control.z;
  let liveSlots = min(cand, slotNeed());
  if (layoutOk()) {
    if (i < hashCap) { atomicStore(&heads[i], SENTINEL); }
    if (i < liveSlots) {
      candidates[i] = vec4i(0);
      links[i] = SENTINEL;
    }
    if (i >= 1u && i <= liveSlots) { atomicStore(&selected[i], SENTINEL); }
  }
  if (i != 0u) { return; }
  if (arrayLength(&status) >= 4u) {
    atomicStore(&status[0], 0u);
    atomicStore(&status[1], 0u);
    atomicStore(&status[2], 0u);
    atomicStore(&status[3], 0u);
  }
  if (layoutOk()) { atomicStore(&selected[0], 0u); }
  if (!paramsOk()) { fail(); }
}

@compute @workgroup_size(64)
fn enumerateFloor(@builtin(global_invocation_id) id: vec3u) {
  if (!layoutOk()) { fail(); return; }
  if (!paramsOk()) { fail(); return; }
  if (!ready()) { return; }
  let slot = id.x;
  let a = fp.bounds.x;
  let a3 = axis3();
  let need = slotNeed();
  if (slot >= need) { return; }
  let i = slot / a3;
  let localidx = slot % a3;
  if (i >= fp.control.x || i >= arrayLength(&fluid)) { fail(); return; }
  let p = fluid[i];
  if (!finite4(p) || !localOk(p.xyz)) { fail(); return; }
  let s = fp.metrics.x;
  let magnitude = max(max(abs(p.x), abs(p.y)), max(abs(p.z), max(abs(fp.metrics.y), max(abs(fp.metrics.z), abs(fp.metrics.w)))));
  if (s < 32.0 * F32_EPS * magnitude) { fail(); return; }
  let radius = 6.0 * s;
  let sx = latticeSpan(p.x - fp.metrics.z, radius, s, false);
  let sy = latticeSpan(fp.metrics.y - p.y, radius, s, true);
  let sz = latticeSpan(p.z - fp.metrics.w, radius, s, false);
  if (sx.x != 0 || sy.x != 0 || sz.x != 0) { fail(); return; }
  let nx = u32(sx.w);
  let ny = u32(sy.w);
  let nz = u32(sz.w);
  let lx = localidx % a;
  let ly = (localidx / a) % a;
  let lz = localidx / (a * a);
  if (ny == 0u || lx >= nx || ly >= ny || lz >= nz) {
    candidates[slot] = vec4i(0);
    return;
  }
  let ix = sx.y + i32(lx);
  let iy = sy.y + i32(ly);
  let iz = sz.y + i32(lz);
  if (iy < 0) { candidates[slot] = vec4i(0); return; }
  let c = voxelCenter(ix, iy, iz);
  if (!localOk(c)) { fail(); return; }
  let delta = c - p.xyz;
  if (!ballFinite(delta, radius)) { fail(); return; }
  // Only resident halo voxels enter hash chains; rectangular guards are scratch.
  if (!closedBall(c, p.xyz, radius)) { return; }
  candidates[slot] = vec4i(ix, iy, iz, 1);
  atomicAdd(&status[1], 1u);
  atomicAdd(&status[3], 1u);
}

@compute @workgroup_size(64)
fn linkFloor(@builtin(global_invocation_id) id: vec3u) {
  if (!layoutOk()) { fail(); return; }
  if (!paramsOk()) { fail(); return; }
  if (!ready()) { return; }
  let slot = id.x;
  if (slot >= slotNeed() || slot >= fp.control.y) { return; }
  let item = candidates[slot];
  if (item.w == 0) { return; }
  let bucket = hashKey(item.x, item.y, item.z) & (fp.control.z - 1u);
  if (bucket >= arrayLength(&heads)) { fail(); return; }
  let old = atomicExchange(&heads[bucket], slot);
  links[slot] = old;
}

@compute @workgroup_size(64)
fn selectFloor(@builtin(global_invocation_id) id: vec3u) {
  if (!layoutOk()) { fail(); return; }
  if (!paramsOk()) { fail(); return; }
  if (!ready()) { return; }
  let slot = id.x;
  if (slot >= slotNeed() || slot >= fp.control.y) { return; }
  let item = candidates[slot];
  if (item.w == 0) { return; }
  let bucket = hashKey(item.x, item.y, item.z) & (fp.control.z - 1u);
  var cur = atomicLoad(&heads[bucket]);
  var hops = 0u;
  var best = slot;
  loop {
    if (cur == SENTINEL) { break; }
    hops += 1u;
    if (hops > fp.bounds.y) { fail(); return; }
    if (cur >= fp.control.y || cur >= arrayLength(&candidates) || cur >= arrayLength(&links)) {
      fail(); return;
    }
    let other = candidates[cur];
    if (other.w != 0 && other.x == item.x && other.y == item.y && other.z == item.z) {
      // Enumeration already admitted immutable candidates before linking.
      best = min(best, cur);
    }
    cur = links[cur];
  }
  if (best != slot) { return; }
  let rank = atomicAdd(&selected[0], 1u);
  if (rank >= fp.control.w) { fail(); return; }
  atomicStore(&selected[slot + 1u], rank);
}

@compute @workgroup_size(64)
fn publishFloor(@builtin(global_invocation_id) id: vec3u) {
  if (!layoutOk()) { fail(); return; }
  if (!paramsOk()) { fail(); return; }
  let slot = id.x;
  if (arrayLength(&status) < 4u) { return; }
  if (atomicLoad(&status[0]) != 0u) { return; }
  let count = atomicLoad(&selected[0]);
  if (count > fp.control.w) { fail(); return; }
  if (slot == 0u) { atomicStore(&status[2], count); }
  if (slot >= slotNeed() || slot >= fp.control.y) { return; }
  let rank = atomicLoad(&selected[slot + 1u]);
  if (rank == SENTINEL) { return; }
  if (rank >= count || rank >= fp.control.w || rank >= arrayLength(&outPos) || rank >= arrayLength(&outVol)) {
    fail(); return;
  }
  let item = candidates[slot];
  if (item.w == 0) { fail(); return; }
  let center = voxelCenter(item.x, item.y, item.z);
  let vol = fp.metrics.x * fp.metrics.x * fp.metrics.x;
  if (!localOk(center) || !normalPos(vol)) { fail(); return; }
  outPos[rank] = vec4f(center, 1.0);
  outVol[rank] = vol;
}
