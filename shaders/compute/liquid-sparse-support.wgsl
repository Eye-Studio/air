// surface_shift_jam / surface_outward_sum are assembled from liquid-surface.wgsl.
struct SparseParams {
  control: vec4u, // count, referenceCapacity (power of two), tileCapacity, rejection (host reserved 0)
  metrics: vec4f, // pitch, supportRadius, tileCells, 0 static 3D / 2 planar film
  sort: vec4u, // bitonic k, j, output words, reserved
}
@group(0) @binding(0) var<uniform> sp: SparseParams;
@group(0) @binding(1) var<storage, read> particles: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> raw: array<vec4i>;
@group(0) @binding(3) var<storage, read_write> status: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> candidate: array<u32>;
@group(0) @binding(5) var<storage, read_write> published: array<u32>;
@group(0) @binding(6) var<storage, read> frozen: array<u32>;
const SP_SENTINEL: i32 = 2147483647;
const SP_MAX_F32: f32 = 3.4028234663852886e38;

fn sp_finite(v: f32) -> bool { return abs(v) <= SP_MAX_F32; }
fn sp_fail() {
  if (arrayLength(&status) > 0u) { atomicOr(&status[0], 1u); }
}
fn sp_valid() -> bool {
  let refs = sp.control.y;
  let tiles = sp.control.z;
  if (sp.control.x > 8192u) { return false; }
  if (refs < 1u || refs > 32768u) { return false; }
  if ((refs & (refs - 1u)) != 0u) { return false; }
  if (tiles < 1u || tiles > 2048u) { return false; }
  if (sp.control.w != 0u || sp.sort.w != 0u) { return false; }
  if (sp.metrics.w != 0.0 && sp.metrics.w != 2.0) { return false; }
  if (!sp_finite(sp.metrics.x) || sp.metrics.x < 1.1754943508222875e-38) { return false; }
  if (!sp_finite(sp.metrics.y) || sp.metrics.y < 1.1754943508222875e-38) { return false; }
  if (!sp_finite(sp.metrics.z) || sp.metrics.z < 2.0 || sp.metrics.z > 16.0) { return false; }
  if (floor(sp.metrics.z) != sp.metrics.z) { return false; }
  if (sp.sort.z != 8u + tiles * 4u + refs) { return false; }
  if (arrayLength(&particles) < sp.control.x) { return false; }
  if (arrayLength(&raw) < refs) { return false; }
  if (arrayLength(&status) < 4u) { return false; }
  if (arrayLength(&candidate) < sp.sort.z) { return false; }
  if (arrayLength(&published) < sp.sort.z) { return false; }
  if (arrayLength(&frozen) < sp.sort.z) { return false; }
  return true;
}
fn sp_ready() -> bool {
  if (!sp_valid()) { return false; }
  return atomicLoad(&status[0]) == 0u;
}
fn sp_coord(i: i32) -> f32 { return sp.metrics.x * f32(i); }
fn sp_lower_index(bound: f32) -> i32 {
  let q = floor(bound / sp.metrics.x);
  let limit = 8388607.0 - sp.metrics.z - 2.0;
  if (!sp_finite(q) || abs(q) > limit + 4.0) { return SP_SENTINEL; }
  var index = i32(q);
  // Rounded division is only an estimate. Verify against the actual f32 lattice.
  for (var attempt = 0u; attempt < 4u; attempt++) {
    let here = sp_coord(index);
    let next = sp_coord(index + 1);
    if (!sp_finite(here) || !sp_finite(next) || next <= here) { return SP_SENTINEL; }
    if (here > bound) { index--; }
    else if (next <= bound) { index++; }
    else {
      if (abs(index) > i32(limit)) { return SP_SENTINEL; }
      return index;
    }
  }
  return SP_SENTINEL;
}
fn sp_tile(index: i32) -> i32 { return i32(floor(f32(index) / sp.metrics.z)); }
fn sp_planar_range(point: vec4f) -> vec4i {
  let sentinel = vec4i(SP_SENTINEL);
  if (!sp_finite(point.x) || !sp_finite(point.y) || !sp_finite(point.z) || !sp_finite(point.w)) {
    return sentinel;
  }
  let center = vec3f(point.x, 0.0, point.y);
  var loX = 0;
  var loZ = 0;
  var hiX = 0;
  var hiZ = 0;
  for (var axis = 0u; axis < 2u; axis++) {
    let coord = select(center.z, center.x, axis == 0u);
    let lower = surface_outward_sum(coord, -sp.metrics.y, true);
    let upper = surface_outward_sum(coord, sp.metrics.y, true);
    let envelopeUpper = surface_outward_sum(coord, sp.metrics.y, false);
    if (!sp_finite(lower) || !sp_finite(envelopeUpper) || abs(lower) > 4096.0 || abs(envelopeUpper) > 4096.0) {
      return sentinel;
    }
    let a = sp_lower_index(lower);
    let b = sp_lower_index(upper);
    if (a == SP_SENTINEL || b == SP_SENTINEL) { return sentinel; }
    let lo = sp_tile(a - 1);
    let hi = sp_tile(b + 1);
    if (hi < lo) { return sentinel; }
    if (axis == 0u) { loX = lo; hiX = hi; } else { loZ = lo; hiZ = hi; }
  }
  return vec4i(loX, loZ, hiX, hiZ);
}
fn sp_tile_valid(t: vec3i) -> bool {
  let cells = i32(sp.metrics.z);
  let planar = sp.metrics.w == 2.0;
  if (planar && t.y != 0) { return false; }
  for (var axis = 0u; axis < 3u; axis++) {
    if (planar && axis == 1u) { continue; }
    let start = t[axis] * cells;
    var previous = sp_coord(start);
    if (!sp_finite(previous)) { return false; }
    for (var n = 1; n <= cells; n++) {
      let next = sp_coord(start + n);
      if (!sp_finite(next) || next <= previous) { return false; }
      previous = next;
    }
  }
  return true;
}
fn sp_less(a: vec4i, b: vec4i) -> bool {
  if (a.z != b.z) { return a.z < b.z; }
  if (a.y != b.y) { return a.y < b.y; }
  if (a.x != b.x) { return a.x < b.x; }
  return a.w < b.w;
}

@compute @workgroup_size(64)
fn clearSparseSupport(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i == 0u) {
    if (arrayLength(&status) < 4u) { sp_fail(); return; }
    atomicStore(&status[0], 0u);
    atomicStore(&status[1], 0u);
    atomicStore(&status[2], 0u);
    atomicStore(&status[3], 0u);
    if (!sp_valid()) { sp_fail(); }
  }
  // No other lane changes failure flags: reset and validation cannot race.
  if (!sp_valid()) { return; }
  if (i < sp.control.y) { raw[i] = vec4i(SP_SENTINEL); }
  if (i < sp.sort.z) { candidate[i] = 0u; }
}

@compute @workgroup_size(1)
fn enumerateSparseSupport(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!sp_ready()) { sp_fail(); return; }
  var total = 0u;
  let planar = sp.metrics.w == 2.0;
  for (var p = 0u; p < sp.control.x; p++) {
    let point = particles[p];
    if (!sp_finite(point.x) || !sp_finite(point.y) || !sp_finite(point.z) || !sp_finite(point.w)) {
      sp_fail(); return;
    }
    // Planar film records are [x, z, positive-normal volume, 0]; spatial center is [x, 0, z].
    if (planar && (point.w != 0.0 || point.z < 1.1754943508222875e-38
      || sp.metrics.y < 32.0 * 1.1920928955078125e-7 * abs(point.x)
      || sp.metrics.y < 32.0 * 1.1920928955078125e-7 * abs(point.y))) { sp_fail(); return; }
    var lo = vec3i(0);
    var hi = vec3i(0);
    if (planar) {
      let range = sp_planar_range(point);
      if (range.x == SP_SENTINEL || range.y == SP_SENTINEL || range.z == SP_SENTINEL || range.w == SP_SENTINEL) {
        sp_fail(); return;
      }
      lo = vec3i(range.x, 0, range.y);
      hi = vec3i(range.z, 0, range.w);
    } else {
      let center = point.xyz;
      for (var axis = 0u; axis < 3u; axis++) {
        // A lattice coordinate is itself f32: comparison with floor(exact sum)
        // is equivalent to comparison with that exact sum. Do not round high up.
        let lower = surface_outward_sum(center[axis], -sp.metrics.y, true);
        let upper = surface_outward_sum(center[axis], sp.metrics.y, true);
        // Round upper outwards only for the authored local-coordinate envelope.
        let envelopeUpper = surface_outward_sum(center[axis], sp.metrics.y, false);
        if (!sp_finite(lower) || !sp_finite(envelopeUpper) || abs(lower) > 4096.0 || abs(envelopeUpper) > 4096.0) {
          sp_fail(); return;
        }
        let a = sp_lower_index(lower);
        let b = sp_lower_index(upper);
        if (a == SP_SENTINEL || b == SP_SENTINEL) { sp_fail(); return; }
        lo[axis] = sp_tile(a - 1);
        hi[axis] = sp_tile(b + 1);
        if (hi[axis] < lo[axis]) { sp_fail(); return; }
      }
    }
    let dx = u32(hi.x - lo.x + 1);
    let dy = u32(hi.y - lo.y + 1);
    let dz = u32(hi.z - lo.z + 1);
    let remaining = sp.control.y - total;
    if (dx > remaining) { sp_fail(); return; }
    if (dy > remaining / dx) { sp_fail(); return; }
    let xy = dx * dy;
    if (dz > remaining / xy) { sp_fail(); return; }
    for (var z = lo.z; z <= hi.z; z++) {
      for (var y = lo.y; y <= hi.y; y++) {
        for (var x = lo.x; x <= hi.x; x++) {
          let tile = vec3i(x, y, z);
          if (!sp_tile_valid(tile)) { sp_fail(); return; }
          raw[total] = vec4i(tile, i32(p)); total++;
        }
      }
    }
    atomicStore(&status[3], p + 1u);
  }
  atomicStore(&status[2], total);
}

@compute @workgroup_size(64)
fn sortSparseSupport(@builtin(global_invocation_id) gid: vec3u) {
  if (!sp_ready()) { return; }
  let k = sp.sort.x;
  let j = sp.sort.y;
  if (k < 2u || k > sp.control.y || (k & (k - 1u)) != 0u) { sp_fail(); return; }
  if (j < 1u || j >= k || (j & (j - 1u)) != 0u) { sp_fail(); return; }
  let i = gid.x;
  if (i >= sp.control.y) { return; }
  let partner = i ^ j;
  if (partner >= sp.control.y) { sp_fail(); return; }
  if (i >= partner) { return; }
  let a = raw[i];
  let b = raw[partner];
  let ascending = (i & k) == 0u;
  if ((ascending && sp_less(b, a)) || (!ascending && sp_less(a, b))) {
    raw[i] = b; raw[partner] = a;
  }
}

@compute @workgroup_size(1)
fn compactSparseSupport(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!sp_ready()) { sp_fail(); return; }
  if (atomicLoad(&status[3]) != sp.control.x) { sp_fail(); return; }
  let refs = atomicLoad(&status[2]);
  if (refs > sp.control.y) { sp_fail(); return; }
  var tiles = 0u;
  var previous = vec4i(0);
  for (var i = 0u; i < refs; i++) {
    let item = raw[i];
    if (item.w < 0 || u32(item.w) >= sp.control.x) { sp_fail(); return; }
    if (i > 0u && !sp_less(previous, item)) { sp_fail(); return; }
    if (i == 0u || any(item.xyz != previous.xyz)) {
      if (tiles >= sp.control.z) { sp_fail(); return; }
      let offset = 8u + tiles * 4u;
      candidate[offset] = bitcast<u32>(item.x);
      candidate[offset + 1u] = bitcast<u32>(item.y);
      candidate[offset + 2u] = bitcast<u32>(item.z);
      candidate[offset + 3u] = i;
      tiles++;
    }
    candidate[8u + sp.control.z * 4u + i] = u32(item.w);
    previous = item;
  }
  // Inactive candidate words were cleared in parallel, not by this serial scan.
  candidate[0] = 1u; candidate[1] = tiles; candidate[2] = refs; candidate[3] = sp.control.x;
  candidate[4] = bitcast<u32>(sp.metrics.x); candidate[5] = bitcast<u32>(sp.metrics.y);
  candidate[6] = u32(sp.metrics.z); candidate[7] = u32(sp.metrics.w);
  atomicStore(&status[1], tiles);
}

@compute @workgroup_size(1)
fn validateSparseSupport(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!sp_ready()) { sp_fail(); return; }
  if (atomicLoad(&status[3]) != sp.control.x) { sp_fail(); return; }
  if (candidate[0] != 1u) { sp_fail(); return; }
  if (candidate[1] != atomicLoad(&status[1]) || candidate[1] > sp.control.z) { sp_fail(); return; }
  if (candidate[2] != atomicLoad(&status[2]) || candidate[2] > sp.control.y) { sp_fail(); return; }
  if (candidate[3] != sp.control.x) { sp_fail(); return; }
  if (candidate[4] != bitcast<u32>(sp.metrics.x) || candidate[5] != bitcast<u32>(sp.metrics.y)) { sp_fail(); return; }
  if (candidate[6] != u32(sp.metrics.z) || candidate[7] != u32(sp.metrics.w)) { sp_fail(); return; }
}

@compute @workgroup_size(64)
fn publishSparseSupport(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= sp.sort.z || i >= arrayLength(&published) || i >= arrayLength(&frozen)) { return; }
  // Each lane sees the same immutable post-compaction decision. No partial publish.
  if (!sp_ready()) { published[i] = frozen[i]; return; }
  if (atomicLoad(&status[3]) != sp.control.x) { published[i] = frozen[i]; return; }
  if (candidate[0] != 1u || candidate[1] != atomicLoad(&status[1])
    || candidate[2] != atomicLoad(&status[2]) || candidate[3] != sp.control.x) {
    published[i] = frozen[i]; return;
  }
  published[i] = candidate[i];
}
