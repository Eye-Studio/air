// Composed with the authoritative geoAccumulate/geoFinish numerical core.
// Raw geometry candidate only: not volume-calibrated or a production liquid body.
struct SparseGeoParams {
  control: vec4u, // particle count, reference capacity, tile capacity, node capacity
  metric: vec4f, // pitch, influence, radius, tileCells
  budget: vec4u, // per-node visits, total visits, output words, render-tags mode(0/1)
}
@group(0) @binding(0) var<uniform> sg: SparseGeoParams;
@group(0) @binding(1) var<storage, read> sgParticles: array<vec4f>;
@group(0) @binding(2) var<storage, read> sgPlan: array<u32>;
@group(0) @binding(3) var<storage, read> sgPlanStatus: array<u32>;
@group(0) @binding(4) var<storage, read_write> sgCandidate: array<u32>;
@group(0) @binding(5) var<storage, read_write> sgStatus: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> sgPublished: array<u32>;
@group(0) @binding(7) var<storage, read> sgFrozen: array<u32>;
@group(0) @binding(8) var<storage, read> sgVessel: array<vec4f>;

fn sg_fail(flag: u32) {
  if (arrayLength(&sgStatus) > 0u) { atomicOr(&sgStatus[0], flag); }
}
fn sg_params_ok() -> bool {
  if (sg.control.x > 8192u) { return false; }
  if (sg.control.y < 1u || sg.control.y > 32768u || (sg.control.y & (sg.control.y - 1u)) != 0u) { return false; }
  if (sg.control.z < 1u || sg.control.z > 2048u) { return false; }
  if (sg.control.w < 1u || sg.control.w > 1048576u) { return false; }
  if (!geoFinite4(sg.metric)) { return false; }
  if (sg.metric.x < GEO_MIN_NORMAL) { return false; }
  if (sg.metric.y < GEO_MIN_NORMAL || sg.metric.y > 1.0) { return false; }
  if (sg.metric.z < GEO_MIN_NORMAL || sg.metric.z >= sg.metric.y) { return false; }
  if (sg.metric.w < 2.0 || sg.metric.w > 16.0 || floor(sg.metric.w) != sg.metric.w) { return false; }
  if (sg.budget.x < 1u || sg.budget.x > 8192u) { return false; }
  if (sg.budget.y < 1u || sg.budget.y > 1000000000u) { return false; }
  if (sg.budget.z != 32u + sg.control.z * 4u + sg.control.w * 4u || sg.budget.w > 1u) { return false; }
  if (arrayLength(&sgParticles) < sg.control.x) { return false; }
  if (arrayLength(&sgPlan) < 8u + sg.control.z * 4u + sg.control.y) { return false; }
  if (arrayLength(&sgPlanStatus) < 4u || arrayLength(&sgStatus) < 4u) { return false; }
  if (arrayLength(&sgCandidate) < sg.budget.z) { return false; }
  if (arrayLength(&sgPublished) < sg.budget.z || arrayLength(&sgFrozen) < sg.budget.z) { return false; }
  if (arrayLength(&sgVessel) < 3u) { return false; }
  return true;
}
fn sg_ready() -> bool {
  if (!sg_params_ok()) { return false; }
  return atomicLoad(&sgStatus[0]) == 0u;
}
fn sg_nodes_per_tile() -> u32 {
  let n = u32(sg.metric.w) + 1u;
  return n * n * n;
}
fn sg_sorted(a: vec3i, b: vec3i) -> bool {
  if (a.z != b.z) { return a.z < b.z; }
  if (a.y != b.y) { return a.y < b.y; }
  return a.x < b.x;
}
fn sg_tile(t: u32) -> vec3i {
  let i = 8u + t * 4u;
  return vec3i(bitcast<i32>(sgPlan[i]), bitcast<i32>(sgPlan[i+1u]), bitcast<i32>(sgPlan[i+2u]));
}
fn sg_node(tile: vec3i, local: vec3u) -> vec3f {
  // Global lattice, not independently rounded brick origins plus local offsets.
  return sg.metric.x * vec3f(tile * i32(sg.metric.w) + vec3i(local));
}

@compute @workgroup_size(64)
fn clearSparseGeometricField(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x == 0u) {
    if (arrayLength(&sgStatus) < 4u) { sg_fail(1u); return; }
    for (var j = 0u; j < 4u; j++) { atomicStore(&sgStatus[j], 0u); }
    if (!sg_params_ok()) { sg_fail(1u); }
  }
  if (!sg_params_ok()) { return; }
  for (var j = 0u; j < 4u; j++) {
    let i = gid.x * 4u + j;
    if (i < sg.budget.z) { sgCandidate[i] = 0u; }
  }
}

@compute @workgroup_size(1)
fn prepareSparseGeometricField(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!sg_ready()) { sg_fail(1u); return; }
  if (sgPlanStatus[0] != 0u || sgPlan[0] != 1u) { sg_fail(1u); return; }
  let tiles = sgPlan[1];
  let refs = sgPlan[2];
  if (tiles > sg.control.z || refs > sg.control.y || sgPlan[3] != sg.control.x) { sg_fail(1u); return; }
  if (sgPlanStatus[1] != tiles || sgPlanStatus[2] != refs || sgPlanStatus[3] != sg.control.x) { sg_fail(1u); return; }
  if (sgPlan[4] != bitcast<u32>(sg.metric.x) || sgPlan[5] != bitcast<u32>(sg.metric.y)
    || sgPlan[6] != u32(sg.metric.w) || sgPlan[7] != 0u) { sg_fail(1u); return; }
  let perTile = sg_nodes_per_tile();
  if (tiles > sg.control.w / perTile || refs > sg.budget.y / perTile) { sg_fail(4u); return; }
  if (tiles == 0u && refs != 0u) { sg_fail(1u); return; }
  if (tiles == 0u && sg.control.x != 0u) { sg_fail(1u); return; }
  if (refs > 0u && tiles == 0u) { sg_fail(1u); return; }
  for (var p = 0u; p < sg.control.x; p++) {
    if (!geoValidRecord(sgParticles[p])) { sg_fail(2u); return; }
    if (sg.budget.w == 1u && sgParticles[p].w != 0.0 && sgParticles[p].w != 1.0) { sg_fail(2u); return; }
  }
  var previousTile = vec3i(0);
  let refBase = 8u + sg.control.z * 4u;
  for (var t = 0u; t < tiles; t++) {
    let tile = sg_tile(t);
    if (any(tile < vec3i(-4194304)) || any(tile > vec3i(4194304))) { sg_fail(1u); return; }
    if (t > 0u && !sg_sorted(previousTile, tile)) { sg_fail(1u); return; }
    let start = sgPlan[8u + t * 4u + 3u];
    var end = refs;
    if (t + 1u < tiles) { end = sgPlan[8u + (t + 1u) * 4u + 3u]; }
    if (start >= end || end > refs || (t == 0u && start != 0u)) { sg_fail(1u); return; }
    if (end - start > sg.budget.x) { sg_fail(4u); return; }
    var previousParticle = 0u;
    for (var r = start; r < end; r++) {
      let p = sgPlan[refBase + r];
      if (p >= sg.control.x || (r > start && p <= previousParticle)) { sg_fail(1u); return; }
      previousParticle = p;
    }
    // Reject lattice collapse before nodes or metadata can publish.
    for (var axis = 0u; axis < 3u; axis++) {
      let first = tile[axis] * i32(sg.metric.w);
      var previous = sg.metric.x * f32(first);
      if (!geoFinite(previous) || abs(previous) > GEO_LOCAL_ABS_MAX) { sg_fail(2u); return; }
      for (var n = 1; n <= i32(sg.metric.w); n++) {
        let next = sg.metric.x * f32(first + n);
        if (!geoFinite(next) || abs(next) > GEO_LOCAL_ABS_MAX || next <= previous) { sg_fail(2u); return; }
        previous = next;
      }
    }
    sgCandidate[32u + t*4u] = bitcast<u32>(tile.x);
    sgCandidate[32u + t*4u+1u] = bitcast<u32>(tile.y);
    sgCandidate[32u + t*4u+2u] = bitcast<u32>(tile.z);
    sgCandidate[32u + t*4u+3u] = t * perTile;
    previousTile = tile;
  }
  let position = sgVessel[0];
  let rotation = sgVessel[1];
  let clock = sgVessel[2];
  if (!geoFinite4(position) || !geoFinite4(rotation) || !geoFinite4(clock)) { sg_fail(2u); return; }
  if (any(abs(position.xyz) > vec3f(4096.0)) || position.w != 0.0) { sg_fail(2u); return; }
  if (abs(dot(rotation, rotation) - 1.0) > 2.0e-5) { sg_fail(2u); return; }
  if (clock.x < 0.0 || abs(clock.y) > max(1.0e-30, clock.x * exp2(-23.0))
    || clock.x + clock.y < 0.0 || clock.z != 0.0 || clock.w != 0.0) { sg_fail(2u); return; }
  sgCandidate[0] = 3u; sgCandidate[1] = tiles; sgCandidate[2] = tiles * perTile; sgCandidate[3] = sg.control.x;
  sgCandidate[4] = bitcast<u32>(sg.metric.x); sgCandidate[5] = bitcast<u32>(sg.metric.y);
  sgCandidate[6] = u32(sg.metric.w); sgCandidate[7] = sg.control.w;
  sgCandidate[8] = bitcast<u32>(sg.metric.z); sgCandidate[9] = 0u;
  sgCandidate[10] = sg.control.z; sgCandidate[11] = sg.control.y;
  sgCandidate[12] = refs * perTile;
  for (var v = 0u; v < 3u; v++) {
    let bits = bitcast<vec4u>(sgVessel[v]);
    for (var j = 0u; j < 4u; j++) { sgCandidate[16u + v * 4u + j] = bits[j]; }
  }
  atomicStore(&sgStatus[2], tiles);
}

@compute @workgroup_size(64)
fn reconstructSparseGeometricField(@builtin(global_invocation_id) gid: vec3u) {
  if (!sg_ready()) { return; }
  let i = gid.x;
  if (i >= sgCandidate[2]) { return; }
  let perTile = sg_nodes_per_tile();
  let tileIndex = i / perTile;
  let localIndex = i % perTile;
  let axis = u32(sg.metric.w) + 1u;
  let local = vec3u(localIndex % axis, (localIndex / axis) % axis, localIndex / (axis * axis));
  let query = vec4f(sg_node(sg_tile(tileIndex), local), 0.0);
  let start = sgPlan[8u + tileIndex * 4u + 3u];
  var end = sgPlan[2];
  if (tileIndex + 1u < sgPlan[1]) { end = sgPlan[8u + (tileIndex + 1u) * 4u + 3u]; }
  var a = GeoAccumulator(vec2f(0.0), vec3f(0.0), vec3f(0.0), true);
  for (var r = start; r < end; r++) {
    let p = sgPlan[8u + sg.control.z * 4u + r];
    if (sg.budget.w == 1u && sgParticles[p].w == 0.0) { continue; }
    a = geoAccumulate(query, sgParticles[p], sg.metric.y, a);
    if (!a.valid) { sg_fail(2u); return; }
  }
  let result = geoFinish(a, sg.metric.y, sg.metric.z);
  if (result.y != 1.0) { sg_fail(2u); return; }
  sgCandidate[32u + sg.control.z * 4u + i * 4u] = bitcast<u32>(result.x);
  atomicAdd(&sgStatus[1], 1u);
  atomicAdd(&sgStatus[3], end - start);
}

@compute @workgroup_size(1)
fn validateSparseGeometricField(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!sg_ready()) { sg_fail(1u); return; }
  if (sgCandidate[0] != 3u || sgCandidate[3] != sg.control.x) { sg_fail(1u); return; }
  if (atomicLoad(&sgStatus[1]) != sgCandidate[2] || atomicLoad(&sgStatus[2]) != sgCandidate[1]
    || atomicLoad(&sgStatus[3]) != sgCandidate[12]) { sg_fail(1u); return; }
}

@compute @workgroup_size(64)
fn publishSparseGeometricField(@builtin(global_invocation_id) gid: vec3u) {
  for (var j = 0u; j < 4u; j++) {
    let i = gid.x * 4u + j;
    if (i >= sg.budget.z || i >= arrayLength(&sgPublished) || i >= arrayLength(&sgFrozen)) { continue; }
    if (!sg_ready()) { sgPublished[i] = sgFrozen[i]; }
    else { sgPublished[i] = sgCandidate[i]; }
  }
}
