// GPU-resident spatial CSR builder for indexed boundary forces.
// reuseStatic=0 and sort.zw=0: private graph, host frozen CSR is not reused.
// reuseStatic=1: caller-owned cached complete topology supplies solid/solid candidates.
// Failure writes offsets[0]=0xffffffff so indexed force clear rejects the graph.
// NOT wetting, pressure, CCD, gameplay FPS or visual acceptance.
struct BoundaryNeighborParams {
  control: vec4u, // count, sortCapacity power2, maxEdges, maxCandidateVisitsPerRow
  metrics: vec4f, // kernelSupport, cellWidth, paddedRadius, 0
  sort: vec4u, // bitonic k, j, countF, mode(0 full / 1 brute reuse / 2 spatial reuse)
  cache: vec4u, // neighbor word capacity, cached raw capacity, current fluid raw capacity, 0
}
@group(0) @binding(0) var<uniform> bp: BoundaryNeighborParams;
@group(0) @binding(1) var<storage, read> positions: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> raw: array<vec4i>;
@group(0) @binding(3) var<storage, read_write> counts: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> offsets: array<u32>;
@group(0) @binding(5) var<storage, read_write> neighbors: array<u32>;
@group(0) @binding(6) var<storage, read_write> status: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read> cachedOffsets: array<u32>;
@group(0) @binding(8) var<storage, read> cachedNeighbors: array<u32>;
const BN_SENTINEL: i32 = 2147483647;
const BN_FAIL_OFFSET: u32 = 0xffffffffu;
const BN_MAX_F32: f32 = 3.4028234663852886e38;
const BN_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const BN_LOCAL: f32 = 4096.0;
const BN_CELL_ABS: f32 = 1048574.0;
const BN_MAX_COUNT: u32 = 65536u;
const BN_MAX_EDGES: u32 = 16000000u;
const BN_MAX_VISITS: u32 = 2000000u;

fn bn_finite(v: f32) -> bool { return abs(v) <= BN_MAX_F32; }
fn bn_finite3(v: vec3f) -> bool { return all(abs(v) <= vec3f(BN_MAX_F32)); }
fn bn_finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(BN_MAX_F32)); }
fn bn_normal(v: f32) -> bool { return bn_finite(v) && abs(v) >= BN_MIN_NORMAL; }
fn bn_fail() {
  if (arrayLength(&status) >= 4u) { atomicOr(&status[0], 1u); }
}
fn bn_power2(v: u32) -> bool { return v >= 1u && (v & (v - 1u)) == 0u; }
fn bn_reuse() -> bool { return bp.sort.w != 0u; }
fn bn_indexed() -> bool { return bp.sort.w == 2u; }
fn bn_cacheLayoutOk(count: u32) -> bool {
  if (bp.sort.z > count) { return false; }
  if (arrayLength(&cachedOffsets) != count + 1u + (count - bp.sort.z) * 4u) { return false; }
  if (cachedOffsets[0] != 0u) { return false; }
  if (bn_indexed()) {
    if (bp.cache.x < 1u || bp.cache.x > bp.control.z || bp.cache.y != bp.control.y ||
        !bn_power2(bp.cache.z) || bp.cache.z < max(1u, bp.sort.z) || bp.cache.z > bp.control.y || bp.cache.w != 0u) { return false; }
    if (arrayLength(&cachedNeighbors) != bp.cache.x + bp.cache.y * 4u) { return false; }
    return cachedOffsets[count] <= bp.cache.x;
  }
  return cachedOffsets[count] <= arrayLength(&cachedNeighbors);
}
fn bn_paramsOk() -> bool {
  let count = bp.control.x;
  let cap = bp.control.y;
  let maxEdges = bp.control.z;
  let maxVisits = bp.control.w;
  let h = bp.metrics.x;
  let width = bp.metrics.y;
  let radius = bp.metrics.z;
  let twoR = 2.0 * radius;
  let r2 = radius * radius;
  if (count > BN_MAX_COUNT || count > cap) { return false; }
  if (!bn_power2(cap) || cap > BN_MAX_COUNT) { return false; }
  if (maxEdges < 1u || maxEdges > BN_MAX_EDGES) { return false; }
  if (maxVisits < 1u || maxVisits > BN_MAX_VISITS) { return false; }
  if (bp.metrics.w != 0.0) { return false; }
  if (!bn_indexed() && any(bp.cache != vec4u(0u))) { return false; }
  if (bp.sort.w == 0u) {
    if (bp.sort.z != 0u) { return false; }
  } else if (bp.sort.w == 1u || bp.sort.w == 2u) {
    if (!bn_indexed() && (bp.sort.x != 0u || bp.sort.y != 0u)) { return false; }
    if (bn_indexed() && (bp.sort.x != 0u || bp.sort.y != 0u) &&
        (!bn_power2(bp.sort.x) || bp.sort.x < 2u || bp.sort.x > bp.cache.z ||
         !bn_power2(bp.sort.y) || bp.sort.y >= bp.sort.x)) { return false; }
    if (bp.sort.z > count) { return false; }
    if (!bn_cacheLayoutOk(count)) { return false; }
  } else {
    return false;
  }
  if (!bn_normal(h) || h <= 0.0) { return false; }
  if (!bn_normal(width) || width <= 0.0) { return false; }
  if (!bn_normal(radius) || radius <= 0.0) { return false; }
  if (!bn_finite(twoR) || !bn_normal(r2) || width < twoR) { return false; }
  if (radius < h) { return false; }
  if (arrayLength(&positions) < count) { return false; }
  if (arrayLength(&raw) < cap + (cap + 63u) / 64u) { return false; }
  if (arrayLength(&counts) < cap) { return false; }
  if (arrayLength(&offsets) < count + 1u) { return false; }
  if (arrayLength(&neighbors) < maxEdges) { return false; }
  if (arrayLength(&status) < 4u) { return false; }
  return true;
}
fn bn_ready() -> bool {
  if (!bn_paramsOk()) { return false; }
  return atomicLoad(&status[0]) == 0u;
}
fn rawLess(a: vec4i, b: vec4i) -> bool {
  if (a.x != b.x) { return a.x < b.x; }
  if (a.y != b.y) { return a.y < b.y; }
  if (a.z != b.z) { return a.z < b.z; }
  return a.w < b.w;
}
fn correctedCell(p: vec3f, width: f32) -> vec3f {
  var cell = floor(p / width);
  for (var axis = 0u; axis < 3u; axis++) {
    if (fma(-cell[axis], width, p[axis]) < 0.0) { cell[axis] -= 1.0; }
    else if (fma(-(cell[axis] + 1.0), width, p[axis]) >= 0.0) { cell[axis] += 1.0; }
  }
  return cell;
}
fn cellResidualOk(p: vec3f, width: f32, cell: vec3f) -> bool {
  if (!bn_finite3(p) || !bn_finite3(cell) || !bn_finite(width)) { return false; }
  if (!all(abs(p) <= vec3f(BN_LOCAL))) { return false; }
  if (!all(abs(cell) <= vec3f(BN_CELL_ABS))) { return false; }
  if (!all(cell == floor(cell))) { return false; }
  for (var axis = 0u; axis < 3u; axis++) {
    let lo = fma(-cell[axis], width, p[axis]);
    let hi = fma(-(cell[axis] + 1.0), width, p[axis]);
    if (!bn_finite(lo) || !bn_finite(hi) || !(lo >= 0.0 && hi < 0.0)) { return false; }
  }
  return true;
}
fn classifyCell(p: vec4f) -> vec4i {
  if (!bn_finite4(p) || !all(abs(p.xyz) <= vec3f(BN_LOCAL))) { return vec4i(BN_SENTINEL); }
  let cell = correctedCell(p.xyz, bp.metrics.y);
  if (!cellResidualOk(p.xyz, bp.metrics.y, cell)) { return vec4i(BN_SENTINEL); }
  return vec4i(vec3i(cell), 0);
}
fn withinPaddedRadius(a: vec3f, b: vec3f) -> bool {
  let d = a - b;
  let d2 = dot(d, d);
  let r2 = bp.metrics.z * bp.metrics.z;
  return bn_finite(d2) && bn_finite(r2) && d2 <= r2;
}
fn lowerBoundRaw(key: vec4i, n: u32) -> u32 {
  var lo = 0u;
  var hi = n;
  loop {
    if (lo >= hi) { break; }
    let mid = lo + ((hi - lo) / 2u);
    if (mid >= arrayLength(&raw)) { return n; }
    if (rawLess(raw[mid], key)) { lo = mid + 1u; }
    else { hi = mid; }
  }
  return lo;
}
fn cellRange(cell: vec3i, n: u32) -> vec2u {
  let loKey = vec4i(cell, i32(-2147483647) - 1);
  let hiKey = vec4i(cell.x, cell.y, cell.z + 1, i32(-2147483647) - 1);
  return vec2u(lowerBoundRaw(loKey, n), lowerBoundRaw(hiKey, n));
}
fn stencilCell(center: vec3i, s: u32) -> vec3i {
  let x = i32(s % 3u) - 1;
  let y = i32((s / 3u) % 3u) - 1;
  let z = i32(s / 9u) - 1;
  return center + vec3i(x, y, z);
}
fn bn_cachedRow(i: u32, count: u32) -> vec2u {
  if (i + 1u >= arrayLength(&cachedOffsets) || count >= arrayLength(&cachedOffsets)) {
    return vec2u(BN_FAIL_OFFSET);
  }
  let start = cachedOffsets[i];
  let end = cachedOffsets[i + 1u];
  let last = cachedOffsets[count];
  if (end < start || start > last || end > last) { return vec2u(BN_FAIL_OFFSET); }
  if (end > arrayLength(&cachedNeighbors)) { return vec2u(BN_FAIL_OFFSET); }
  return vec2u(start, end);
}
fn bn_emit(rowStart: u32, rowEnd: u32, expected: u32, emitted: u32, id: u32) -> bool {
  if (emitted >= expected) { return false; }
  let outIndex = rowStart + emitted;
  if (outIndex >= rowEnd || outIndex >= arrayLength(&neighbors)) { return false; }
  neighbors[outIndex] = id;
  return true;
}
fn bn_cachedRaw(index: u32) -> vec4i {
  if (index >= bp.cache.y) { return vec4i(BN_SENTINEL); }
  let base = bp.cache.x + index * 4u;
  if (base + 3u >= arrayLength(&cachedNeighbors)) { return vec4i(BN_SENTINEL); }
  return bitcast<vec4i>(vec4u(cachedNeighbors[base], cachedNeighbors[base + 1u],
    cachedNeighbors[base + 2u], cachedNeighbors[base + 3u]));
}
fn bn_lowerCached(key: vec4i) -> u32 {
  var lo = 0u;
  var hi = bp.control.x;
  loop {
    if (lo >= hi) { break; }
    let mid = lo + (hi - lo) / 2u;
    if (rawLess(bn_cachedRaw(mid), key)) { lo = mid + 1u; }
    else { hi = mid; }
  }
  return lo;
}
fn bn_cachedCellRange(cell: vec3i) -> vec2u {
  return vec2u(bn_lowerCached(vec4i(cell, i32(-2147483647) - 1)),
    bn_lowerCached(vec4i(cell.x, cell.y, cell.z + 1, i32(-2147483647) - 1)));
}
// Lane0..26 reads new fluid cells;27..53 reads frozen cells;54 reads a solid CSR row.
// Return the first eligible ID and cursor, including skipped old fluid records.
fn bn_spatialHead(lane: u32, start: u32, end: u32, rowStart: u32) -> vec2u {
  var cursor = start;
  loop {
    if (cursor >= end) { return vec2u(BN_FAIL_OFFSET, cursor); }
    var id = BN_FAIL_OFFSET;
    if (lane < 27u) {
      if (cursor >= bp.sort.z || cursor >= arrayLength(&raw)) { bn_fail(); return vec2u(BN_FAIL_OFFSET, end); }
      let item = raw[cursor];
      if (item.w < 0 || u32(item.w) >= bp.sort.z) { bn_fail(); return vec2u(BN_FAIL_OFFSET, end); }
      id = u32(item.w);
    } else if (lane < 54u) {
      if (cursor >= bp.control.x) { bn_fail(); return vec2u(BN_FAIL_OFFSET, end); }
      let item = bn_cachedRaw(cursor);
      if (item.w < 0 || u32(item.w) >= bp.control.x) { bn_fail(); return vec2u(BN_FAIL_OFFSET, end); }
      id = u32(item.w);
    } else {
      if (cursor >= bp.cache.x || cursor >= arrayLength(&cachedNeighbors)) { bn_fail(); return vec2u(BN_FAIL_OFFSET, end); }
      id = cachedNeighbors[cursor];
      if (id >= bp.control.x || (cursor > rowStart && id <= cachedNeighbors[cursor - 1u])) {
        bn_fail(); return vec2u(BN_FAIL_OFFSET, end);
      }
    }
    if (lane < 27u || id >= bp.sort.z) { return vec2u(id, cursor); }
    cursor += 1u;
  }
}
// Count and fill share the same traversal; only the final output action differs.
fn bn_spatialReuseRow(i: u32, publish: bool) -> bool {
  let countF = bp.sort.z;
  let p = positions[i];
  let cell = classifyCell(p);
  if (cell.x == BN_SENTINEL) { bn_fail(); return false; }
  var rowStart = 0u;
  var rowEnd = 0u;
  var expected = 0u;
  if (publish) {
    rowStart = offsets[i]; rowEnd = offsets[i + 1u]; expected = atomicLoad(&counts[i]);
    if (rowEnd < rowStart || rowEnd - rowStart != expected || rowEnd > bp.control.z ||
        rowEnd > arrayLength(&neighbors)) { bn_fail(); return false; }
  }
  var cursor: array<u32, 55>;
  var ends: array<u32, 55>;
  var heap: array<vec2u, 55>;
  var heapSize = 0u;
  var visits = 0u;
  var cachedRowStart = 0u;
  for (var lane = 0u; lane < 55u; lane++) {
    var range = vec2u(0u);
    if (lane < 27u) { range = cellRange(stencilCell(cell.xyz, lane), countF); }
    else if (lane < 54u && i < countF) {
      range = bn_cachedCellRange(stencilCell(cell.xyz, lane - 27u));
    } else if (lane == 54u && i >= countF) {
      range = bn_cachedRow(i, bp.control.x);
      cachedRowStart = range.x;
      if (range.x == BN_FAIL_OFFSET || range.y > bp.cache.x) { bn_fail(); return false; }
    }
    if (range.x > range.y) { bn_fail(); return false; }
    let head = bn_spatialHead(lane, range.x, range.y, cachedRowStart);
    let skipped = head.y - range.x;
    if (skipped > bp.control.w - visits) { bn_fail(); return false; }
    visits += skipped;
    cursor[lane] = head.y; ends[lane] = range.y;
    if (head.x != BN_FAIL_OFFSET) {
      let value = vec2u(head.x, lane);
      var slot = heapSize; heapSize += 1u;
      loop {
        if (slot == 0u) { break; }
        let parent = (slot - 1u) / 2u;
        if (heap[parent].x <= value.x) { break; }
        heap[slot] = heap[parent]; slot = parent;
      }
      heap[slot] = value;
    }
  }
  var emitted = 0u;
  var previous = BN_FAIL_OFFSET;
  var sawSelf = false;
  loop {
    if (heapSize == 0u) { break; }
    let id = heap[0].x;
    let lane = heap[0].y;
    if (id >= bp.control.x || (previous != BN_FAIL_OFFSET && id <= previous) || visits >= bp.control.w) {
      bn_fail(); return false;
    }
    visits += 1u; previous = id;
    let q = positions[id];
    if (!bn_finite4(q)) { bn_fail(); return false; }
    if (withinPaddedRadius(p.xyz, q.xyz)) {
      if (publish && !bn_emit(rowStart, rowEnd, expected, emitted, id)) { bn_fail(); return false; }
      emitted += 1u; sawSelf = sawSelf || id == i;
    }
    let start = cursor[lane] + 1u;
    let head = bn_spatialHead(lane, start, ends[lane], cachedRowStart);
    let skipped = head.y - start;
    if (skipped > bp.control.w - visits) { bn_fail(); return false; }
    visits += skipped; cursor[lane] = head.y;
    var replacement: vec2u;
    if (head.x != BN_FAIL_OFFSET) { replacement = vec2u(head.x, lane); }
    else { heapSize -= 1u; replacement = heap[heapSize]; }
    if (heapSize > 0u) {
      var slot = 0u;
      loop {
        let left = slot * 2u + 1u;
        if (left >= heapSize) { break; }
        var child = left;
        let right = left + 1u;
        if (right < heapSize && heap[right].x < heap[left].x) { child = right; }
        if (replacement.x <= heap[child].x) { break; }
        heap[slot] = heap[child]; slot = child;
      }
      heap[slot] = replacement;
    }
  }
  if (!sawSelf || (publish && emitted != expected)) { bn_fail(); return false; }
  if (publish) { atomicAdd(&status[3], 1u); }
  else { atomicStore(&counts[i], emitted); atomicAdd(&status[2], 1u); }
  return true;
}
fn bn_countReuseRow(i: u32) -> bool {
  let count = bp.control.x;
  let countF = bp.sort.z;
  let maxVisits = bp.control.w;
  let p = positions[i];
  if (classifyCell(p).x == BN_SENTINEL) { bn_fail(); return false; }
  var visits = 0u;
  var accepted = 0u;
  var sawSelf = false;
  if (i < countF) {
    for (var j = 0u; j < count; j++) {
      if (visits >= maxVisits) { bn_fail(); return false; }
      visits += 1u;
      if (j >= arrayLength(&positions)) { bn_fail(); return false; }
      let q = positions[j];
      if (!bn_finite4(q)) { bn_fail(); return false; }
      if (withinPaddedRadius(p.xyz, q.xyz)) {
        accepted += 1u;
        sawSelf = sawSelf || j == i;
      }
    }
  } else {
    for (var j = 0u; j < countF; j++) {
      if (visits >= maxVisits) { bn_fail(); return false; }
      visits += 1u;
      if (j >= arrayLength(&positions)) { bn_fail(); return false; }
      let q = positions[j];
      if (!bn_finite4(q)) { bn_fail(); return false; }
      if (withinPaddedRadius(p.xyz, q.xyz)) { accepted += 1u; }
    }
    let row = bn_cachedRow(i, count);
    if (row.x == BN_FAIL_OFFSET) { bn_fail(); return false; }
    var prev = BN_FAIL_OFFSET;
    var sawCachedSelf = false;
    var idx = row.x;
    loop {
      if (idx >= row.y) { break; }
      if (visits >= maxVisits) { bn_fail(); return false; }
      visits += 1u;
      if (idx >= arrayLength(&cachedNeighbors)) { bn_fail(); return false; }
      let j = cachedNeighbors[idx];
      if (j >= count) { bn_fail(); return false; }
      if (prev != BN_FAIL_OFFSET && j <= prev) { bn_fail(); return false; }
      prev = j;
      if (j >= arrayLength(&positions)) { bn_fail(); return false; }
      let q = positions[j];
      if (!bn_finite4(q)) { bn_fail(); return false; }
      sawCachedSelf = sawCachedSelf || j == i;
      if (j >= countF && withinPaddedRadius(p.xyz, q.xyz)) {
        accepted += 1u;
        sawSelf = sawSelf || j == i;
      }
      idx += 1u;
    }
    if (!sawCachedSelf) { bn_fail(); return false; }
  }
  if (!sawSelf) { bn_fail(); return false; }
  atomicStore(&counts[i], accepted);
  atomicAdd(&status[2], 1u);
  return true;
}
fn bn_fillReuseRow(i: u32) -> bool {
  let count = bp.control.x;
  let countF = bp.sort.z;
  let maxVisits = bp.control.w;
  let rowStart = offsets[i];
  let rowEnd = offsets[i + 1u];
  let expected = atomicLoad(&counts[i]);
  if (rowEnd < rowStart || (rowEnd - rowStart) != expected) { bn_fail(); return false; }
  if (rowEnd > bp.control.z || rowEnd > arrayLength(&neighbors)) { bn_fail(); return false; }
  let p = positions[i];
  if (classifyCell(p).x == BN_SENTINEL) { bn_fail(); return false; }
  var visits = 0u;
  var emitted = 0u;
  var previous = BN_FAIL_OFFSET;
  var sawSelf = false;
  if (i < countF) {
    for (var j = 0u; j < count; j++) {
      if (visits >= maxVisits) { bn_fail(); return false; }
      visits += 1u;
      if (j >= arrayLength(&positions)) { bn_fail(); return false; }
      let q = positions[j];
      if (!bn_finite4(q)) { bn_fail(); return false; }
      if (withinPaddedRadius(p.xyz, q.xyz)) {
        if (previous != BN_FAIL_OFFSET && j <= previous) { bn_fail(); return false; }
        previous = j;
        if (!bn_emit(rowStart, rowEnd, expected, emitted, j)) { bn_fail(); return false; }
        emitted += 1u;
        sawSelf = sawSelf || j == i;
      }
    }
  } else {
    for (var j = 0u; j < countF; j++) {
      if (visits >= maxVisits) { bn_fail(); return false; }
      visits += 1u;
      if (j >= arrayLength(&positions)) { bn_fail(); return false; }
      let q = positions[j];
      if (!bn_finite4(q)) { bn_fail(); return false; }
      if (withinPaddedRadius(p.xyz, q.xyz)) {
        if (previous != BN_FAIL_OFFSET && j <= previous) { bn_fail(); return false; }
        previous = j;
        if (!bn_emit(rowStart, rowEnd, expected, emitted, j)) { bn_fail(); return false; }
        emitted += 1u;
      }
    }
    let row = bn_cachedRow(i, count);
    if (row.x == BN_FAIL_OFFSET) { bn_fail(); return false; }
    var prev = BN_FAIL_OFFSET;
    var sawCachedSelf = false;
    var idx = row.x;
    loop {
      if (idx >= row.y) { break; }
      if (visits >= maxVisits) { bn_fail(); return false; }
      visits += 1u;
      if (idx >= arrayLength(&cachedNeighbors)) { bn_fail(); return false; }
      let j = cachedNeighbors[idx];
      if (j >= count) { bn_fail(); return false; }
      if (prev != BN_FAIL_OFFSET && j <= prev) { bn_fail(); return false; }
      prev = j;
      if (j >= arrayLength(&positions)) { bn_fail(); return false; }
      let q = positions[j];
      if (!bn_finite4(q)) { bn_fail(); return false; }
      sawCachedSelf = sawCachedSelf || j == i;
      if (j >= countF && withinPaddedRadius(p.xyz, q.xyz)) {
        if (previous != BN_FAIL_OFFSET && j <= previous) { bn_fail(); return false; }
        previous = j;
        if (!bn_emit(rowStart, rowEnd, expected, emitted, j)) { bn_fail(); return false; }
        emitted += 1u;
        sawSelf = sawSelf || j == i;
      }
      idx += 1u;
    }
    if (!sawCachedSelf) { bn_fail(); return false; }
  }
  if (emitted != expected || !sawSelf) { bn_fail(); return false; }
  atomicAdd(&status[3], 1u);
  return true;
}

@compute @workgroup_size(64)
fn clearBoundaryNeighbors(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i == 0u) {
    if (arrayLength(&status) < 4u) { return; }
    atomicStore(&status[0], 0u);
    atomicStore(&status[1], 0u);
    atomicStore(&status[2], 0u);
    atomicStore(&status[3], 0u);
    if (!bn_paramsOk()) { bn_fail(); }
  }
  if (!bn_paramsOk()) { return; }
  if (i < bp.control.y) {
    if (i < arrayLength(&raw)) { raw[i] = vec4i(BN_SENTINEL); }
    if (i < arrayLength(&counts)) { atomicStore(&counts[i], 0u); }
  }
}

@compute @workgroup_size(64)
fn binBoundaryNeighbors(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!bn_ready()) { return; }
  if (i >= bp.control.x) { return; }
  if (i >= arrayLength(&positions)) { bn_fail(); return; }
  let p = positions[i];
  let classified = classifyCell(p);
  if (classified.x == BN_SENTINEL) { bn_fail(); return; }
  if (bn_reuse() && i >= bp.sort.z) {
    let base = bp.control.x + 1u + (i - bp.sort.z) * 4u;
    let saved = vec4u(cachedOffsets[base], cachedOffsets[base + 1u],
      cachedOffsets[base + 2u], cachedOffsets[base + 3u]);
    if (any(bitcast<vec4u>(p) != saved)) { bn_fail(); return; }
  }
  if (bn_indexed()) {
    let item = bn_cachedRaw(i);
    if (item.w < 0 || u32(item.w) >= bp.control.x) { bn_fail(); return; }
    if (i > 0u && !rawLess(bn_cachedRaw(i - 1u), item)) { bn_fail(); return; }
    let id = u32(item.w);
    if (id >= bp.sort.z) {
      let cell = classifyCell(positions[id]);
      if (cell.x == BN_SENTINEL || any(cell.xyz != item.xyz)) { bn_fail(); return; }
      atomicAdd(&counts[id], 1u);
    }
  }
  if (!bn_reuse() || (bn_indexed() && i < bp.sort.z)) {
    if (i >= arrayLength(&raw)) { bn_fail(); return; }
    raw[i] = vec4i(classified.xyz, i32(i));
  }
  atomicAdd(&status[1], 1u);
}

@compute @workgroup_size(64)
fn sortBoundaryNeighbors(@builtin(global_invocation_id) gid: vec3u) {
  if (!bn_ready()) { return; }
  if (bn_reuse() && !bn_indexed()) { return; }
  let k = bp.sort.x;
  let j = bp.sort.y;
  let cap = select(bp.control.y, bp.cache.z, bn_indexed());
  if (k < 2u || k > cap || !bn_power2(k)) { bn_fail(); return; }
  if (j < 1u || j >= k || !bn_power2(j)) { bn_fail(); return; }
  let i = gid.x;
  if (i >= cap) { return; }
  let partner = i ^ j;
  if (partner >= cap || partner >= arrayLength(&raw) || i >= arrayLength(&raw)) { bn_fail(); return; }
  if (i >= partner) { return; }
  let a = raw[i];
  let b = raw[partner];
  let ascending = (i & k) == 0u;
  if ((ascending && rawLess(b, a)) || (!ascending && rawLess(a, b))) {
    raw[i] = b;
    raw[partner] = a;
  }
}

@compute @workgroup_size(64)
fn countBoundaryNeighbors(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!bn_ready()) { return; }
  if (atomicLoad(&status[1]) != bp.control.x) { bn_fail(); return; }
  if (i >= bp.control.x) { return; }
  if (i >= arrayLength(&positions) || i >= arrayLength(&counts)) { bn_fail(); return; }
  if (bn_indexed()) {
    if (i >= bp.sort.z && atomicLoad(&counts[i]) != 1u) { bn_fail(); return; }
    _ = bn_spatialReuseRow(i, false); return;
  }
  if (bn_reuse()) { _ = bn_countReuseRow(i); return; }
  let p = positions[i];
  let classified = classifyCell(p);
  if (classified.x == BN_SENTINEL) { bn_fail(); return; }
  let n = bp.control.x;
  if (n > arrayLength(&raw)) { bn_fail(); return; }
  let center = classified.xyz;
  var visits = 0u;
  var accepted = 0u;
  var sawSelf = false;
  for (var s = 0u; s < 27u; s++) {
    let range = cellRange(stencilCell(center, s), n);
    if (range.x > range.y || range.y > n) { bn_fail(); return; }
    var idx = range.x;
    loop {
      if (idx >= range.y) { break; }
      if (visits >= bp.control.w) { bn_fail(); return; }
      visits += 1u;
      if (idx >= arrayLength(&raw)) { bn_fail(); return; }
      let item = raw[idx];
      if (item.w < 0 || u32(item.w) >= n) { bn_fail(); return; }
      let j = u32(item.w);
      if (j >= arrayLength(&positions)) { bn_fail(); return; }
      let q = positions[j];
      if (!bn_finite4(q)) { bn_fail(); return; }
      if (withinPaddedRadius(p.xyz, q.xyz)) { accepted += 1u; sawSelf = sawSelf || j == i; }
      idx += 1u;
    }
  }
  if (!sawSelf) { bn_fail(); return; }
  atomicStore(&counts[i], accepted);
  atomicAdd(&status[2], 1u);
}

var<workgroup> bn_prefix: array<u32, 64>;
fn bn_scanLayoutOk() -> bool {
  let n = bp.control.x;
  let cap = bp.control.y;
  return n <= BN_MAX_COUNT && n <= cap && bn_power2(cap) && cap <= BN_MAX_COUNT &&
    arrayLength(&counts) >= n && arrayLength(&offsets) >= n + 1u &&
    arrayLength(&raw) >= cap + (cap + 63u) / 64u && arrayLength(&status) >= 4u;
}
@compute @workgroup_size(64)
fn scanBoundaryNeighborBlocks(@builtin(global_invocation_id) gid: vec3u,
    @builtin(local_invocation_id) local: vec3u, @builtin(workgroup_id) group: vec3u) {
  // Metadata is uniform. Never branch on a concurrently changing failure flag
  // before workgroup barriers; rejected work still reaches every barrier.
  if (!bn_scanLayoutOk()) { if (local.x == 0u) { bn_fail(); } return; }
  var value = 0u;
  if (gid.x < bp.control.x) {
    value = atomicLoad(&counts[gid.x]);
    if (value > bp.control.x) { bn_fail(); value = 0u; }
  }
  bn_prefix[local.x] = value;
  workgroupBarrier();
  for (var stride = 1u; stride < 64u; stride *= 2u) {
    var previous = 0u;
    if (local.x >= stride) { previous = bn_prefix[local.x - stride]; }
    workgroupBarrier();
    bn_prefix[local.x] += previous;
    workgroupBarrier();
  }
  if (gid.x < bp.control.x) { offsets[gid.x] = bn_prefix[local.x] - value; }
  if (local.x == 63u) { raw[bp.control.y + group.x] = vec4i(i32(bn_prefix[63]), 0, 0, 0); }
}
@compute @workgroup_size(64)
fn scanBoundaryNeighborBlockOffsets(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (!bn_ready() || atomicLoad(&status[1]) != bp.control.x || atomicLoad(&status[2]) != bp.control.x) { bn_fail(); return; }
  let blocks = max(1u, (bp.control.x + 63u) / 64u);
  var total = 0u;
  for (var block = 0u; block < blocks; block++) {
    let sum = raw[bp.control.y + block].x;
    if (sum < 0 || u32(sum) > bp.control.z || total > bp.control.z - u32(sum)) { bn_fail(); return; }
    raw[bp.control.y + block].y = i32(total);
    total += u32(sum);
  }
}
@compute @workgroup_size(64)
fn scanBoundaryNeighbors(@builtin(global_invocation_id) gid: vec3u) {
  if (!bn_ready()) { return; }
  let i = gid.x;
  if (i < bp.control.x) {
    let base = raw[bp.control.y + i / 64u].y;
    if (base < 0 || u32(base) > bp.control.z || offsets[i] > bp.control.z - u32(base)) { bn_fail(); return; }
    offsets[i] += u32(base);
  }
  if (i == 0u) {
    let last = max(1u, (bp.control.x + 63u) / 64u) - 1u;
    let block = raw[bp.control.y + last];
    if (block.x < 0 || block.y < 0 || u32(block.x) > bp.control.z ||
        u32(block.y) > bp.control.z - u32(block.x)) { bn_fail(); return; }
    offsets[bp.control.x] = u32(block.x) + u32(block.y);
  }
}

@compute @workgroup_size(64)
fn fillBoundaryNeighbors(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!bn_ready()) { return; }
  let count = bp.control.x;
  if (atomicLoad(&status[1]) != count || atomicLoad(&status[2]) != count) { bn_fail(); return; }
  if (i >= count) { return; }
  if (i + 1u >= arrayLength(&offsets) || i >= arrayLength(&counts) || i >= arrayLength(&positions)) {
    bn_fail(); return;
  }
  if (bn_indexed()) { _ = bn_spatialReuseRow(i, true); return; }
  if (bn_reuse()) { _ = bn_fillReuseRow(i); return; }
  let rowStart = offsets[i];
  let rowEnd = offsets[i + 1u];
  let expected = atomicLoad(&counts[i]);
  if (rowEnd < rowStart || (rowEnd - rowStart) != expected) { bn_fail(); return; }
  if (rowEnd > bp.control.z || rowEnd > arrayLength(&neighbors)) { bn_fail(); return; }
  let p = positions[i];
  let classified = classifyCell(p);
  if (classified.x == BN_SENTINEL) { bn_fail(); return; }
  if (count > arrayLength(&raw)) { bn_fail(); return; }
  var hi: array<u32, 27>;
  var cursor: array<u32, 27>;
  // Cache one head per cell: each merge step touches only a logarithmic heap path.
  var heap: array<vec2u, 27>;
  var heapSize = 0u;
  for (var s = 0u; s < 27u; s++) {
    let range = cellRange(stencilCell(classified.xyz, s), count);
    if (range.x > range.y || range.y > count) { bn_fail(); return; }
    hi[s] = range.y;
    cursor[s] = range.x;
    if (range.x < range.y) {
      let id = raw[range.x].w;
      if (id < 0 || u32(id) >= count) { bn_fail(); return; }
      let head = vec2u(u32(id), s);
      var slot = heapSize;
      heapSize += 1u;
      loop {
        if (slot == 0u) { break; }
        let parent = (slot - 1u) / 2u;
        if (heap[parent].x <= head.x) { break; }
        heap[slot] = heap[parent];
        slot = parent;
      }
      heap[slot] = head;
    }
  }
  var visits = 0u;
  var emitted = 0u;
  var previous = BN_FAIL_OFFSET;
  var sawSelf = false;
  loop {
    if (heapSize == 0u) { break; }
    let best = heap[0].x;
    let bestLane = heap[0].y;
    if (previous != BN_FAIL_OFFSET && best <= previous) { bn_fail(); return; }
    previous = best;
    if (visits >= bp.control.w) { bn_fail(); return; }
    visits += 1u;
    cursor[bestLane] += 1u;
    var replacement: vec2u;
    if (cursor[bestLane] < hi[bestLane]) {
      let id = raw[cursor[bestLane]].w;
      if (id < 0 || u32(id) >= count) { bn_fail(); return; }
      replacement = vec2u(u32(id), bestLane);
    } else {
      heapSize -= 1u;
      replacement = heap[heapSize];
    }
    if (heapSize > 0u) {
      var slot = 0u;
      loop {
        let left = slot * 2u + 1u;
        if (left >= heapSize) { break; }
        var child = left;
        let right = left + 1u;
        if (right < heapSize && heap[right].x < heap[left].x) { child = right; }
        if (replacement.x <= heap[child].x) { break; }
        heap[slot] = heap[child];
        slot = child;
      }
      heap[slot] = replacement;
    }
    if (best >= arrayLength(&positions)) { bn_fail(); return; }
    let q = positions[best];
    if (!bn_finite4(q)) { bn_fail(); return; }
    if (withinPaddedRadius(p.xyz, q.xyz)) {
      if (emitted >= expected) { bn_fail(); return; }
      let outIndex = rowStart + emitted;
      if (outIndex >= rowEnd || outIndex >= arrayLength(&neighbors)) { bn_fail(); return; }
      neighbors[outIndex] = best;
      emitted += 1u;
      sawSelf = sawSelf || best == i;
    }
  }
  if (emitted != expected || !sawSelf) { bn_fail(); return; }
  atomicAdd(&status[3], 1u);
}

@compute @workgroup_size(64)
fn finalizeBoundaryNeighbors(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (arrayLength(&status) < 4u) {
    if (arrayLength(&offsets) > 0u) { offsets[0] = BN_FAIL_OFFSET; }
    return;
  }
  let count = bp.control.x;
  if (count > BN_MAX_COUNT || arrayLength(&offsets) < count + 1u) {
    bn_fail();
    if (arrayLength(&offsets) > 0u) { offsets[0] = BN_FAIL_OFFSET; }
    return;
  }
  let complete = bn_paramsOk()
    && atomicLoad(&status[0]) == 0u
    && atomicLoad(&status[1]) == count
    && atomicLoad(&status[2]) == count
    && atomicLoad(&status[3]) == count;
  if (!complete) {
    bn_fail();
    offsets[0] = BN_FAIL_OFFSET;
    return;
  }
  offsets[0] = 0u;
}
