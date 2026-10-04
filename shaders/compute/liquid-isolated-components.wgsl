// Shared GPU spatial isolation classifier. Not cap reconstruction, radius edits,
// n^2 pairing, or a render/mass certificate. Eligible means conservative
// separation beyond S=max(2h,h+2r); uncertainty excludes eligibility.
const ISO_F32_MAX: f32 = 3.4028234663852886e38;
const ISO_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const ISO_LOCAL_ABS: f32 = 4096.0;
const ISO_OUTPUT: u32 = 8194u;
const ISO_MAX_PARTICLES: u32 = 8192u;
const ISO_MAX_TILES: u32 = 2048u;
const ISO_MAX_REFS: u32 = 32768u;
const ISO_MAX_VISITS: u32 = 8192u;
const ISO_MAX_TOTAL: u32 = 1000000000u;
const ISO_MAX_TILE_INDEX: i32 = 4194304;
const ISO_ULP23: f32 = 1.1920928955078125e-7;

struct IsoParams {
  control: vec4u, // count, refCapacity, tileCapacity, maxVisits
  metrics: vec4f, // pitch, h, r, tileCells
  limits: vec4u,  // maxTotalVisits, 0, 0, 0
}

@group(0) @binding(0) var<uniform> iso: IsoParams;
@group(0) @binding(1) var<storage, read> particles: array<vec4f>;
@group(0) @binding(2) var<storage, read> plan: array<u32>;
@group(0) @binding(3) var<storage, read> planStatus: array<u32>;
@group(0) @binding(4) var<storage, read_write> candidate: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> status: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> published: array<vec4f>;
@group(0) @binding(7) var<storage, read> frozen: array<vec4f>;

fn iso_finite(x: f32) -> bool { return abs(x) <= ISO_F32_MAX; }
fn iso_finite3(v: vec3f) -> bool { return iso_finite(v.x) && iso_finite(v.y) && iso_finite(v.z); }
fn iso_finite4(v: vec4f) -> bool { return iso_finite3(v.xyz) && iso_finite(v.w); }
fn iso_normal(x: f32) -> bool { return iso_finite(x) && abs(x) >= ISO_MIN_NORMAL; }
fn iso_pow2(v: u32) -> bool { return v >= 1u && (v & (v - 1u)) == 0u; }

fn iso_fail() {
  if (arrayLength(&status) > 0u) { atomicOr(&status[0], 1u); }
}
fn iso_failed() -> bool {
  return arrayLength(&status) < 4u || atomicLoad(&status[0]) != 0u;
}

fn iso_plan_words() -> u32 {
  return 8u + iso.control.z * 4u + iso.control.y;
}

fn iso_isolation() -> f32 {
  let h = iso.metrics.y;
  let r = iso.metrics.z;
  let s = max(2.0 * h, h + 2.0 * r);
  if (!iso_normal(s)) { return 0.0; }
  let s2 = s * s;
  if (!iso_normal(s2)) { return 0.0; }
  return s;
}

fn iso_params_ok() -> bool {
  if (iso.control.x > ISO_MAX_PARTICLES) { return false; }
  if (!iso_pow2(iso.control.y) || iso.control.y > ISO_MAX_REFS) { return false; }
  if (iso.control.z < 1u || iso.control.z > ISO_MAX_TILES) { return false; }
  if (iso.control.w < 1u || iso.control.w > ISO_MAX_VISITS) { return false; }
  if (iso.limits.x < 1u || iso.limits.x > ISO_MAX_TOTAL) { return false; }
  if (iso.limits.y != 0u || iso.limits.z != 0u || iso.limits.w != 0u) { return false; }
  if (!iso_finite4(iso.metrics)) { return false; }
  if (!iso_normal(iso.metrics.x)) { return false; }
  if (!iso_normal(iso.metrics.y) || iso.metrics.y > 1.0) { return false; }
  if (!iso_normal(iso.metrics.z) || !(iso.metrics.z < iso.metrics.y)) { return false; }
  if (iso.metrics.w < 2.0 || iso.metrics.w > 16.0 || floor(iso.metrics.w) != iso.metrics.w) { return false; }
  if (iso_isolation() <= 0.0) { return false; }
  if (arrayLength(&particles) < iso.control.x) { return false; }
  if (arrayLength(&plan) < iso_plan_words()) { return false; }
  if (arrayLength(&planStatus) < 4u || arrayLength(&status) < 4u) { return false; }
  if (arrayLength(&candidate) < ISO_OUTPUT) { return false; }
  if (arrayLength(&published) < ISO_OUTPUT || arrayLength(&frozen) < ISO_OUTPUT) { return false; }
  return true;
}

fn iso_ready() -> bool {
  return iso_params_ok() && atomicLoad(&status[0]) == 0u;
}

fn iso_particle_ok(p: vec4f) -> bool {
  return iso_finite4(p) && p.w == 1.0 && all(abs(p.xyz) <= vec3f(ISO_LOCAL_ABS));
}

fn iso_coord(tile: i32, local: i32) -> f32 {
  return iso.metrics.x * f32(tile * i32(iso.metrics.w) + local);
}

fn iso_tile_xyz(t: u32) -> vec3i {
  let o = 8u + t * 4u;
  return vec3i(bitcast<i32>(plan[o]), bitcast<i32>(plan[o + 1u]), bitcast<i32>(plan[o + 2u]));
}

fn iso_sorted(a: vec3i, b: vec3i) -> bool {
  if (a.z != b.z) { return a.z < b.z; }
  if (a.y != b.y) { return a.y < b.y; }
  return a.x < b.x;
}

struct IsoBounds { lo: vec3f, hi: vec3f }

fn iso_tile_bounds(t: vec3i) -> IsoBounds {
  let cells = i32(iso.metrics.w);
  return IsoBounds(
    vec3f(iso_coord(t.x, 0), iso_coord(t.y, 0), iso_coord(t.z, 0)),
    vec3f(iso_coord(t.x, cells), iso_coord(t.y, cells), iso_coord(t.z, cells))
  );
}

fn iso_tile_lattice_ok(t: vec3i) -> bool {
  if (any(t < vec3i(-ISO_MAX_TILE_INDEX)) || any(t > vec3i(ISO_MAX_TILE_INDEX))) { return false; }
  let cells = i32(iso.metrics.w);
  for (var axis = 0u; axis < 3u; axis++) {
    var previous = iso_coord(t[axis], 0);
    if (!iso_finite(previous) || abs(previous) > ISO_LOCAL_ABS) { return false; }
    for (var n = 1; n <= cells; n++) {
      let next = iso_coord(t[axis], n);
      if (!iso_finite(next) || abs(next) > ISO_LOCAL_ABS || !(next > previous)) { return false; }
      previous = next;
    }
  }
  return true;
}

fn iso_two_sum(a: f32, b: f32) -> vec2f {
  let sum = clamp(a + b, -ISO_F32_MAX, ISO_F32_MAX);
  let virtualB = clamp(sum - a, -ISO_F32_MAX, ISO_F32_MAX);
  let recoveredA = clamp(sum - virtualB, -ISO_F32_MAX, ISO_F32_MAX);
  let errorA = clamp(a - recoveredA, -ISO_F32_MAX, ISO_F32_MAX);
  let errorB = clamp(b - virtualB, -ISO_F32_MAX, ISO_F32_MAX);
  return vec2f(sum, errorA + errorB);
}

// True if distance might be <= S. Proven far is the only eligible path.
fn iso_maybe_within(a: vec3f, b: vec3f, s: f32) -> bool {
  if (!iso_finite3(a) || !iso_finite3(b) || !iso_normal(s)) { return true; }
  let dx = iso_two_sum(a.x, -b.x);
  let dy = iso_two_sum(a.y, -b.y);
  let dz = iso_two_sum(a.z, -b.z);
  let hx = dx.x; let hy = dy.x; let hz = dz.x;
  if (!iso_finite(hx) || !iso_finite(hy) || !iso_finite(hz)) { return true; }
  let d2 = hx * hx + hy * hy + hz * hz;
  let s2 = s * s;
  if (!iso_finite(d2) || !iso_normal(s2)) { return true; }
  let cross = 2.0 * (abs(hx) * abs(dx.y) + abs(hy) * abs(dy.y) + abs(hz) * abs(dz.y));
  let lo2 = dx.y * dx.y + dy.y * dy.y + dz.y * dz.y;
  let round = 16.0 * ISO_ULP23 * (abs(d2) + s2) + 16.0 * ISO_MIN_NORMAL;
  if (!iso_finite(cross) || !iso_finite(lo2) || !iso_finite(round)) { return true; }
  return !(d2 > s2 + cross + lo2 + round);
}

fn iso_slop(x: f32) -> f32 {
  return 16.0 * max(abs(x) * ISO_ULP23, ISO_MIN_NORMAL);
}

fn iso_aabb_overlap(qLo: vec3f, qHi: vec3f, tLo: vec3f, tHi: vec3f) -> bool {
  if (!iso_finite3(qLo) || !iso_finite3(qHi) || !iso_finite3(tLo) || !iso_finite3(tHi)) { return true; }
  if (any(tHi <= tLo)) { return true; }
  for (var axis = 0u; axis < 3u; axis++) {
    let e = iso_slop(qLo[axis]) + iso_slop(qHi[axis]) + iso_slop(tLo[axis]) + iso_slop(tHi[axis]);
    if (!(qLo[axis] <= tHi[axis] + e) || !(tLo[axis] <= qHi[axis] + e)) { return false; }
  }
  return true;
}

fn iso_z_first(tiles: u32, zLo: f32) -> u32 {
  var lo = 0u;
  var hi = tiles;
  for (var it = 0u; it < 32u; it++) {
    if (lo >= hi) { break; }
    let mid = lo + (hi - lo) / 2u;
    let b = iso_tile_bounds(iso_tile_xyz(mid));
    if (!iso_finite(b.hi.z) || b.hi.z + iso_slop(b.hi.z) >= zLo) { hi = mid; } else { lo = mid + 1u; }
  }
  return lo;
}

fn iso_z_end(tiles: u32, zHi: f32) -> u32 {
  var lo = 0u;
  var hi = tiles;
  for (var it = 0u; it < 32u; it++) {
    if (lo >= hi) { break; }
    let mid = lo + (hi - lo) / 2u;
    let b = iso_tile_bounds(iso_tile_xyz(mid));
    if (!iso_finite(b.lo.z) || b.lo.z <= zHi + iso_slop(b.lo.z)) { lo = mid + 1u; } else { hi = mid; }
  }
  return lo;
}

fn iso_charge() -> bool {
  let prev = atomicAdd(&status[2], 1u);
  if (prev >= iso.limits.x) { iso_fail(); return false; }
  return true;
}

fn iso_ref_base() -> u32 {
  return 8u + iso.control.z * 4u;
}

@compute @workgroup_size(64)
fn clearIsolatedComponents(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x == 0u) {
    if (arrayLength(&status) < 4u) { return; }
    atomicStore(&status[0], 0u);
    atomicStore(&status[1], 0u);
    atomicStore(&status[2], 0u);
    atomicStore(&status[3], 0u);
    if (!iso_params_ok()) { iso_fail(); }
  }
  let n = arrayLength(&candidate);
  if (gid.x < ISO_OUTPUT && gid.x < n) { candidate[gid.x] = vec4f(0.0); }
}

@compute @workgroup_size(1)
fn prepareIsolatedComponents(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!iso_ready()) { iso_fail(); return; }
  if (planStatus[0] != 0u || plan[0] != 1u) { iso_fail(); return; }
  let tiles = plan[1];
  let refs = plan[2];
  let count = iso.control.x;
  if (tiles > iso.control.z || refs > iso.control.y || plan[3] != count) { iso_fail(); return; }
  if (planStatus[1] != tiles || planStatus[2] != refs || planStatus[3] != count) { iso_fail(); return; }
  if (plan[4] != bitcast<u32>(iso.metrics.x) || plan[5] != bitcast<u32>(iso.metrics.y)
    || plan[6] != u32(iso.metrics.w) || plan[7] != 0u) { iso_fail(); return; }
  if (tiles == 0u && (refs != 0u || count != 0u)) { iso_fail(); return; }
  if (tiles != 0u && count == 0u) { iso_fail(); return; }
  for (var p = 0u; p < count; p++) {
    if (!iso_particle_ok(particles[p])) { iso_fail(); return; }
  }
  var previous = vec3i(0);
  let refBase = iso_ref_base();
  var covered: array<u32, 256>;
  for (var w = 0u; w < 256u; w++) { covered[w] = 0u; }
  for (var t = 0u; t < tiles; t++) {
    let tile = iso_tile_xyz(t);
    if (!iso_tile_lattice_ok(tile)) { iso_fail(); return; }
    if (t > 0u && !iso_sorted(previous, tile)) { iso_fail(); return; }
    let start = plan[8u + t * 4u + 3u];
    var end = refs;
    if (t + 1u < tiles) { end = plan[8u + (t + 1u) * 4u + 3u]; }
    if (start >= end || end > refs || (t == 0u && start != 0u)) { iso_fail(); return; }
    var previousParticle = 0u;
    for (var r = start; r < end; r++) {
      let p = plan[refBase + r];
      if (p >= count || (r > start && p <= previousParticle)) { iso_fail(); return; }
      // A reference in an unrelated tile cannot certify spatial coverage.
      let bounds = iso_tile_bounds(tile);
      if (all(particles[p].xyz >= bounds.lo) && all(particles[p].xyz <= bounds.hi)) {
        covered[p >> 5u] = covered[p >> 5u] | (1u << (p & 31u));
      }
      previousParticle = p;
    }
    previous = tile;
  }
  for (var p = 0u; p < count; p++) {
    if ((covered[p >> 5u] & (1u << (p & 31u))) == 0u) { iso_fail(); return; }
  }
}

@compute @workgroup_size(64)
fn classifyIsolatedComponents(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!iso_ready()) { return; }
  let count = iso.control.x;
  if (i >= count) { return; }
  if (i >= arrayLength(&particles) || 2u + i >= arrayLength(&candidate)) { iso_fail(); return; }
  let point = particles[i];
  if (!iso_particle_ok(point)) { iso_fail(); return; }
  let s = iso_isolation();
  if (!(s > 0.0)) { iso_fail(); return; }
  let tiles = plan[1];
  let refs = plan[2];
  let pad = iso_slop(s) + iso_slop(max(max(abs(point.x), abs(point.y)), abs(point.z)));
  let qLo = point.xyz - vec3f(s + pad);
  let qHi = point.xyz + vec3f(s + pad);
  if (!iso_finite3(qLo) || !iso_finite3(qHi)) { iso_fail(); return; }
  let z0 = iso_z_first(tiles, qLo.z);
  let z1 = iso_z_end(tiles, qHi.z);
  if (z0 >= z1) { iso_fail(); return; }
  let refBase = iso_ref_base();
  var visits = 0u;
  var eligible = true;
  for (var t = z0; t < z1; t++) {
    if (iso_failed()) { return; }
    let xyz = iso_tile_xyz(t);
    let bounds = iso_tile_bounds(xyz);
    if (!iso_aabb_overlap(qLo, qHi, bounds.lo, bounds.hi)) { continue; }
    let start = plan[8u + t * 4u + 3u];
    var end = refs;
    if (t + 1u < tiles) { end = plan[8u + (t + 1u) * 4u + 3u]; }
    if (start >= end || end > refs) { iso_fail(); return; }
    for (var r = start; r < end; r++) {
      visits = visits + 1u;
      if (visits > iso.control.w) { iso_fail(); return; }
      if (!iso_charge()) { return; }
      let peer = plan[refBase + r];
      if (peer >= count) { iso_fail(); return; }
      if (peer == i) { continue; }
      if (!iso_particle_ok(particles[peer])) { iso_fail(); return; }
      if (iso_maybe_within(point.xyz, particles[peer].xyz, s)) { eligible = false; }
    }
  }
  if (iso_failed()) { return; }
  if (visits == 0u) { iso_fail(); return; }
  candidate[2u + i] = vec4f(point.xyz, select(0.0, 1.0, eligible));
  atomicAdd(&status[1], 1u);
  if (eligible) { atomicAdd(&status[3], 1u); }
}

@compute @workgroup_size(1)
fn validateIsolatedComponents(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!iso_ready()) { iso_fail(); return; }
  let count = iso.control.x;
  if (atomicLoad(&status[1]) != count) { iso_fail(); return; }
  if (atomicLoad(&status[2]) > iso.limits.x) { iso_fail(); return; }
  var eligible = 0u;
  for (var i = 0u; i < count; i++) {
    let rec = candidate[2u + i];
    let p = particles[i];
    if (any(rec.xyz != p.xyz) || (rec.w != 0.0 && rec.w != 1.0)) { iso_fail(); return; }
    if (rec.w == 1.0) { eligible = eligible + 1u; }
  }
  if (eligible != atomicLoad(&status[3])) { iso_fail(); return; }
  for (var i = count; i < ISO_MAX_PARTICLES; i++) {
    if (any(candidate[2u + i] != vec4f(0.0))) { iso_fail(); return; }
  }
  candidate[0] = bitcast<vec4f>(vec4u(1u, count, eligible, 0u));
  candidate[1] = iso.metrics;
}

@compute @workgroup_size(64)
fn publishIsolatedComponents(@builtin(global_invocation_id) gid: vec3u) {
  let nPub = arrayLength(&published);
  let nFrz = arrayLength(&frozen);
  if (nPub < ISO_OUTPUT || nFrz < ISO_OUTPUT) { return; }
  let failed = arrayLength(&status) < 4u || atomicLoad(&status[0]) != 0u || !iso_params_ok();
  if (gid.x >= ISO_OUTPUT) { return; }
  if (failed) { published[gid.x] = frozen[gid.x]; }
  else { published[gid.x] = candidate[gid.x]; }
}
