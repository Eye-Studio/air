(function () {
  // Sparse v3 packed-u32-in-vec4f reader only. Callers declare liquidField and
  // concatenate createRayLiquidWGSL() first for LiquidFieldHit / cubic helpers.
  // publicationGuard:true requires caller WGSL sparsePublicationAdmitted()->bool
  // before published samples/traces; default still fully validates the directory.
  function createRayLiquidSparseWGSL(options = {}) {
    const publicationGuard = options?.publicationGuard === true;
    const rangePruning = publicationGuard && options?.rangePruning !== false;
    const guardInvalid = publicationGuard
      ? '  if (!sparsePublicationAdmitted()) { return liquidInvalidHit(); }\n'
      : '';
    const guardSample = publicationGuard
      ? '  if (!sparsePublicationAdmitted()) { return vec2f(0.0, 0.0); }\n'
      : '';
    const guardSide = publicationGuard
      ? '  if (!sparsePublicationAdmitted()) { return -1; }\n'
      : `  let admission = sparseReadHeader();
  if (admission.ok == 0u) { return -1; }
  for (var tileIndex = 0u; tileIndex < admission.tileCount; tileIndex++) {
    if (!sparseValidateTile(admission, tileIndex)) { return -1; }
  }
`;
    const sampleDirectory = publicationGuard
      ? '  // Guarded immutable publication skips full-directory revalidation.\n'
      : `  // Standalone witness has no external admission certificate. Production must
  // amortize directory validation once per immutable publication, not per tap.
  for (var tileIndex = 0u; tileIndex < hdr.tileCount; tileIndex++) {
    if (!sparseValidateTile(hdr, tileIndex)) { return vec2f(0.0, 0.0); }
  }
`;
    const findValidateMid = publicationGuard
      ? ''
      : '    if (!sparseValidateTile(hdr, u32(mid))) { return -2; }\n';
    const findValidateLo = publicationGuard
      ? ''
      : '    if (!sparseValidateTile(hdr, u32(lo))) { return -2; }\n';
    const tileValidate = publicationGuard
      ? ''
      : '    if (!sparseValidateTile(hdr, tileIndex)) { return liquidInvalidHit(); }\n';
    const tileRange = rangePruning
      ? 'sparseRayTileRange(hdr, ro, rd, tMin, tMax)'
      : 'vec2u(0u, hdr.tileCount)';
    return `
const SPARSE_HDR_VEC4: u32 = 8u;
const SPARSE_MAX_TILES: u32 = 2048u;
const SPARSE_MAX_NODES: u32 = 1048576u;
const SPARSE_MAX_PARTICLES: u32 = 8192u;
const SPARSE_MAX_REFS: u32 = 32768u;
const SPARSE_MAX_VISITS: u32 = 1000000000u;
const SPARSE_MAX_WORK: u32 = 65536u;
const SPARSE_MAX_TILE_INDEX: i32 = 4194304;
const SPARSE_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const SPARSE_CLOCK_FLOOR: f32 = 1.0e-30;
const SPARSE_QUAT_TOL: f32 = 2.0e-5;

struct SparseLiquidHeader {
  ok: u32,
  tileCount: u32,
  nodeCount: u32,
  tileCells: i32,
  tileCapacity: u32,
  nodeCapacity: u32,
  nodesPerTile: u32,
  nodeBase: u32,
  pitch: f32,
  support: f32,
  iso: f32,
  tol: f32,
}

struct SparseBounds {
  lo: vec3f,
  hi: vec3f,
}

// Remaining gates: grazing/tangency still share dense liquidSolveCubicSegment
// residual and critical-point limits. Exact dyadic CPU point-contact proof is
// not implemented; collapsed cell time and shared-face cubics can stay
// unresolved rather than a certified hit or miss. Not GPU/visual acceptance.

fn sparseU32Lane(v: vec4f, lane: u32) -> u32 {
  let bits = bitcast<vec4u>(v);
  if (lane == 0u) { return bits.x; }
  if (lane == 1u) { return bits.y; }
  if (lane == 2u) { return bits.z; }
  return bits.w;
}

fn sparseI32Lane(v: vec4f, lane: u32) -> i32 {
  let bits = bitcast<vec4i>(v);
  if (lane == 0u) { return bits.x; }
  if (lane == 1u) { return bits.y; }
  if (lane == 2u) { return bits.z; }
  return bits.w;
}

fn sparsePowerOfTwo(value: u32) -> bool {
  return value >= 1u && (value & (value - 1u)) == 0u;
}

fn sparseLatticeCoord(pitch: f32, tile: i32, tileCells: i32, local: i32) -> f32 {
  // Exact global f32 integer lattice: pitch * f32(tile * cells + local).
  return pitch * f32(tile * tileCells + local);
}

fn sparseFloorDiv(value: i32, divisor: i32) -> i32 {
  let q = value / divisor;
  let r = value % divisor;
  if (r != 0 && value < 0) { return q - 1; }
  return q;
}

fn sparseTileLess(a: vec3i, b: vec3i) -> bool {
  if (a.z != b.z) { return a.z < b.z; }
  if (a.y != b.y) { return a.y < b.y; }
  return a.x < b.x;
}

fn sparseReadHeader() -> SparseLiquidHeader {
  var out: SparseLiquidHeader;
  out.ok = 0u;
  out.tileCount = 0u;
  out.nodeCount = 0u;
  out.tileCells = 0;
  out.tileCapacity = 0u;
  out.nodeCapacity = 0u;
  out.nodesPerTile = 0u;
  out.nodeBase = 0u;
  out.pitch = 0.0;
  out.support = 0.0;
  out.iso = 0.0;
  out.tol = 0.0;
  let len = arrayLength(&liquidField);
  if (len < SPARSE_HDR_VEC4) { return out; }
  let h0 = liquidField[0];
  let h1 = liquidField[1];
  let h2 = liquidField[2];
  let h3 = liquidField[3];
  let h4 = liquidField[4];
  let h5 = liquidField[5];
  let h6 = liquidField[6];
  let h7 = liquidField[7];
  if (sparseU32Lane(h0, 0u) != 3u) { return out; }
  let tileCount = sparseU32Lane(h0, 1u);
  let nodeCount = sparseU32Lane(h0, 2u);
  let particleCount = sparseU32Lane(h0, 3u);
  let pitch = h1.x;
  let support = h1.y;
  let tileCellsU = sparseU32Lane(h1, 2u);
  let nodeCapacity = sparseU32Lane(h1, 3u);
  let radius = h2.x;
  let isoBits = sparseU32Lane(h2, 1u);
  let tileCapacity = sparseU32Lane(h2, 2u);
  let referenceCapacity = sparseU32Lane(h2, 3u);
  let expectedVisited = sparseU32Lane(h3, 0u);
  if (tileCount > SPARSE_MAX_TILES || nodeCount > SPARSE_MAX_NODES || particleCount > SPARSE_MAX_PARTICLES) {
    return out;
  }
  if (!liquidFinite(pitch) || !(pitch >= SPARSE_MIN_NORMAL)) { return out; }
  if (!liquidFinite(support) || !(support >= SPARSE_MIN_NORMAL && support <= 1.0)) { return out; }
  if (tileCellsU < 2u || tileCellsU > 16u) { return out; }
  if (nodeCapacity < 1u || nodeCapacity > SPARSE_MAX_NODES) { return out; }
  if (!liquidFinite(radius) || !(radius >= SPARSE_MIN_NORMAL && radius < support)) { return out; }
  if (isoBits != 0u || h2.y != 0.0) { return out; }
  if (tileCapacity < 1u || tileCapacity > SPARSE_MAX_TILES) { return out; }
  if (!sparsePowerOfTwo(referenceCapacity) || referenceCapacity > SPARSE_MAX_REFS) { return out; }
  if (expectedVisited > SPARSE_MAX_VISITS) { return out; }
  if (sparseU32Lane(h3, 1u) != 0u || sparseU32Lane(h3, 2u) != 0u || sparseU32Lane(h3, 3u) != 0u) { return out; }
  if (any(bitcast<vec4u>(h7) != vec4u(0u))) { return out; }
  if (tileCount > tileCapacity || nodeCount > nodeCapacity) { return out; }
  let edge = tileCellsU + 1u;
  let nodesPerTile = edge * edge * edge;
  if (nodeCount != tileCount * nodesPerTile) { return out; }
  if (nodesPerTile == 0u || expectedVisited % nodesPerTile != 0u) { return out; }
  let references = expectedVisited / nodesPerTile;
  if (references > referenceCapacity || references < tileCount) { return out; }
  if (tileCount == 0u && (expectedVisited != 0u || particleCount != 0u)) { return out; }
  if (tileCount > 0u && particleCount == 0u) { return out; }
  let nodeBase = SPARSE_HDR_VEC4 + tileCapacity;
  if (len != nodeBase + nodeCapacity) { return out; }
  let pos = h4.xyz;
  if (!liquidFinite3(pos) || any(abs(pos) > vec3f(LIQUID_MAX_LOCAL)) || h4.w != 0.0) { return out; }
  if (!liquidFinite(h5.x) || !liquidFinite(h5.y) || !liquidFinite(h5.z) || !liquidFinite(h5.w)) { return out; }
  let quatNorm2 = dot(h5, h5);
  if (!liquidFinite(quatNorm2) || abs(quatNorm2 - 1.0) > SPARSE_QUAT_TOL) { return out; }
  let clockHi = h6.x;
  let clockLo = h6.y;
  if (!liquidFinite(clockHi) || !liquidFinite(clockLo) || clockHi < 0.0) { return out; }
  let clockBound = max(SPARSE_CLOCK_FLOOR, clockHi * 1.1920928955078125e-7);
  if (abs(clockLo) > clockBound || clockHi + clockLo < 0.0 || !liquidFinite(clockHi + clockLo)) { return out; }
  if (sparseU32Lane(h6, 2u) != 0u || sparseU32Lane(h6, 3u) != 0u) { return out; }
  out.ok = 1u;
  out.tileCount = tileCount;
  out.nodeCount = nodeCount;
  out.tileCells = i32(tileCellsU);
  out.tileCapacity = tileCapacity;
  out.nodeCapacity = nodeCapacity;
  out.nodesPerTile = nodesPerTile;
  out.nodeBase = nodeBase;
  out.pitch = pitch;
  out.support = support;
  out.iso = 0.0;
  out.tol = max(SPARSE_MIN_NORMAL, 1.0e-5 * max(abs(out.iso), support));
  return out;
}

fn sparseTileVec(tileIndex: u32) -> vec4f {
  return liquidField[SPARSE_HDR_VEC4 + tileIndex];
}

fn sparseTileXyz(tileIndex: u32) -> vec3i {
  let raw = sparseTileVec(tileIndex);
  return vec3i(sparseI32Lane(raw, 0u), sparseI32Lane(raw, 1u), sparseI32Lane(raw, 2u));
}

fn sparseTileNodeStart(tileIndex: u32) -> u32 {
  return sparseU32Lane(sparseTileVec(tileIndex), 3u);
}

${rangePruning ? `// A healthy immutable producer certifies z/y/x order. Standalone readers
// still inspect the entire directory and must never use this shortcut.
fn sparseNormalOrZero(value: f32) -> bool {
  let magnitude = bitcast<u32>(value) & 0x7fffffffu;
  return magnitude == 0u || (magnitude >= 0x00800000u && magnitude < 0x7f800000u);
}
fn sparseRayTileRange(hdr: SparseLiquidHeader, ro: vec3f, rd: vec3f, tMin: f32, tMax: f32) -> vec2u {
  let full = vec2u(0u, hdr.tileCount);
  // Restrict the fast path BEFORE arithmetic: WGSL may flush subnormal inputs
  // or produce indeterminate overflow results. The full scan keeps its existing
  // uncertainty contract for extreme slab divisions on any axis.
  if (!sparseNormalOrZero(tMin) || !sparseNormalOrZero(tMax)
    || tMax > 1.0e6 || tMin > 1.0e6) { return full; }
  for (var axis = 0u; axis < 3u; axis++) {
    if (!sparseNormalOrZero(ro[axis]) || !sparseNormalOrZero(rd[axis])
      || abs(ro[axis]) > 1.0e6 || abs(rd[axis]) > 1.0e6
      || (rd[axis] != 0.0 && abs(rd[axis]) < 1.0e-20)) { return full; }
  }
  let z0 = ro.z + rd.z * tMin;
  let z1 = ro.z + rd.z * tMax;
  // Enclose endpoint multiply/add rounding, including cancellation. Nonfinite
  // or subnormal envelopes fall back to the full scan, never a guessed miss.
  let scale = abs(ro.z) + abs(rd.z) * max(abs(tMin), abs(tMax));
  let padding = scale * 1.0e-6;
  if (!liquidFinite(z0) || !liquidFinite(z1) || !liquidFinite(scale)
    || !liquidFinite(padding) || padding < SPARSE_MIN_NORMAL) { return full; }
  let rayLo = min(z0, z1) - padding;
  let rayHi = max(z0, z1) + padding;
  if (!liquidFinite(rayLo) || !liquidFinite(rayHi)) { return full; }
  var low = 0u;
  var high = hdr.tileCount;
  loop {
    if (low >= high) { break; }
    let mid = low + (high - low) / 2u;
    let bounds = sparseTileBounds(hdr, sparseTileXyz(mid));
    if (bounds.hi.z < rayLo) { low = mid + 1u; } else { high = mid; }
  }
  let first = low;
  high = hdr.tileCount;
  loop {
    if (low >= high) { break; }
    let mid = low + (high - low) / 2u;
    let bounds = sparseTileBounds(hdr, sparseTileXyz(mid));
    if (bounds.lo.z <= rayHi) { low = mid + 1u; } else { high = mid; }
  }
  return vec2u(first, low);
}
` : ''}

fn sparseValidateTile(hdr: SparseLiquidHeader, tileIndex: u32) -> bool {
  if (tileIndex >= hdr.tileCount) { return false; }
  let xyz = sparseTileXyz(tileIndex);
  if (any(xyz < vec3i(-SPARSE_MAX_TILE_INDEX)) || any(xyz > vec3i(SPARSE_MAX_TILE_INDEX))) {
    return false;
  }
  if (sparseTileNodeStart(tileIndex) != tileIndex * hdr.nodesPerTile) { return false; }
  if (tileIndex > 0u && !sparseTileLess(sparseTileXyz(tileIndex - 1u), xyz)) { return false; }
  for (var axis = 0u; axis < 3u; axis++) {
    let tile = select(select(xyz.x, xyz.y, axis == 1u), xyz.z, axis == 2u);
    var previous = sparseLatticeCoord(hdr.pitch, tile, hdr.tileCells, 0);
    if (!liquidFinite(previous) || abs(previous) > LIQUID_MAX_LOCAL) { return false; }
    for (var local = 1; local <= hdr.tileCells; local++) {
      let coordinate = sparseLatticeCoord(hdr.pitch, tile, hdr.tileCells, local);
      if (!liquidFinite(coordinate) || abs(coordinate) > LIQUID_MAX_LOCAL || !(coordinate > previous)) {
        return false;
      }
      previous = coordinate;
    }
  }
  return true;
}

fn sparseNodePhi(hdr: SparseLiquidHeader, tileIndex: u32, lx: u32, ly: u32, lz: u32) -> vec2f {
  let n = u32(hdr.tileCells) + 1u;
  if (lx >= n || ly >= n || lz >= n) { return vec2f(0.0, 0.0); }
  let nodeIndex = hdr.nodeBase + tileIndex * hdr.nodesPerTile + (lz * n + ly) * n + lx;
  if (nodeIndex >= hdr.nodeBase + hdr.nodeCapacity) { return vec2f(0.0, 0.0); }
  let node = liquidField[nodeIndex];
  if (!liquidFinite(node.x) || node.y != 0.0 || node.z != 0.0 || node.w != 0.0) {
    return vec2f(0.0, 0.0);
  }
  return vec2f(node.x, 1.0);
}

fn sparseCellCorners(
  hdr: SparseLiquidHeader,
  tileIndex: u32,
  ix: i32, iy: i32, iz: i32,
  outVals: ptr<function, array<f32, 8>>
) -> bool {
  if (ix < 0 || iy < 0 || iz < 0 || ix >= hdr.tileCells || iy >= hdr.tileCells || iz >= hdr.tileCells) {
    return false;
  }
  for (var z = 0u; z < 2u; z++) {
    for (var y = 0u; y < 2u; y++) {
      for (var x = 0u; x < 2u; x++) {
        let phiNode = sparseNodePhi(hdr, tileIndex, u32(ix) + x, u32(iy) + y, u32(iz) + z);
        if (phiNode.y != 1.0) { return false; }
        (*outVals)[z * 4u + y * 2u + x] = phiNode.x;
      }
    }
  }
  return true;
}

fn sparseSameSignSkip(dens: array<f32, 8>, iso: f32) -> bool {
  var above = 0u;
  var below = 0u;
  for (var i = 0u; i < 8u; i++) {
    let residual = dens[i] - iso;
    if (residual > 0.0) { above = above + 1u; }
    else if (residual < 0.0) { below = below + 1u; }
  }
  return above == 8u || below == 8u;
}

fn sparseTileBounds(hdr: SparseLiquidHeader, xyz: vec3i) -> SparseBounds {
  return SparseBounds(
    vec3f(
      sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, 0),
      sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, 0),
      sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, 0)
    ),
    vec3f(
      sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, hdr.tileCells),
      sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, hdr.tileCells),
      sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, hdr.tileCells)
    )
  );
}

fn sparseRayAabb(ro: vec3f, rd: vec3f, bmin: vec3f, bmax: vec3f, tMin: f32, tMax: f32) -> vec3f {
  // z: 0 miss, 1 overlap, 2 invalid. Exact-zero axes only are parallel.
  if (!liquidFinite3(bmin) || !liquidFinite3(bmax) || any(bmax <= bmin)) {
    return vec3f(1.0, -1.0, 2.0);
  }
  var t0 = tMin;
  var t1 = tMax;
  if (!liquidFinite(t0) || !liquidFinite(t1) || !(t1 >= t0)) {
    return vec3f(1.0, -1.0, 2.0);
  }
  for (var axis = 0; axis < 3; axis++) {
    let o = select(select(ro.x, ro.y, axis == 1), ro.z, axis == 2);
    let d = select(select(rd.x, rd.y, axis == 1), rd.z, axis == 2);
    let lo = select(select(bmin.x, bmin.y, axis == 1), bmin.z, axis == 2);
    let hi = select(select(bmax.x, bmax.y, axis == 1), bmax.z, axis == 2);
    if (d == 0.0) {
      if (o < lo || o > hi) { return vec3f(1.0, -1.0, 0.0); }
    } else {
      let ta = (lo - o) / d;
      let tb = (hi - o) / d;
      if (!liquidFinite(ta) || !liquidFinite(tb)) { return vec3f(1.0, -1.0, 2.0); }
      t0 = max(t0, min(ta, tb));
      t1 = min(t1, max(ta, tb));
      if (t0 > t1) { return vec3f(1.0, -1.0, 0.0); }
    }
  }
  if (!liquidFinite(t0) || !liquidFinite(t1)) { return vec3f(1.0, -1.0, 2.0); }
  return vec3f(t0, t1, 1.0);
}

fn sparseCellIndexAt(p: f32, pitch: f32, tile: i32, tileCells: i32) -> i32 {
  var index = 0;
  loop {
    if (index >= tileCells - 1) { break; }
    let next = sparseLatticeCoord(pitch, tile, tileCells, index + 1);
    if (p <= next) { break; }
    index = index + 1;
  }
  return clamp(index, 0, tileCells - 1);
}

fn sparseRayCellIndexAt(p: f32, direction: f32, pitch: f32, tile: i32, tileCells: i32) -> i32 {
  let index = sparseCellIndexAt(p, pitch, tile, tileCells);
  if (direction > 0.0 && index < tileCells - 1 &&
      p == sparseLatticeCoord(pitch, tile, tileCells, index + 1)) {
    return index + 1;
  }
  return index;
}

fn sparseAdvanceAxisT(ro: f32, rd: f32, plane: f32) -> vec2f {
  if (rd == 0.0) { return vec2f(LIQUID_SENTINEL_T, 1.0); }
  let t = (plane - ro) / rd;
  if (!liquidFinite(t)) { return vec2f(LIQUID_SENTINEL_T, 0.0); }
  return vec2f(t, 1.0);
}

fn sparseCellCubic(
  ro: vec3f, rd: vec3f,
  lo: vec3f, hi: vec3f,
  iso: f32,
  dens: array<f32, 8>
) -> vec4f {
  let width = hi - lo;
  if (!(all(width > vec3f(0.0)))) { return vec4f(0.0); }
  let au = (ro.x - lo.x) / width.x;
  let bu = rd.x / width.x;
  let av = (ro.y - lo.y) / width.y;
  let bv = rd.y / width.y;
  let aw = (ro.z - lo.z) / width.z;
  let bw = rd.z / width.z;
  var c = vec4f(0.0);
  for (var z = 0u; z < 2u; z++) {
    for (var y = 0u; y < 2u; y++) {
      for (var x = 0u; x < 2u; x++) {
        let p0 = select(1.0 - au, au, x == 1u);
        let p1 = select(-bu, bu, x == 1u);
        let q0 = select(1.0 - av, av, y == 1u);
        let q1 = select(-bv, bv, y == 1u);
        let r0 = select(1.0 - aw, aw, z == 1u);
        let r1 = select(-bw, bw, z == 1u);
        c = c + (dens[z * 4u + y * 2u + x] - iso) * liquidThreeLinear(p0, p1, q0, q1, r0, r1);
      }
    }
  }
  return c;
}

fn sparseGeometricGradient(p: vec3f, lo: vec3f, hi: vec3f, dens: array<f32, 8>) -> vec3f {
  let width = hi - lo;
  if (!(all(width > vec3f(0.0)))) { return vec3f(0.0); }
  let u = clamp((p.x - lo.x) / width.x, 0.0, 1.0);
  let v = clamp((p.y - lo.y) / width.y, 0.0, 1.0);
  let w = clamp((p.z - lo.z) / width.z, 0.0, 1.0);
  var g = vec3f(0.0);
  for (var z = 0u; z < 2u; z++) {
    for (var y = 0u; y < 2u; y++) {
      for (var x = 0u; x < 2u; x++) {
        let density = dens[z * 4u + y * 2u + x];
        let wxu = select(1.0 - u, u, x == 1u);
        let wyv = select(1.0 - v, v, y == 1u);
        let wzw = select(1.0 - w, w, z == 1u);
        let sx = select(-1.0, 1.0, x == 1u);
        let sy = select(-1.0, 1.0, y == 1u);
        let sz = select(-1.0, 1.0, z == 1u);
        g.x = g.x + density * (sx / width.x) * wyv * wzw;
        g.y = g.y + density * (sy / width.y) * wxu * wzw;
        g.z = g.z + density * (sz / width.z) * wxu * wyv;
      }
    }
  }
  return g;
}

fn sparseMakeHit(ro: vec3f, rd: vec3f, t: f32, lo: vec3f, hi: vec3f, dens: array<f32, 8>) -> LiquidFieldHit {
  let p = ro + rd * t;
  let outward = liquidOutwardNormal(sparseGeometricGradient(p, lo, hi, dens));
  if (!liquidFinite3(outward) || dot(outward, outward) < 0.5) { return liquidInvalidHit(); }
  let entering = select(0u, 1u, dot(rd, outward) < 0.0);
  return LiquidFieldHit(t, outward, 1u, 0u, entering);
}

fn sparseFindTile(hdr: SparseLiquidHeader, key: vec3i) -> i32 {
  var lo = 0;
  var hi = i32(hdr.tileCount);
  loop {
    if (lo >= hi) { break; }
    let mid = lo + (hi - lo) / 2;
${findValidateMid}    let xyz = sparseTileXyz(u32(mid));
    if (sparseTileLess(xyz, key)) { lo = mid + 1; }
    else { hi = mid; }
  }
  if (lo < i32(hdr.tileCount)) {
${findValidateLo}    if (all(sparseTileXyz(u32(lo)) == key)) { return lo; }
  }
  return -1;
}

fn sparseIndexFromCoord(pitch: f32, p: f32) -> vec2i {
  let scaled = p / pitch;
  if (!liquidFinite(scaled) || abs(scaled) > 1.0e9) { return vec2i(0, 0); }
  var k = i32(round(scaled));
  for (var n = 0u; n < 8u; n++) {
    let c0 = pitch * f32(k);
    let c1 = pitch * f32(k + 1);
    if (!liquidFinite(c0) || !liquidFinite(c1)) { return vec2i(0, 0); }
    if (p >= c0 && p < c1) { return vec2i(k, 1); }
    if (p == c1) { return vec2i(k + 1, 1); }
    if (p < c0) { k = k - 1; } else { k = k + 1; }
  }
  return vec2i(0, 0);
}

fn sparseLookupTile(hdr: SparseLiquidHeader, p: vec3f) -> i32 {
  let extent = hdr.pitch * f32((SPARSE_MAX_TILE_INDEX + 1) * hdr.tileCells);
  if (any(abs(p) > vec3f(extent))) { return -1; }
  let kx = sparseIndexFromCoord(hdr.pitch, p.x);
  let ky = sparseIndexFromCoord(hdr.pitch, p.y);
  let kz = sparseIndexFromCoord(hdr.pitch, p.z);
  if (kx.y == 0 || ky.y == 0 || kz.y == 0) { return -2; }
  let tx = sparseFloorDiv(kx.x, hdr.tileCells);
  let ty = sparseFloorDiv(ky.x, hdr.tileCells);
  let tz = sparseFloorDiv(kz.x, hdr.tileCells);
  let primary = sparseFindTile(hdr, vec3i(tx, ty, tz));
  if (primary >= 0) { return primary; }
  if (primary == -2) { return -2; }
  // Exact shared-face seams: neighboring directory keys, still O(log tiles).
  for (var dz = 0; dz >= -1; dz--) {
    for (var dy = 0; dy >= -1; dy--) {
      for (var dx = 0; dx >= -1; dx--) {
        if (dx == 0 && dy == 0 && dz == 0) { continue; }
        let onX = dx == 0 || (dx < 0 && p.x == sparseLatticeCoord(hdr.pitch, tx, hdr.tileCells, 0));
        let onY = dy == 0 || (dy < 0 && p.y == sparseLatticeCoord(hdr.pitch, ty, hdr.tileCells, 0));
        let onZ = dz == 0 || (dz < 0 && p.z == sparseLatticeCoord(hdr.pitch, tz, hdr.tileCells, 0));
        if (!(onX && onY && onZ)) { continue; }
        let found = sparseFindTile(hdr, vec3i(tx + dx, ty + dy, tz + dz));
        if (found >= 0) { return found; }
        if (found == -2) { return -2; }
      }
    }
  }
  return -1;
}

fn sparseTrilinear(p: vec3f, lo: vec3f, hi: vec3f, dens: array<f32, 8>) -> vec2f {
  let width = hi - lo;
  if (!(all(width > vec3f(0.0)))) { return vec2f(0.0, 0.0); }
  let u = clamp((p.x - lo.x) / width.x, 0.0, 1.0);
  let v = clamp((p.y - lo.y) / width.y, 0.0, 1.0);
  let w = clamp((p.z - lo.z) / width.z, 0.0, 1.0);
  var value = 0.0;
  for (var z = 0u; z < 2u; z++) {
    for (var y = 0u; y < 2u; y++) {
      for (var x = 0u; x < 2u; x++) {
        let wxu = select(1.0 - u, u, x == 1u);
        let wyv = select(1.0 - v, v, y == 1u);
        let wzw = select(1.0 - w, w, z == 1u);
        value = value + dens[z * 4u + y * 2u + x] * wxu * wyv * wzw;
      }
    }
  }
  if (!liquidFinite(value)) { return vec2f(0.0, 0.0); }
  return vec2f(value, 1.0);
}

fn sparseLiquidSample(p: vec3f) -> vec2f {
  if (!liquidFinite3(p) || any(abs(p) > vec3f(LIQUID_MAX_LOCAL))) { return vec2f(0.0, 0.0); }
${guardSample}  let hdr = sparseReadHeader();
  if (hdr.ok == 0u) { return vec2f(0.0, 0.0); }
  if (hdr.tileCount == 0u) { return vec2f(-hdr.support, 1.0); }
${sampleDirectory}  let tileIndex = sparseLookupTile(hdr, p);
  if (tileIndex == -2) { return vec2f(0.0, 0.0); }
  if (tileIndex < 0) { return vec2f(-hdr.support, 1.0); }
  let xyz = sparseTileXyz(u32(tileIndex));
  let bounds = sparseTileBounds(hdr, xyz);
  if (any(p < bounds.lo) || any(p > bounds.hi)) { return vec2f(0.0, 0.0); }
  let ix = sparseCellIndexAt(p.x, hdr.pitch, xyz.x, hdr.tileCells);
  let iy = sparseCellIndexAt(p.y, hdr.pitch, xyz.y, hdr.tileCells);
  let iz = sparseCellIndexAt(p.z, hdr.pitch, xyz.z, hdr.tileCells);
  var dens: array<f32, 8>;
  if (!sparseCellCorners(hdr, u32(tileIndex), ix, iy, iz, &dens)) { return vec2f(0.0, 0.0); }
  let lo = vec3f(
    sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix),
    sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy),
    sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz)
  );
  let hi = vec3f(
    sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix + 1),
    sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy + 1),
    sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz + 1)
  );
  return sparseTrilinear(p, lo, hi, dens);
}

fn sparseChargeWork(work: ptr<function, u32>, maxWork: u32) -> bool {
  (*work) = (*work) + 1u;
  return (*work) <= maxWork;
}

fn sparseZeroIntervalExcludesIso(ro:vec3f, rd:vec3f, t:f32, lo:vec3f, hi:vec3f, iso:f32, dens:array<f32,8>) -> bool {
  if(!liquidFinite3(ro)||!liquidFinite3(rd)||!liquidFinite(t)||!liquidFinite(iso)){return false;}
  let tBits=bitcast<u32>(t)&0x7fffffffu;
  if(tBits!=0u && tBits<0x00800000u){return false;}
  let directionBits=bitcast<vec3u>(rd)&vec3u(0x7fffffffu);
  if(any((directionBits!=vec3u(0u)) & (directionBits<vec3u(0x00800000u)))){return false;}
  let width=hi-lo;
  if(any(width<=vec3f(1.0e-20))||!liquidFinite3(width)){return false;}
  var magnitude=0.0;
  for(var i=0u;i<8u;i++){
    if(!liquidFinite(dens[i])){return false;}
    magnitude=max(magnitude,abs(dens[i]));
  }
  if(!(magnitude>1.0e-20)){return false;}
  let travel=rd*t;
  let point=ro+travel;
  let sampled=sparseTrilinear(point,lo,hi,dens);
  if(sampled.y!=1.0){return false;}
  // Clamping is nonexpansive; every normalized trilinear derivative is <=2D.
  // Include ray-point, cell-width and interpolation rounding, not just residual.
  let eps=1.1920929e-7;
  let qError=(8.0*eps*(abs(ro)+abs(travel)+abs(lo)+abs(hi))+vec3f(64.0*1.17549435e-38))/width;
  let bound=64.0*eps*magnitude + 2.0*magnitude*dot(qError,vec3f(1.0)) + 8.0*eps*abs(iso);
  return liquidFinite(bound)&&abs(sampled.x-iso)>bound;
}

fn sparseLiquidFieldIntersect(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32, maxWork: u32) -> LiquidFieldHit {
  return sparseLiquidFieldIntersectAfter(ro, rd, tMin, tMax, maxWork, false);
}

fn sparseLiquidFieldIntersectAfter(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32, maxWork: u32, knownOrigin: bool) -> LiquidFieldHit {
${guardInvalid}  if (!liquidFinite3(ro) || !liquidFinite3(rd) || !liquidFinite(tMin) || !liquidFinite(tMax)) {
    return liquidInvalidHit();
  }
  if (!(tMin >= 0.0) || !(tMax > tMin)) { return liquidInvalidHit(); }
  let rdLen2 = dot(rd, rd);
  if (!(rdLen2 > 0.0) || !liquidFinite(rdLen2)) { return liquidInvalidHit(); }
  if (maxWork < 1u || maxWork > SPARSE_MAX_WORK) { return liquidInvalidHit(); }
  let hdr = sparseReadHeader();
  if (hdr.ok == 0u) { return liquidInvalidHit(); }
  if (hdr.tileCount == 0u) { return liquidMissHit(); }

  var work = 0u;
  var bestT = LIQUID_SENTINEL_T;
  var bestHit = liquidMissHit();
  let stepX = select(select(-1, 1, rd.x > 0.0), 0, rd.x == 0.0);
  let stepY = select(select(-1, 1, rd.y > 0.0), 0, rd.y == 0.0);
  let stepZ = select(select(-1, 1, rd.z > 0.0), 0, rd.z == 0.0);

  // Scan tile AABBs then DDA overlapping cells; never visit every published cell.
  let tileRange = ${tileRange};
  for (var tileIndex = tileRange.x; tileIndex < tileRange.y; tileIndex++) {
    if (!sparseChargeWork(&work, maxWork)) { return liquidExhaustedHit(); }
${tileValidate}    let xyz = sparseTileXyz(tileIndex);
    let bounds = sparseTileBounds(hdr, xyz);
    let clip = sparseRayAabb(ro, rd, bounds.lo, bounds.hi, tMin, tMax);
    if (clip.z == 2.0) { return liquidInvalidHit(); }
    if (clip.z != 1.0) { continue; }
    if (clip.x >= bestT) { continue; }

    var tEnter = clip.x;
    let tExit = clip.y;
    var p = ro + rd * tEnter;
    p = clamp(p, bounds.lo, bounds.hi);
    var ix = sparseRayCellIndexAt(p.x, rd.x, hdr.pitch, xyz.x, hdr.tileCells);
    var iy = sparseRayCellIndexAt(p.y, rd.y, hdr.pitch, xyz.y, hdr.tileCells);
    var iz = sparseRayCellIndexAt(p.z, rd.z, hdr.pitch, xyz.z, hdr.tileCells);
    var tMaxX = LIQUID_SENTINEL_T;
    var tMaxY = LIQUID_SENTINEL_T;
    var tMaxZ = LIQUID_SENTINEL_T;
    if (stepX > 0) {
      let plane = sparseAdvanceAxisT(ro.x, rd.x, sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix + 1));
      if (plane.y != 1.0) { return liquidInvalidHit(); }
      tMaxX = plane.x;
    } else if (stepX < 0) {
      let plane = sparseAdvanceAxisT(ro.x, rd.x, sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix));
      if (plane.y != 1.0) { return liquidInvalidHit(); }
      tMaxX = plane.x;
    }
    if (stepY > 0) {
      let plane = sparseAdvanceAxisT(ro.y, rd.y, sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy + 1));
      if (plane.y != 1.0) { return liquidInvalidHit(); }
      tMaxY = plane.x;
    } else if (stepY < 0) {
      let plane = sparseAdvanceAxisT(ro.y, rd.y, sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy));
      if (plane.y != 1.0) { return liquidInvalidHit(); }
      tMaxY = plane.x;
    }
    if (stepZ > 0) {
      let plane = sparseAdvanceAxisT(ro.z, rd.z, sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz + 1));
      if (plane.y != 1.0) { return liquidInvalidHit(); }
      tMaxZ = plane.x;
    } else if (stepZ < 0) {
      let plane = sparseAdvanceAxisT(ro.z, rd.z, sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz));
      if (plane.y != 1.0) { return liquidInvalidHit(); }
      tMaxZ = plane.x;
    }

    var prevT = tEnter - 1.0;
    for (var guard = 0u; guard < 64u; guard++) {
      // DDA cells are ordered within this tile; later tiles are not ray ordered.
      if (tEnter >= bestT) { break; }
      if (ix < 0 || iy < 0 || iz < 0 || ix >= hdr.tileCells || iy >= hdr.tileCells || iz >= hdr.tileCells) {
        break;
      }
      if (!sparseChargeWork(&work, maxWork)) { return liquidExhaustedHit(); }
      var dens: array<f32, 8>;
      if (!sparseCellCorners(hdr, tileIndex, ix, iy, iz, &dens)) { return liquidInvalidHit(); }
      let tCellExit = min(tExit, min(tMaxX, min(tMaxY, tMaxZ)));
      let tLo = max(tEnter, tMin);
      let tHi = min(tCellExit, tMax);
      if (tHi >= tLo && !sparseSameSignSkip(dens, hdr.iso)) {
        let span = tHi - tLo;
        let lo = vec3f(
          sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix),
          sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy),
          sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz)
        );
        let hi = vec3f(
          sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix + 1),
          sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy + 1),
          sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz + 1)
        );
        if (any(hi <= lo) || !liquidFinite3(lo) || !liquidFinite3(hi)) { return liquidInvalidHit(); }
        // Only a certified nonzero value at a singleton interval may skip solving.
        let singletonExcluded=bitcast<u32>(tHi)==bitcast<u32>(tLo)
          && sparseZeroIntervalExcludesIso(ro,rd,tLo,lo,hi,hdr.iso,dens);
        if(!singletonExcluded){
          if (!(span > 0.0)) { return liquidInvalidHit(); }
          let poly = sparseCellCubic(ro + rd * tLo, rd * span, lo, hi, hdr.iso, dens);
          var root = LIQUID_SENTINEL_T;
          if (knownOrigin && tLo == 0.0 && span > 0.0) {
            root = liquidSolveAfterKnownOrigin(poly);
          } else {
            root = liquidSolveCubicSegment(poly, 0.0, 1.0, hdr.tol);
          }
          if (root < 0.0) { return liquidInvalidHit(); }
          if (root < LIQUID_SENTINEL_T * 0.5) {
            let tHit = tLo + root * span;
            if (liquidFinite(tHit) && tHit < bestT) {
              let hit = sparseMakeHit(ro, rd, tHit, lo, hi, dens);
              if (hit.valid == 0u) { return hit; }
              bestT = tHit;
              bestHit = hit;
            }
          }
        }
      }

      if (tCellExit >= tExit) { break; }
      let crossX = stepX != 0 && tMaxX <= tMaxY && tMaxX <= tMaxZ;
      let crossY = stepY != 0 && tMaxY <= tMaxX && tMaxY <= tMaxZ;
      let crossZ = stepZ != 0 && tMaxZ <= tMaxX && tMaxZ <= tMaxY;
      if (!crossX && !crossY && !crossZ) { return liquidInvalidHit(); }
      if (crossX) {
        ix = ix + stepX;
        if (stepX > 0) {
          let plane = sparseAdvanceAxisT(ro.x, rd.x, sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix + 1));
          if (plane.y != 1.0) { return liquidInvalidHit(); }
          tMaxX = plane.x;
        } else {
          let plane = sparseAdvanceAxisT(ro.x, rd.x, sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix));
          if (plane.y != 1.0) { return liquidInvalidHit(); }
          tMaxX = plane.x;
        }
      }
      if (crossY) {
        iy = iy + stepY;
        if (stepY > 0) {
          let plane = sparseAdvanceAxisT(ro.y, rd.y, sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy + 1));
          if (plane.y != 1.0) { return liquidInvalidHit(); }
          tMaxY = plane.x;
        } else {
          let plane = sparseAdvanceAxisT(ro.y, rd.y, sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy));
          if (plane.y != 1.0) { return liquidInvalidHit(); }
          tMaxY = plane.x;
        }
      }
      if (crossZ) {
        iz = iz + stepZ;
        if (stepZ > 0) {
          let plane = sparseAdvanceAxisT(ro.z, rd.z, sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz + 1));
          if (plane.y != 1.0) { return liquidInvalidHit(); }
          tMaxZ = plane.x;
        } else {
          let plane = sparseAdvanceAxisT(ro.z, rd.z, sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz));
          if (plane.y != 1.0) { return liquidInvalidHit(); }
          tMaxZ = plane.x;
        }
      }
      var nextT = tCellExit;
      if (!(nextT > prevT)) {
        if (nextT == prevT) { return liquidInvalidHit(); }
        nextT = prevT;
      }
      prevT = tEnter;
      tEnter = nextT;
    }
  }

  if (bestT < LIQUID_SENTINEL_T * 0.5) { return bestHit; }
  return liquidMissHit();
}

fn sparseLiquidSideOnIso(p: vec3f, direction: vec3f) -> i32 {
${guardSide}  if (!liquidFinite3(p) || !liquidFinite3(direction)) { return -1; }
  let hdr = sparseReadHeader();
  if (hdr.ok == 0u) { return -1; }
  if (hdr.tileCount == 0u) { return 0; }
  let found = sparseLookupTile(hdr, p);
  if (found == -2) { return -1; }
  if (found < 0) { return 0; }
  var xyz = sparseTileXyz(u32(found));
  var ix = sparseCellIndexAt(p.x, hdr.pitch, xyz.x, hdr.tileCells);
  var iy = sparseCellIndexAt(p.y, hdr.pitch, xyz.y, hdr.tileCells);
  var iz = sparseCellIndexAt(p.z, hdr.pitch, xyz.z, hdr.tileCells);
  let x0 = sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix);
  let x1 = sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix + 1);
  let y0 = sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy);
  let y1 = sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy + 1);
  let z0 = sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz);
  let z1 = sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz + 1);
  if (direction.x < 0.0 && p.x == x0) { ix = ix - 1; }
  if (direction.x > 0.0 && p.x == x1) { ix = ix + 1; }
  if (direction.y < 0.0 && p.y == y0) { iy = iy - 1; }
  if (direction.y > 0.0 && p.y == y1) { iy = iy + 1; }
  if (direction.z < 0.0 && p.z == z0) { iz = iz - 1; }
  if (direction.z > 0.0 && p.z == z1) { iz = iz + 1; }
  if (ix < 0) { xyz.x = xyz.x - 1; ix = hdr.tileCells - 1; }
  else if (ix >= hdr.tileCells) { xyz.x = xyz.x + 1; ix = 0; }
  if (iy < 0) { xyz.y = xyz.y - 1; iy = hdr.tileCells - 1; }
  else if (iy >= hdr.tileCells) { xyz.y = xyz.y + 1; iy = 0; }
  if (iz < 0) { xyz.z = xyz.z - 1; iz = hdr.tileCells - 1; }
  else if (iz >= hdr.tileCells) { xyz.z = xyz.z + 1; iz = 0; }
  if (ix < 0 || iy < 0 || iz < 0 || ix >= hdr.tileCells || iy >= hdr.tileCells || iz >= hdr.tileCells) {
    return 0;
  }
  let owned = sparseFindTile(hdr, xyz);
  if (owned == -2) { return -1; }
  if (owned < 0) { return 0; }
  var dens: array<f32, 8>;
  if (!sparseCellCorners(hdr, u32(owned), ix, iy, iz, &dens)) { return -1; }
  let lo = vec3f(
    sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix),
    sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy),
    sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz)
  );
  let hi = vec3f(
    sparseLatticeCoord(hdr.pitch, xyz.x, hdr.tileCells, ix + 1),
    sparseLatticeCoord(hdr.pitch, xyz.y, hdr.tileCells, iy + 1),
    sparseLatticeCoord(hdr.pitch, xyz.z, hdr.tileCells, iz + 1)
  );
  let poly = sparseCellCubic(p, direction * hdr.pitch, lo, hi, hdr.iso, dens);
  let bound = 32.0 * 1.1920929e-7 * dot(abs(poly), vec4f(1.0));
  for (var k = 1u; k < 4u; k++) {
    if (poly[k] != 0.0) {
      if (abs(poly[k]) <= bound) { return -1; }
      return select(0, 1, poly[k] > 0.0);
    }
  }
  return -1;
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(
    window.EngineShaderChunks.webgpuRay || {},
    { createRayLiquidSparseWGSL }
  );
})();
