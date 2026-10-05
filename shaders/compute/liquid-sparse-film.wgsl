// Composed with filmWideKernel; sfSupport* planar range is transplanted, not copied.
struct SparseFilmParams {
  control: vec4u, // depositCapacity, referenceCapacity, tileCapacity, nodeCapacity
  metric: vec4f, // pitch, footprint, floorY, tileCells
  budget: vec4u, // per-tile visits, total visits, output words, reserved 0
}
@group(0) @binding(0) var<uniform> sf: SparseFilmParams;
@group(0) @binding(1) var<storage, read> sfDeposits: array<vec4f>;
@group(0) @binding(2) var<storage, read> sfPlan: array<u32>;
@group(0) @binding(3) var<storage, read> sfPlanStatus: array<u32>;
@group(0) @binding(4) var<storage, read> sfVessel: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> sfCandidate: array<u32>;
@group(0) @binding(6) var<storage, read_write> sfStatus: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> sfPublished: array<u32>;
@group(0) @binding(8) var<storage, read> sfFrozen: array<u32>;

const SF_MAX: f32 = 3.4028234663852886e38;
const SF_SENTINEL: i32 = 2147483647;
const SF_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const SF_EPS: f32 = 1.1920928955078125e-7;
const SF_LOCAL: f32 = 4096.0;
const SF_MIN_RADIUS: f32 = 1e-5;

fn sf_finite(v: f32) -> bool { return abs(v) <= SF_MAX; }
fn sf_finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(SF_MAX)); }
fn sf_fail(flag: u32) {
  if (arrayLength(&sfStatus) > 0u) { atomicOr(&sfStatus[0], flag); }
}
fn sf_local_ok(x: f32, z: f32, radius: f32) -> bool {
  if (!sf_finite(x) || !sf_finite(z) || !sf_finite(radius) || abs(x) > SF_LOCAL || abs(z) > SF_LOCAL) {
    return false;
  }
  return !(radius < 32.0 * SF_EPS * abs(x)) && !(radius < 32.0 * SF_EPS * abs(z));
}
fn sf_deposit_ok(p: vec4f, radius: f32) -> bool {
  return sf_finite4(p) && p.w == 0.0 && sf_finite(p.z) && p.z >= SF_MIN_NORMAL && sf_local_ok(p.x, p.y, radius);
}
fn sf_params_ok() -> bool {
  if (sf.control.x < 1u || sf.control.x > 8192u) { return false; }
  if (sf.control.y < 1u || sf.control.y > 32768u || (sf.control.y & (sf.control.y - 1u)) != 0u) { return false; }
  if (sf.control.z < 1u || sf.control.z > 2048u) { return false; }
  if (sf.control.w < 1u || sf.control.w > 1048576u) { return false; }
  if (!sf_finite4(sf.metric) || sf.metric.x < SF_MIN_NORMAL) { return false; }
  if (sf.metric.y < SF_MIN_RADIUS || sf.metric.y > 1.0) { return false; }
  if (abs(sf.metric.z) > SF_LOCAL) { return false; }
  if (sf.metric.w < 2.0 || sf.metric.w > 16.0 || floor(sf.metric.w) != sf.metric.w) { return false; }
  if (sf.budget.x < 1u || sf.budget.x > 8192u) { return false; }
  if (sf.budget.y < 1u || sf.budget.y > 1000000000u) { return false; }
  if (sf.budget.z != 32u + sf.control.z * 4u + sf.control.w * 4u || sf.budget.w != 0u) { return false; }
  if (arrayLength(&sfDeposits) > sf.control.x) { return false; }
  if (arrayLength(&sfPlan) < 8u + sf.control.z * 4u + sf.control.y) { return false; }
  if (arrayLength(&sfPlanStatus) < 4u || arrayLength(&sfStatus) < 4u) { return false; }
  if (arrayLength(&sfCandidate) < sf.budget.z) { return false; }
  if (arrayLength(&sfPublished) < sf.budget.z || arrayLength(&sfFrozen) < sf.budget.z) { return false; }
  if (arrayLength(&sfVessel) < 3u) { return false; }
  return true;
}
fn sf_ready() -> bool {
  if (!sf_params_ok()) { return false; }
  return atomicLoad(&sfStatus[0]) == 0u;
}
fn sf_nodes_per_tile() -> u32 {
  let n = u32(sf.metric.w) + 1u;
  return n * n;
}
fn sf_sorted(a: vec3i, b: vec3i) -> bool {
  if (a.z != b.z) { return a.z < b.z; }
  return a.x < b.x;
}
fn sf_tile(t: u32) -> vec3i {
  let i = 8u + t * 4u;
  return vec3i(bitcast<i32>(sfPlan[i]), bitcast<i32>(sfPlan[i + 1u]), bitcast<i32>(sfPlan[i + 2u]));
}
fn sf_find_tile(x: i32, z: i32, tiles: u32) -> u32 {
  var lo = 0u;
  var hi = tiles;
  for (var it = 0u; it < 32u; it++) {
    if (lo >= hi) { break; }
    let mid = lo + ((hi - lo) / 2u);
    let t = sf_tile(mid);
    if (t.z < z || (t.z == z && t.x < x)) { lo = mid + 1u; } else { hi = mid; }
  }
  if (lo >= tiles) { return tiles; }
  let t = sf_tile(lo);
  if (t.x != x || t.y != 0 || t.z != z) { return tiles; }
  return lo;
}
fn sf_csr_contains(start: u32, end: u32, id: u32, refBase: u32) -> bool {
  var lo = start;
  var hi = end;
  for (var it = 0u; it < 32u; it++) {
    if (lo >= hi) { return false; }
    let mid = lo + ((hi - lo) / 2u);
    let p = sfPlan[refBase + mid];
    if (p < id) { lo = mid + 1u; }
    else if (p > id) { hi = mid; }
    else { return true; }
  }
  return false;
}
fn sf_node(tile: vec3i, local: vec2u) -> vec4f {
  let cells = i32(sf.metric.w);
  let x = sf.metric.x * f32(tile.x * cells + i32(local.x));
  let z = sf.metric.x * f32(tile.z * cells + i32(local.y));
  return vec4f(x, z, 0.0, 0.0);
}

@compute @workgroup_size(64)
fn clearSparseFilmField(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x == 0u) {
    if (arrayLength(&sfStatus) < 4u) { sf_fail(1u); return; }
    for (var j = 0u; j < 4u; j++) { atomicStore(&sfStatus[j], 0u); }
    if (!sf_params_ok()) { sf_fail(1u); }
  }
  if (!sf_params_ok()) { return; }
  for (var j = 0u; j < 4u; j++) {
    let i = gid.x * 4u + j;
    if (i < sf.budget.z) { sfCandidate[i] = 0u; }
  }
}

@compute @workgroup_size(1)
fn prepareSparseFilmField(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!sf_ready()) { sf_fail(1u); return; }
  if (sfPlanStatus[0] != 0u || sfPlan[0] != 1u) { sf_fail(1u); return; }
  let tiles = sfPlan[1];
  let refs = sfPlan[2];
  let filmCount = sfPlan[3];
  if (tiles > sf.control.z || refs > sf.control.y || filmCount > sf.control.x) { sf_fail(1u); return; }
  if (sfPlanStatus[1] != tiles || sfPlanStatus[2] != refs || sfPlanStatus[3] != filmCount) { sf_fail(1u); return; }
  if (sfPlan[4] != bitcast<u32>(sf.metric.x) || sfPlan[5] != bitcast<u32>(sf.metric.y)
    || sfPlan[6] != u32(sf.metric.w) || sfPlan[7] != 2u) { sf_fail(1u); return; }
  if (filmCount > 0u && arrayLength(&sfDeposits) < filmCount) { sf_fail(1u); return; }
  let perTile = sf_nodes_per_tile();
  if (tiles > sf.control.w / perTile || refs > sf.budget.y / perTile) { sf_fail(4u); return; }
  if (tiles == 0u && (refs != 0u || filmCount != 0u)) { sf_fail(1u); return; }
  let position = sfVessel[0];
  let rotation = sfVessel[1];
  let clock = sfVessel[2];
  if (!sf_finite4(position) || !sf_finite4(rotation) || !sf_finite4(clock)) { sf_fail(2u); return; }
  if (any(abs(position.xyz) > vec3f(SF_LOCAL)) || position.w != 0.0) { sf_fail(2u); return; }
  if (abs(dot(rotation, rotation) - 1.0) > 2.0e-5) { sf_fail(2u); return; }
  if (clock.x < 0.0 || abs(clock.y) > max(1.0e-30, clock.x * exp2(-23.0))
    || clock.x + clock.y < 0.0 || clock.z != 0.0 || clock.w != 0.0) { sf_fail(2u); return; }
  sfCandidate[0] = 4u; sfCandidate[1] = tiles; sfCandidate[2] = tiles * perTile; sfCandidate[3] = filmCount;
  sfCandidate[4] = bitcast<u32>(sf.metric.x); sfCandidate[5] = bitcast<u32>(sf.metric.y);
  sfCandidate[6] = u32(sf.metric.w); sfCandidate[7] = sf.control.w;
  sfCandidate[8] = bitcast<u32>(sf.metric.z); sfCandidate[9] = 0u;
  sfCandidate[10] = sf.control.z; sfCandidate[11] = sf.control.y;
  sfCandidate[12] = refs * perTile;
  sfCandidate[13] = 0u; sfCandidate[14] = 0u; sfCandidate[15] = 0u;
  for (var v = 0u; v < 3u; v++) {
    let bits = bitcast<vec4u>(sfVessel[v]);
    for (var j = 0u; j < 4u; j++) { sfCandidate[16u + v * 4u + j] = bits[j]; }
  }
  for (var p = 28u; p < 32u; p++) { sfCandidate[p] = 0u; }
  atomicStore(&sfStatus[2], tiles);
}

@compute @workgroup_size(64)
fn validateSparseFilmTiles(@builtin(global_invocation_id) gid: vec3u) {
  if (!sf_ready()) { return; }
  let t = gid.x;
  let tiles = sfPlan[1];
  if (t >= tiles) { return; }
  let refs = sfPlan[2];
  let filmCount = sfPlan[3];
  let radius = sf.metric.y;
  let perTile = sf_nodes_per_tile();
  let refBase = 8u + sf.control.z * 4u;
  let tile = sf_tile(t);
  if (tile.y != 0) { sf_fail(1u); return; }
  if (any(tile < vec3i(-4194304)) || any(tile > vec3i(4194304))) { sf_fail(1u); return; }
  if (t > 0u && !sf_sorted(sf_tile(t - 1u), tile)) { sf_fail(1u); return; }
  let start = sfPlan[8u + t * 4u + 3u];
  var end = refs;
  if (t + 1u < tiles) { end = sfPlan[8u + (t + 1u) * 4u + 3u]; }
  if (start >= end || end > refs || (t == 0u && start != 0u)) { sf_fail(1u); return; }
  if (end - start > sf.budget.x) { sf_fail(4u); return; }
  var previousParticle = 0u;
  for (var r = start; r < end; r++) {
    let p = sfPlan[refBase + r];
    if (p >= filmCount || (r > start && p <= previousParticle)) { sf_fail(1u); return; }
    previousParticle = p;
  }
  for (var axis = 0u; axis < 2u; axis++) {
    let coord = select(tile.z, tile.x, axis == 0u);
    let first = coord * i32(sf.metric.w);
    var previous = sf.metric.x * f32(first);
    if (!sf_finite(previous) || abs(previous) > SF_LOCAL || !sf_local_ok(
      select(0.0, previous, axis == 0u), select(previous, 0.0, axis == 0u), radius)) { sf_fail(2u); return; }
    for (var n = 1; n <= i32(sf.metric.w); n++) {
      let next = sf.metric.x * f32(first + n);
      if (!sf_finite(next) || abs(next) > SF_LOCAL || next <= previous) { sf_fail(2u); return; }
      if (!sf_local_ok(select(0.0, next, axis == 0u), select(next, 0.0, axis == 0u), radius)) { sf_fail(2u); return; }
      previous = next;
    }
  }
  sfCandidate[32u + t * 4u] = bitcast<u32>(tile.x);
  sfCandidate[32u + t * 4u + 1u] = 0u;
  sfCandidate[32u + t * 4u + 2u] = bitcast<u32>(tile.z);
  sfCandidate[32u + t * 4u + 3u] = t * perTile;
}

@compute @workgroup_size(64)
fn validateSparseFilmCoverage(@builtin(global_invocation_id) gid: vec3u) {
  if (!sf_ready()) { return; }
  let p = gid.x;
  if (p >= sfPlan[3]) { return; }
  let tiles = sfPlan[1];
  let refs = sfPlan[2];
  let refBase = 8u + sf.control.z * 4u;
  if (!sf_deposit_ok(sfDeposits[p], sf.metric.y)) { sf_fail(2u); return; }
  let range = sfSupportPlanarRange(sfDeposits[p]);
  if (range.x == SF_SENTINEL || range.y == SF_SENTINEL || range.z == SF_SENTINEL || range.w == SF_SENTINEL) {
    sf_fail(1u); return;
  }
  if (any(abs(range) > vec4i(4194304)) || range.z < range.x || range.w < range.y) { sf_fail(1u); return; }
  let dx = u32(range.z - range.x + 1);
  let dz = u32(range.w - range.y + 1);
  let remaining = sf.control.y;
  if (dx > remaining || dz > remaining / dx) { sf_fail(1u); return; }
  for (var z = range.y; z <= range.w; z++) {
    for (var x = range.x; x <= range.z; x++) {
      let tileIndex = sf_find_tile(x, z, tiles);
      if (tileIndex >= tiles) { sf_fail(1u); return; }
      let start = sfPlan[8u + tileIndex * 4u + 3u];
      var end = refs;
      if (tileIndex + 1u < tiles) { end = sfPlan[8u + (tileIndex + 1u) * 4u + 3u]; }
      if (!sf_csr_contains(start, end, p, refBase)) { sf_fail(1u); return; }
    }
  }
  // At most8192 deposits *32768 pairs; the exact sum cannot wrap u32.
  atomicAdd(&sfStatus[1], dx * dz);
}

@compute @workgroup_size(1)
fn admitSparseFilmPlan(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!sf_ready()) { return; }
  if (atomicLoad(&sfStatus[1]) != sfPlan[2]) { sf_fail(1u); return; }
  // Coverage is complete; the following reconstruction owns the node counter.
  atomicStore(&sfStatus[1], 0u);
}

@compute @workgroup_size(64)
fn reconstructSparseFilmField(@builtin(global_invocation_id) gid: vec3u) {
  if (!sf_ready()) { return; }
  let i = gid.x;
  if (i >= sf.control.w || i >= sfCandidate[2]) { return; }
  let perTile = sf_nodes_per_tile();
  let tileIndex = i / perTile;
  let localIndex = i % perTile;
  let axis = u32(sf.metric.w) + 1u;
  let local = vec2u(localIndex % axis, localIndex / axis);
  let query = sf_node(sf_tile(tileIndex), local);
  let radius = sf.metric.y;
  if (query.z != 0.0 || query.w != 0.0 || !sf_local_ok(query.x, query.y, radius)) { sf_fail(2u); return; }
  let start = sfPlan[8u + tileIndex * 4u + 3u];
  var end = sfPlan[2];
  if (tileIndex + 1u < sfPlan[1]) { end = sfPlan[8u + (tileIndex + 1u) * 4u + 3u]; }
  var sumH = vec2f(0.0);
  var sumX = vec2f(0.0);
  var sumZ = vec2f(0.0);
  var height = 0.0;
  var dHdx = 0.0;
  var dHdz = 0.0;
  for (var r = start; r < end; r++) {
    let p = sfPlan[8u + sf.control.z * 4u + r];
    let deposit = sfDeposits[p];
    if (!sf_deposit_ok(deposit, radius)) { sf_fail(2u); return; }
    let k = filmWideKernel(query, deposit, radius);
    let termH = k.height.x;
    let termX = k.gx.x;
    let termZ = k.gz.x;
    if (!sf_finite(termH) || !sf_finite(termX) || !sf_finite(termZ)) { sf_fail(2u); return; }
    if (!sf_finite(k.height.y) || !sf_finite(k.gx.y) || !sf_finite(k.gz.y)) { sf_fail(2u); return; }
    if (k.hasSupport && termH < SF_MIN_NORMAL) { sf_fail(2u); return; }
    if (k.hasSupport && query.x != deposit.x && abs(termX) < SF_MIN_NORMAL) { sf_fail(2u); return; }
    if (k.hasSupport && query.y != deposit.y && abs(termZ) < SF_MIN_NORMAL) { sf_fail(2u); return; }
    sumH = filmWideAdd(sumH, k.height);
    sumX = filmWideAdd(sumX, k.gx);
    sumZ = filmWideAdd(sumZ, k.gz);
    height = sumH.x + sumH.y;
    dHdx = sumX.x + sumX.y;
    dHdz = sumZ.x + sumZ.y;
    if (!sf_finite(height) || !sf_finite(dHdx) || !sf_finite(dHdz)) { sf_fail(2u); return; }
  }
  if (!sf_finite(height) || !sf_finite(dHdx) || !sf_finite(dHdz)) { sf_fail(2u); return; }
  let nodeBase = 32u + sf.control.z * 4u + i * 4u;
  sfCandidate[nodeBase] = bitcast<u32>(height);
  sfCandidate[nodeBase + 1u] = bitcast<u32>(dHdx);
  sfCandidate[nodeBase + 2u] = bitcast<u32>(dHdz);
  sfCandidate[nodeBase + 3u] = 0u;
  atomicAdd(&sfStatus[1], 1u);
  atomicAdd(&sfStatus[3], end - start);
}

@compute @workgroup_size(1)
fn validateSparseFilmField(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!sf_ready()) { sf_fail(1u); return; }
  if (sfCandidate[0] != 4u || sfCandidate[3] != sfPlan[3]) { sf_fail(1u); return; }
  if (atomicLoad(&sfStatus[1]) != sfCandidate[2] || atomicLoad(&sfStatus[2]) != sfCandidate[1]
    || atomicLoad(&sfStatus[3]) != sfCandidate[12]) { sf_fail(1u); return; }
}

@compute @workgroup_size(64)
fn publishSparseFilmField(@builtin(global_invocation_id) gid: vec3u) {
  for (var j = 0u; j < 4u; j++) {
    let i = gid.x * 4u + j;
    if (i >= sf.budget.z || i >= arrayLength(&sfPublished) || i >= arrayLength(&sfFrozen)) { continue; }
    if (!sf_ready()) { sfPublished[i] = sfFrozen[i]; }
    else { sfPublished[i] = sfCandidate[i]; }
  }
}
