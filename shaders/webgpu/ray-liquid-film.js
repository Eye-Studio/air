(function () {
  // Model4 planar film reader only. Callers declare liquidFilmField and
  // concatenate createRayLiquidWGSL() first for LiquidFieldHit / finite /
  // liquidRayAabb / liquidQuadraticRoots. Must not consume liquidField bulk.
  // publicationGuard:true requires caller WGSL filmPublicationAdmitted()->bool
  // at API entry. Production immutable certificates skip whole-directory
  // revalidation; standalone default still validates the directory.
  // Remaining gates: coordinator CPU oracle, actual GPU fixture, model3 union
  // media, clipping and visual pour. Not GPU/visual acceptance.
  function createRayLiquidFilmWGSL(options = {}) {
    const publicationGuard = options?.publicationGuard === true;
    const guardInvalid = publicationGuard
      ? '  if (!filmPublicationAdmitted()) { return liquidInvalidHit(); }\n'
      : '';
    const guardSample = publicationGuard
      ? '  if (!filmPublicationAdmitted()) { return vec4f(0.0); }\n'
      : '';
    const guardContains = publicationGuard
      ? '  if (!filmPublicationAdmitted()) { return -1; }\n'
      : `  let admission = filmReadHeader();
  if (admission.ok == 0u) { return -1; }
  for (var tileIndex = 0u; tileIndex < admission.tileCount; tileIndex++) {
    if (!filmValidateTile(admission, tileIndex)) { return -1; }
  }
`;
    const sampleDirectory = publicationGuard
      ? '  // Guarded immutable publication skips full-directory revalidation.\n'
      : `  // Standalone witness has no external admission certificate. Production must
  // amortize directory validation once per immutable publication, not per tap.
  for (var tileIndex = 0u; tileIndex < hdr.tileCount; tileIndex++) {
    if (!filmValidateTile(hdr, tileIndex)) { return vec4f(0.0); }
  }
`;
    const findValidateMid = publicationGuard
      ? ''
      : '    if (!filmValidateTile(hdr, u32(mid))) { return -2; }\n';
    const findValidateLo = publicationGuard
      ? ''
      : '    if (!filmValidateTile(hdr, u32(lo))) { return -2; }\n';
    const tileValidate = publicationGuard
      ? ''
      : '    if (!filmValidateTile(hdr, tileIndex)) { return liquidInvalidHit(); }\n';
    const intersectDirectory = publicationGuard
      ? ''
      : `  for (var tileIndex = 0u; tileIndex < hdr.tileCount; tileIndex++) {
    if (!filmValidateTile(hdr, tileIndex)) { return liquidInvalidHit(); }
  }
`;
    return `
const FILM_HDR_VEC4: u32 = 8u;
const FILM_MAX_TILES: u32 = 2048u;
const FILM_MAX_NODES: u32 = 1048576u;
const FILM_MAX_PARTICLES: u32 = 8192u;
const FILM_MAX_REFS: u32 = 32768u;
const FILM_MAX_VISITS: u32 = 1000000000u;
const FILM_MAX_WORK: u32 = 65536u;
const FILM_MAX_TILE_INDEX: i32 = 4194304;
const FILM_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const FILM_MIN_RADIUS: f32 = 1.0e-5;
const FILM_CLOCK_FLOOR: f32 = 1.0e-30;
const FILM_QUAT_TOL: f32 = 2.0e-5;
const FILM_MIN_NORMAL_LEN2: f32 = 1.1754943508222875e-38;

struct FilmLiquidHeader {
  ok: u32,
  tileCount: u32,
  nodeCount: u32,
  tileCells: i32,
  tileCapacity: u32,
  nodeCapacity: u32,
  nodesPerTile: u32,
  nodeBase: u32,
  pitch: f32,
  radius: f32,
  floorY: f32,
}

struct FilmBounds2 {
  lo: vec2f,
  hi: vec2f,
}

fn filmU32Lane(v: vec4f, lane: u32) -> u32 {
  let bits = bitcast<vec4u>(v);
  if (lane == 0u) { return bits.x; }
  if (lane == 1u) { return bits.y; }
  if (lane == 2u) { return bits.z; }
  return bits.w;
}

fn filmI32Lane(v: vec4f, lane: u32) -> i32 {
  let bits = bitcast<vec4i>(v);
  if (lane == 0u) { return bits.x; }
  if (lane == 1u) { return bits.y; }
  if (lane == 2u) { return bits.z; }
  return bits.w;
}

fn filmPowerOfTwo(value: u32) -> bool {
  return value >= 1u && (value & (value - 1u)) == 0u;
}

fn filmLatticeCoord(pitch: f32, tile: i32, tileCells: i32, local: i32) -> f32 {
  // Exact global f32 integer lattice: pitch * f32(tile * cells + local).
  return pitch * f32(tile * tileCells + local);
}

fn filmFloorDiv(value: i32, divisor: i32) -> i32 {
  let q = value / divisor;
  let r = value % divisor;
  if (r != 0 && value < 0) { return q - 1; }
  return q;
}

fn filmTileLess(a: vec2i, b: vec2i) -> bool {
  if (a.y != b.y) { return a.y < b.y; }
  return a.x < b.x;
}

fn filmReadHeader() -> FilmLiquidHeader {
  var out: FilmLiquidHeader;
  out.ok = 0u;
  out.tileCount = 0u;
  out.nodeCount = 0u;
  out.tileCells = 0;
  out.tileCapacity = 0u;
  out.nodeCapacity = 0u;
  out.nodesPerTile = 0u;
  out.nodeBase = 0u;
  out.pitch = 0.0;
  out.radius = 0.0;
  out.floorY = 0.0;
  let len = arrayLength(&liquidFilmField);
  if (len < FILM_HDR_VEC4) { return out; }
  let h0 = liquidFilmField[0];
  let h1 = liquidFilmField[1];
  let h2 = liquidFilmField[2];
  let h3 = liquidFilmField[3];
  let h4 = liquidFilmField[4];
  let h5 = liquidFilmField[5];
  let h6 = liquidFilmField[6];
  let h7 = liquidFilmField[7];
  if (filmU32Lane(h0, 0u) != 4u) { return out; }
  let tileCount = filmU32Lane(h0, 1u);
  let nodeCount = filmU32Lane(h0, 2u);
  let particleCount = filmU32Lane(h0, 3u);
  let pitch = h1.x;
  let radius = h1.y;
  let tileCellsU = filmU32Lane(h1, 2u);
  let nodeCapacity = filmU32Lane(h1, 3u);
  let floorY = h2.x;
  let tileCapacity = filmU32Lane(h2, 2u);
  let referenceCapacity = filmU32Lane(h2, 3u);
  let expectedVisited = filmU32Lane(h3, 0u);
  if (tileCount > FILM_MAX_TILES || nodeCount > FILM_MAX_NODES || particleCount > FILM_MAX_PARTICLES) {
    return out;
  }
  if (!liquidFinite(pitch) || !(pitch >= FILM_MIN_NORMAL)) { return out; }
  if (!liquidFinite(radius) || !(radius >= FILM_MIN_RADIUS && radius <= 1.0)) { return out; }
  if (tileCellsU < 2u || tileCellsU > 16u) { return out; }
  if (nodeCapacity < 1u || nodeCapacity > FILM_MAX_NODES) { return out; }
  if (!liquidFinite(floorY) || abs(floorY) > LIQUID_MAX_LOCAL) { return out; }
  if (filmU32Lane(h2, 1u) != 0u) { return out; }
  if (tileCapacity < 1u || tileCapacity > FILM_MAX_TILES) { return out; }
  if (!filmPowerOfTwo(referenceCapacity) || referenceCapacity > FILM_MAX_REFS) { return out; }
  if (expectedVisited > FILM_MAX_VISITS) { return out; }
  if (filmU32Lane(h3, 1u) != 0u || filmU32Lane(h3, 2u) != 0u || filmU32Lane(h3, 3u) != 0u) { return out; }
  if (any(bitcast<vec4u>(h7) != vec4u(0u))) { return out; }
  if (tileCount > tileCapacity || nodeCount > nodeCapacity) { return out; }
  let edge = tileCellsU + 1u;
  let nodesPerTile = edge * edge;
  if (nodeCount != tileCount * nodesPerTile) { return out; }
  if (nodesPerTile == 0u || (expectedVisited > 0u && expectedVisited % nodesPerTile != 0u)) { return out; }
  let references = select(0u, expectedVisited / nodesPerTile, nodesPerTile != 0u && expectedVisited > 0u);
  if (expectedVisited > 0u && (references > referenceCapacity || references < tileCount)) { return out; }
  if (tileCount == 0u && (expectedVisited != 0u || particleCount != 0u || nodeCount != 0u)) { return out; }
  if (tileCount > 0u && particleCount == 0u) { return out; }
  let nodeBase = FILM_HDR_VEC4 + tileCapacity;
  if (len != nodeBase + nodeCapacity) { return out; }
  let pos = h4.xyz;
  if (!liquidFinite3(pos) || any(abs(pos) > vec3f(LIQUID_MAX_LOCAL)) || h4.w != 0.0) { return out; }
  if (!liquidFinite(h5.x) || !liquidFinite(h5.y) || !liquidFinite(h5.z) || !liquidFinite(h5.w)) { return out; }
  let quatNorm2 = dot(h5, h5);
  if (!liquidFinite(quatNorm2) || abs(quatNorm2 - 1.0) > FILM_QUAT_TOL) { return out; }
  let clockHi = h6.x;
  let clockLo = h6.y;
  if (!liquidFinite(clockHi) || !liquidFinite(clockLo) || clockHi < 0.0) { return out; }
  let clockBound = max(FILM_CLOCK_FLOOR, clockHi * 1.1920928955078125e-7);
  if (abs(clockLo) > clockBound || clockHi + clockLo < 0.0 || !liquidFinite(clockHi + clockLo)) { return out; }
  if (filmU32Lane(h6, 2u) != 0u || filmU32Lane(h6, 3u) != 0u) { return out; }
  out.ok = 1u;
  out.tileCount = tileCount;
  out.nodeCount = nodeCount;
  out.tileCells = i32(tileCellsU);
  out.tileCapacity = tileCapacity;
  out.nodeCapacity = nodeCapacity;
  out.nodesPerTile = nodesPerTile;
  out.nodeBase = nodeBase;
  out.pitch = pitch;
  out.radius = radius;
  out.floorY = floorY;
  return out;
}

fn filmTileVec(tileIndex: u32) -> vec4f {
  return liquidFilmField[FILM_HDR_VEC4 + tileIndex];
}

fn filmTileXz(tileIndex: u32) -> vec2i {
  let raw = filmTileVec(tileIndex);
  return vec2i(filmI32Lane(raw, 0u), filmI32Lane(raw, 2u));
}

fn filmTileNodeStart(tileIndex: u32) -> u32 {
  return filmU32Lane(filmTileVec(tileIndex), 3u);
}

fn filmValidateTile(hdr: FilmLiquidHeader, tileIndex: u32) -> bool {
  if (tileIndex >= hdr.tileCount) { return false; }
  let raw = filmTileVec(tileIndex);
  if (filmU32Lane(raw, 1u) != 0u) { return false; }
  let xz = filmTileXz(tileIndex);
  if (any(xz < vec2i(-FILM_MAX_TILE_INDEX)) || any(xz > vec2i(FILM_MAX_TILE_INDEX))) {
    return false;
  }
  let nodeStart = filmTileNodeStart(tileIndex);
  if (nodeStart != tileIndex * hdr.nodesPerTile) { return false; }
  if (nodeStart + hdr.nodesPerTile > hdr.nodeCapacity) { return false; }
  if (tileIndex > 0u && !filmTileLess(filmTileXz(tileIndex - 1u), xz)) { return false; }
  for (var axis = 0u; axis < 2u; axis++) {
    let tile = select(xz.x, xz.y, axis == 1u);
    var previous = filmLatticeCoord(hdr.pitch, tile, hdr.tileCells, 0);
    if (!liquidFinite(previous) || abs(previous) > LIQUID_MAX_LOCAL) { return false; }
    for (var local = 1; local <= hdr.tileCells; local++) {
      let coordinate = filmLatticeCoord(hdr.pitch, tile, hdr.tileCells, local);
      if (!liquidFinite(coordinate) || abs(coordinate) > LIQUID_MAX_LOCAL || !(coordinate > previous)) {
        return false;
      }
      previous = coordinate;
    }
  }
  return true;
}

fn filmNodeHeight(hdr: FilmLiquidHeader, tileIndex: u32, lx: u32, lz: u32) -> vec2f {
  let n = u32(hdr.tileCells) + 1u;
  if (lx >= n || lz >= n) { return vec2f(0.0, 0.0); }
  let nodeIndex = hdr.nodeBase + tileIndex * hdr.nodesPerTile + lz * n + lx;
  if (nodeIndex >= hdr.nodeBase + hdr.nodeCapacity) { return vec2f(0.0, 0.0); }
  let node = liquidFilmField[nodeIndex];
  if (!liquidFinite(node.x) || !liquidFinite(node.y) || !liquidFinite(node.z) || !liquidFinite(node.w)) {
    return vec2f(0.0, 0.0);
  }
  if (filmU32Lane(node, 3u) != 0u || !(node.x >= 0.0)) { return vec2f(0.0, 0.0); }
  return vec2f(node.x, 1.0);
}

fn filmCellCorners(
  hdr: FilmLiquidHeader,
  tileIndex: u32,
  ix: i32, iz: i32,
  outH: ptr<function, array<f32, 4>>
) -> bool {
  if (ix < 0 || iz < 0 || ix >= hdr.tileCells || iz >= hdr.tileCells) { return false; }
  for (var z = 0u; z < 2u; z++) {
    for (var x = 0u; x < 2u; x++) {
      let node = filmNodeHeight(hdr, tileIndex, u32(ix) + x, u32(iz) + z);
      if (node.y != 1.0) { return false; }
      (*outH)[z * 2u + x] = node.x;
    }
  }
  return true;
}

fn filmTileBounds(hdr: FilmLiquidHeader, xz: vec2i) -> FilmBounds2 {
  return FilmBounds2(
    vec2f(
      filmLatticeCoord(hdr.pitch, xz.x, hdr.tileCells, 0),
      filmLatticeCoord(hdr.pitch, xz.y, hdr.tileCells, 0)
    ),
    vec2f(
      filmLatticeCoord(hdr.pitch, xz.x, hdr.tileCells, hdr.tileCells),
      filmLatticeCoord(hdr.pitch, xz.y, hdr.tileCells, hdr.tileCells)
    )
  );
}

fn filmRayAabb2(ro: vec2f, rd: vec2f, bmin: vec2f, bmax: vec2f, tMin: f32, tMax: f32) -> vec3f {
  if (!liquidFinite(bmin.x) || !liquidFinite(bmin.y) || !liquidFinite(bmax.x) || !liquidFinite(bmax.y)
    || any(bmax <= bmin)) {
    return vec3f(1.0, -1.0, 2.0);
  }
  var t0 = tMin;
  var t1 = tMax;
  if (!liquidFinite(t0) || !liquidFinite(t1) || !(t1 >= t0)) {
    return vec3f(1.0, -1.0, 2.0);
  }
  for (var axis = 0; axis < 2; axis++) {
    let o = select(ro.x, ro.y, axis == 1);
    let d = select(rd.x, rd.y, axis == 1);
    let lo = select(bmin.x, bmin.y, axis == 1);
    let hi = select(bmax.x, bmax.y, axis == 1);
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

fn filmCellIndexAt(p: f32, pitch: f32, tile: i32, tileCells: i32) -> i32 {
  var index = 0;
  loop {
    if (index >= tileCells - 1) { break; }
    let next = filmLatticeCoord(pitch, tile, tileCells, index + 1);
    if (p < next) { break; }
    index = index + 1;
  }
  return clamp(index, 0, tileCells - 1);
}

fn filmRayCellIndexAt(p: f32, direction: f32, pitch: f32, tile: i32, tileCells: i32) -> i32 {
  let index = filmCellIndexAt(p, pitch, tile, tileCells);
  if (direction < 0.0 && index > 0 &&
      p == filmLatticeCoord(pitch, tile, tileCells, index)) {
    return index - 1;
  }
  return index;
}

fn filmAdvanceAxisT(ro: f32, rd: f32, plane: f32) -> vec2f {
  if (rd == 0.0) { return vec2f(LIQUID_SENTINEL_T, 1.0); }
  let t = (plane - ro) / rd;
  if (!liquidFinite(t)) { return vec2f(LIQUID_SENTINEL_T, 0.0); }
  return vec2f(t, 1.0);
}

fn filmFindTile(hdr: FilmLiquidHeader, key: vec2i) -> i32 {
  var lo = 0;
  var hi = i32(hdr.tileCount);
  loop {
    if (lo >= hi) { break; }
    let mid = lo + (hi - lo) / 2;
${findValidateMid}    let xz = filmTileXz(u32(mid));
    if (filmTileLess(xz, key)) { lo = mid + 1; }
    else { hi = mid; }
  }
  if (lo < i32(hdr.tileCount)) {
${findValidateLo}    if (all(filmTileXz(u32(lo)) == key)) { return lo; }
  }
  return -1;
}

fn filmIndexFromCoord(pitch: f32, p: f32) -> vec2i {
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

fn filmLookupTile(hdr: FilmLiquidHeader, p: vec2f) -> i32 {
  let extent = hdr.pitch * f32((FILM_MAX_TILE_INDEX + 1) * hdr.tileCells);
  if (any(abs(p) > vec2f(extent))) { return -1; }
  let kx = filmIndexFromCoord(hdr.pitch, p.x);
  let kz = filmIndexFromCoord(hdr.pitch, p.y);
  if (kx.y == 0 || kz.y == 0) { return -2; }
  let tx = filmFloorDiv(kx.x, hdr.tileCells);
  let tz = filmFloorDiv(kz.x, hdr.tileCells);
  let primary = filmFindTile(hdr, vec2i(tx, tz));
  if (primary >= 0) { return primary; }
  if (primary == -2) { return -2; }
  // Exact shared-edge seams: neighboring directory keys, still O(log tiles).
  for (var dz = 0; dz >= -1; dz--) {
    for (var dx = 0; dx >= -1; dx--) {
      if (dx == 0 && dz == 0) { continue; }
      let onX = dx == 0 || (dx < 0 && p.x == filmLatticeCoord(hdr.pitch, tx, hdr.tileCells, 0));
      let onZ = dz == 0 || (dz < 0 && p.y == filmLatticeCoord(hdr.pitch, tz, hdr.tileCells, 0));
      if (!(onX && onZ)) { continue; }
      let found = filmFindTile(hdr, vec2i(tx + dx, tz + dz));
      if (found >= 0) { return found; }
      if (found == -2) { return -2; }
    }
  }
  return -1;
}

fn filmBilinearH(u: f32, v: f32, h: array<f32, 4>) -> f32 {
  let a = mix(h[0], h[1], u);
  let b = mix(h[2], h[3], u);
  return mix(a, b, v);
}

fn filmDerivedSlopes(u: f32, v: f32, wx: f32, wz: f32, h: array<f32, 4>) -> vec2f {
  // Geometry normals use bilinear corner H only; ignore stored analytic slopes.
  let dHdu = mix(h[1] - h[0], h[3] - h[2], v);
  let dHdv = mix(h[2] - h[0], h[3] - h[1], u);
  return vec2f(dHdu / wx, dHdv / wz);
}

fn filmSampleField(hdr: FilmLiquidHeader, p: vec2f) -> vec4f {
  let tileIndex = filmLookupTile(hdr, p);
  if (tileIndex == -2) { return vec4f(0.0); }
  if (tileIndex < 0) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  let xz = filmTileXz(u32(tileIndex));
  let bounds = filmTileBounds(hdr, xz);
  if (any(p < bounds.lo) || any(p > bounds.hi)) { return vec4f(0.0); }
  let ix = filmCellIndexAt(p.x, hdr.pitch, xz.x, hdr.tileCells);
  let iz = filmCellIndexAt(p.y, hdr.pitch, xz.y, hdr.tileCells);
  var h: array<f32, 4>;
  if (!filmCellCorners(hdr, u32(tileIndex), ix, iz, &h)) { return vec4f(0.0); }
  let x0 = filmLatticeCoord(hdr.pitch, xz.x, hdr.tileCells, ix);
  let x1 = filmLatticeCoord(hdr.pitch, xz.x, hdr.tileCells, ix + 1);
  let z0 = filmLatticeCoord(hdr.pitch, xz.y, hdr.tileCells, iz);
  let z1 = filmLatticeCoord(hdr.pitch, xz.y, hdr.tileCells, iz + 1);
  let wx = x1 - x0;
  let wz = z1 - z0;
  if (!(wx > 0.0) || !(wz > 0.0) || !liquidFinite(wx) || !liquidFinite(wz)) { return vec4f(0.0); }
  let u = clamp((p.x - x0) / wx, 0.0, 1.0);
  let v = clamp((p.y - z0) / wz, 0.0, 1.0);
  let height = filmBilinearH(u, v, h);
  let slope = filmDerivedSlopes(u, v, wx, wz, h);
  if (!liquidFinite(height) || !liquidFinite(slope.x) || !liquidFinite(slope.y) || height < 0.0) {
    return vec4f(0.0);
  }
  return vec4f(height, slope.x, slope.y, 1.0);
}

fn filmLiquidSample(p: vec3f) -> vec4f {
  if (!liquidFinite3(p) || any(abs(p) > vec3f(LIQUID_MAX_LOCAL))) { return vec4f(0.0); }
${guardSample}  let hdr = filmReadHeader();
  if (hdr.ok == 0u) { return vec4f(0.0); }
  if (hdr.tileCount == 0u) { return vec4f(0.0, 0.0, 0.0, 1.0); }
${sampleDirectory}  return filmSampleField(hdr, p.xz);
}

fn filmLiquidContains(p: vec3f) -> i32 {
${guardContains}  if (!liquidFinite3(p) || any(abs(p) > vec3f(LIQUID_MAX_LOCAL))) { return -1; }
  let hdr = filmReadHeader();
  if (hdr.ok == 0u) { return -1; }
  if (hdr.tileCount == 0u) { return 0; }
  let sampled = filmSampleField(hdr, p.xz);
  if (sampled.w != 1.0) { return -1; }
  let height = sampled.x;
  if (!(height > 0.0)) { return 0; }
  let top = hdr.floorY + height;
  if (!liquidFinite(top)) { return -1; }
  if (p.y > hdr.floorY && p.y < top) {
    let tileIndex = filmLookupTile(hdr, p.xz);
    if (tileIndex < 0) { return -1; }
    let key = filmTileXz(u32(tileIndex));
    let bounds = filmTileBounds(hdr, key);
    if ((p.x == bounds.lo.x && filmFindTile(hdr, key + vec2i(-1, 0)) == -1) ||
        (p.x == bounds.hi.x && filmFindTile(hdr, key + vec2i(1, 0)) == -1) ||
        (p.z == bounds.lo.y && filmFindTile(hdr, key + vec2i(0, -1)) == -1) ||
        (p.z == bounds.hi.y && filmFindTile(hdr, key + vec2i(0, 1)) == -1)) { return 2; }
    return 1;
  }
  if (p.y == hdr.floorY || p.y == top) { return 2; }
  return 0;
}

fn filmSurfaceNormal(hx: f32, hz: f32) -> vec3f {
  let g = vec3f(-hx, 1.0, -hz);
  let len2 = dot(g, g);
  if (!liquidFinite3(g) || !(len2 >= FILM_MIN_NORMAL_LEN2)) { return vec3f(0.0); }
  return g * inverseSqrt(len2);
}

fn filmMakeHit(t: f32, outward: vec3f, rd: vec3f) -> LiquidFieldHit {
  if (!liquidFinite(t) || !liquidFinite3(outward) || dot(outward, outward) < 0.5) {
    return liquidInvalidHit();
  }
  let entering = select(0u, 1u, dot(rd, outward) < 0.0);
  return LiquidFieldHit(t, outward, 1u, 0u, entering);
}

fn filmAcceptRoot(t: f32, tLo: f32, tHi: f32, knownOrigin: bool) -> bool {
  if (!liquidFinite(t) || t < tLo || t > tHi) { return false; }
  // Known-origin excludes only the starting boundary root, not the rest of the cell.
  if (knownOrigin && t == 0.0) { return false; }
  return true;
}

fn filmConsider(
  bestT: ptr<function, f32>,
  bestHit: ptr<function, LiquidFieldHit>,
  t: f32,
  tLo: f32,
  tHi: f32,
  knownOrigin: bool,
  outward: vec3f,
  rd: vec3f
) -> u32 {
  if (!filmAcceptRoot(t, tLo, tHi, knownOrigin)) { return 1u; }
  if (!(t < (*bestT))) { return 1u; }
  let hit = filmMakeHit(t, outward, rd);
  if (hit.valid == 0u) { return 0u; }
  (*bestT) = t;
  (*bestHit) = hit;
  return 1u;
}

fn filmGraphCoeffs(ro: vec3f, rd: vec3f, x0: f32, z0: f32, wx: f32, wz: f32, floorY: f32, h: array<f32, 4>) -> vec3f {
  let au = (ro.x - x0) / wx;
  let bu = rd.x / wx;
  let av = (ro.z - z0) / wz;
  let bv = rd.z / wz;
  var H0 = 0.0;
  var H1 = 0.0;
  var H2 = 0.0;
  for (var z = 0u; z < 2u; z++) {
    for (var x = 0u; x < 2u; x++) {
      let p0 = select(1.0 - au, au, x == 1u);
      let p1 = select(-bu, bu, x == 1u);
      let q0 = select(1.0 - av, av, z == 1u);
      let q1 = select(-bv, bv, z == 1u);
      let hh = h[z * 2u + x];
      H0 = H0 + hh * p0 * q0;
      H1 = H1 + hh * (p0 * q1 + p1 * q0);
      H2 = H2 + hh * p1 * q1;
    }
  }
  return vec3f(-H2, rd.y - H1, ro.y - floorY - H0);
}

fn filmChargeWork(work: ptr<function, u32>, maxWork: u32) -> bool {
  (*work) = (*work) + 1u;
  return (*work) <= maxWork;
}

fn filmLiquidFieldIntersect(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32, maxWork: u32) -> LiquidFieldHit {
  return filmLiquidFieldIntersectAfter(ro, rd, tMin, tMax, maxWork, false);
}

fn filmLiquidFieldIntersectAfter(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32, maxWork: u32, knownOrigin: bool) -> LiquidFieldHit {
${guardInvalid}  if (!liquidFinite3(ro) || !liquidFinite3(rd) || !liquidFinite(tMin) || !liquidFinite(tMax)) {
    return liquidInvalidHit();
  }
  if (!(tMin >= 0.0) || !(tMax > tMin)) { return liquidInvalidHit(); }
  let rdLen2 = dot(rd, rd);
  if (!(rdLen2 > 0.0) || !liquidFinite(rdLen2)) { return liquidInvalidHit(); }
  if (maxWork < 1u || maxWork > FILM_MAX_WORK) { return liquidInvalidHit(); }
  let hdr = filmReadHeader();
  if (hdr.ok == 0u) { return liquidInvalidHit(); }
  if (hdr.tileCount == 0u) { return liquidMissHit(); }
${intersectDirectory}
  var work = 0u;
  var bestT = LIQUID_SENTINEL_T;
  var bestHit = liquidMissHit();
  let stepX = select(select(-1, 1, rd.x > 0.0), 0, rd.x == 0.0);
  let stepZ = select(select(-1, 1, rd.z > 0.0), 0, rd.z == 0.0);

  // Scan sorted tiles with ray 2D AABB prune, then DDA crossed xz cells.
  // Never evaluate all cells of all tiles for every ray.
  // Remaining gates: GPU fixture, model3 union and visual pour. Not GPU/visual acceptance.
  for (var tileIndex = 0u; tileIndex < hdr.tileCount; tileIndex++) {
    if (!filmChargeWork(&work, maxWork)) { return liquidExhaustedHit(); }
${tileValidate}    let xz = filmTileXz(tileIndex);
    let bounds = filmTileBounds(hdr, xz);
    // Stationary seam axes use the same half-open ownership as sampling.
    if (rd.x == 0.0 && ro.x == bounds.hi.x && filmFindTile(hdr, xz + vec2i(1, 0)) >= 0) { continue; }
    if (rd.z == 0.0 && ro.z == bounds.hi.y && filmFindTile(hdr, xz + vec2i(0, 1)) >= 0) { continue; }
    let clip = filmRayAabb2(ro.xz, rd.xz, bounds.lo, bounds.hi, tMin, tMax);
    if (clip.z == 2.0) { return liquidInvalidHit(); }
    if (clip.z != 1.0) { continue; }
    // A corner-only contact has no interval inside the finite water volume.
    if (clip.x == clip.y) { continue; }
    if (clip.x >= bestT) { continue; }

    var tEnter = clip.x;
    let tExit = clip.y;
    var p = ro.xz + rd.xz * tEnter;
    p = clamp(p, bounds.lo, bounds.hi);
    var ix = filmRayCellIndexAt(p.x, rd.x, hdr.pitch, xz.x, hdr.tileCells);
    var iz = filmRayCellIndexAt(p.y, rd.z, hdr.pitch, xz.y, hdr.tileCells);
    var tMaxX = LIQUID_SENTINEL_T;
    var tMaxZ = LIQUID_SENTINEL_T;
    if (stepX > 0) {
      let plane = filmAdvanceAxisT(ro.x, rd.x, filmLatticeCoord(hdr.pitch, xz.x, hdr.tileCells, ix + 1));
      if (plane.y != 1.0) { return liquidInvalidHit(); }
      tMaxX = plane.x;
    } else if (stepX < 0) {
      let plane = filmAdvanceAxisT(ro.x, rd.x, filmLatticeCoord(hdr.pitch, xz.x, hdr.tileCells, ix));
      if (plane.y != 1.0) { return liquidInvalidHit(); }
      tMaxX = plane.x;
    }
    if (stepZ > 0) {
      let plane = filmAdvanceAxisT(ro.z, rd.z, filmLatticeCoord(hdr.pitch, xz.y, hdr.tileCells, iz + 1));
      if (plane.y != 1.0) { return liquidInvalidHit(); }
      tMaxZ = plane.x;
    } else if (stepZ < 0) {
      let plane = filmAdvanceAxisT(ro.z, rd.z, filmLatticeCoord(hdr.pitch, xz.y, hdr.tileCells, iz));
      if (plane.y != 1.0) { return liquidInvalidHit(); }
      tMaxZ = plane.x;
    }

    var prevT = tEnter - 1.0;
    for (var guard = 0u; guard < 64u; guard++) {
      if (tEnter >= bestT) { break; }
      if (ix < 0 || iz < 0 || ix >= hdr.tileCells || iz >= hdr.tileCells) { break; }
      if (!filmChargeWork(&work, maxWork)) { return liquidExhaustedHit(); }
      var h: array<f32, 4>;
      if (!filmCellCorners(hdr, tileIndex, ix, iz, &h)) { return liquidInvalidHit(); }
      let x0 = filmLatticeCoord(hdr.pitch, xz.x, hdr.tileCells, ix);
      let x1 = filmLatticeCoord(hdr.pitch, xz.x, hdr.tileCells, ix + 1);
      let z0 = filmLatticeCoord(hdr.pitch, xz.y, hdr.tileCells, iz);
      let z1 = filmLatticeCoord(hdr.pitch, xz.y, hdr.tileCells, iz + 1);
      let wx = x1 - x0;
      let wz = z1 - z0;
      if (!(wx > 0.0) || !(wz > 0.0) || !liquidFinite(wx) || !liquidFinite(wz)) { return liquidInvalidHit(); }
      let tCellExit = min(tExit, min(tMaxX, tMaxZ));
      let tLo = max(tEnter, tMin);
      let tHi = min(tCellExit, tMax);
      if (tHi >= tLo) {
        let coeffs = filmGraphCoeffs(ro, rd, x0, z0, wx, wz, hdr.floorY, h);
        if (!liquidFinite(coeffs.x) || !liquidFinite(coeffs.y) || !liquidFinite(coeffs.z)) {
          return liquidInvalidHit();
        }
        // Identically contained in the graph is not a certified medium flip.
        let identity = abs(coeffs.x) <= LIQUID_POLY_EPS && abs(coeffs.y) <= LIQUID_POLY_EPS
          && abs(coeffs.z) <= LIQUID_POLY_EPS;
        if (!identity) {
          let roots = liquidQuadraticRoots(coeffs.x, coeffs.y, coeffs.z);
          for (var r = 0u; r < 2u; r++) {
            let tHit = select(roots.x, roots.y, r == 1u);
            if (tHit >= LIQUID_SENTINEL_T * 0.5) { continue; }
            // A double root touches the graph without changing medium.
            if (2.0 * coeffs.x * tHit + coeffs.y == 0.0) { continue; }
            let q = ro.xz + rd.xz * tHit;
            let u = clamp((q.x - x0) / wx, 0.0, 1.0);
            let v = clamp((q.y - z0) / wz, 0.0, 1.0);
            let graphHeight = filmBilinearH(u, v, h);
            if (!liquidFinite(graphHeight)) { return liquidInvalidHit(); }
            if (!(graphHeight > 0.0)) { continue; }
            let slope = filmDerivedSlopes(u, v, wx, wz, h);
            let outward = filmSurfaceNormal(slope.x, slope.y);
            if (filmConsider(&bestT, &bestHit, tHit, tLo, tHi, knownOrigin, outward, rd) == 0u) {
              return liquidInvalidHit();
            }
          }
        }

        if (rd.y != 0.0) {
          let tFloor = (hdr.floorY - ro.y) / rd.y;
          if (liquidFinite(tFloor) && filmAcceptRoot(tFloor, tLo, tHi, knownOrigin)) {
            let q = ro.xz + rd.xz * tFloor;
            let u = clamp((q.x - x0) / wx, 0.0, 1.0);
            let v = clamp((q.y - z0) / wz, 0.0, 1.0);
            let height = filmBilinearH(u, v, h);
            if (liquidFinite(height) && height > 0.0) {
              if (filmConsider(&bestT, &bestHit, tFloor, tLo, tHi, knownOrigin, vec3f(0.0, -1.0, 0.0), rd) == 0u) {
                return liquidInvalidHit();
              }
            }
          }
        }

        let neighborNegX = select(-1, filmFindTile(hdr, vec2i(xz.x - 1, xz.y)), ix == 0);
        let neighborPosX = select(-1, filmFindTile(hdr, vec2i(xz.x + 1, xz.y)), ix == hdr.tileCells - 1);
        let neighborNegZ = select(-1, filmFindTile(hdr, vec2i(xz.x, xz.y - 1)), iz == 0);
        let neighborPosZ = select(-1, filmFindTile(hdr, vec2i(xz.x, xz.y + 1)), iz == hdr.tileCells - 1);
        if (neighborNegX == -2 || neighborPosX == -2 || neighborNegZ == -2 || neighborPosZ == -2) {
          return liquidInvalidHit();
        }
        for (var face = 0u; face < 4u; face++) {
          let isX = face < 2u;
          let positive = (face & 1u) == 1u;
          let onOuter = select(
            select(iz == 0, iz == hdr.tileCells - 1, positive),
            select(ix == 0, ix == hdr.tileCells - 1, positive),
            isX
          );
          if (!onOuter) { continue; }
          let neighbor = select(
            select(neighborNegZ, neighborPosZ, positive),
            select(neighborNegX, neighborPosX, positive),
            isX
          );
          if (neighbor >= 0) { continue; }
          let plane = select(select(z0, z1, positive), select(x0, x1, positive), isX);
          let origin = select(ro.z, ro.x, isX);
          let dir = select(rd.z, rd.x, isX);
          if (dir == 0.0) { continue; }
          let tWall = (plane - origin) / dir;
          if (!liquidFinite(tWall) || !filmAcceptRoot(tWall, tLo, tHi, knownOrigin)) { continue; }
          let q = ro + rd * tWall;
          let u = clamp((q.x - x0) / wx, 0.0, 1.0);
          let v = clamp((q.z - z0) / wz, 0.0, 1.0);
          let height = filmBilinearH(u, v, h);
          if (!liquidFinite(height) || !(height > 0.0)) { continue; }
          let top = hdr.floorY + height;
          if (!(q.y >= hdr.floorY && q.y <= top)) { continue; }
          let outward = select(
            select(vec3f(0.0, 0.0, -1.0), vec3f(0.0, 0.0, 1.0), positive),
            select(vec3f(-1.0, 0.0, 0.0), vec3f(1.0, 0.0, 0.0), positive),
            isX
          );
          if (filmConsider(&bestT, &bestHit, tWall, tLo, tHi, knownOrigin, outward, rd) == 0u) {
            return liquidInvalidHit();
          }
        }
      }

      if (tCellExit >= tExit) { break; }
      let crossX = stepX != 0 && tMaxX <= tMaxZ;
      let crossZ = stepZ != 0 && tMaxZ <= tMaxX;
      if (!crossX && !crossZ) {
        if (stepX == 0 && stepZ == 0) { break; }
        return liquidInvalidHit();
      }
      if (crossX) {
        ix = ix + stepX;
        if (stepX > 0) {
          let plane = filmAdvanceAxisT(ro.x, rd.x, filmLatticeCoord(hdr.pitch, xz.x, hdr.tileCells, ix + 1));
          if (plane.y != 1.0) { return liquidInvalidHit(); }
          tMaxX = plane.x;
        } else {
          let plane = filmAdvanceAxisT(ro.x, rd.x, filmLatticeCoord(hdr.pitch, xz.x, hdr.tileCells, ix));
          if (plane.y != 1.0) { return liquidInvalidHit(); }
          tMaxX = plane.x;
        }
      }
      if (crossZ) {
        iz = iz + stepZ;
        if (stepZ > 0) {
          let plane = filmAdvanceAxisT(ro.z, rd.z, filmLatticeCoord(hdr.pitch, xz.y, hdr.tileCells, iz + 1));
          if (plane.y != 1.0) { return liquidInvalidHit(); }
          tMaxZ = plane.x;
        } else {
          let plane = filmAdvanceAxisT(ro.z, rd.z, filmLatticeCoord(hdr.pitch, xz.y, hdr.tileCells, iz));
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
`;
  }

  window.EngineRayLiquidFilm = { createRayLiquidFilmWGSL };
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(
    window.EngineShaderChunks.webgpuRay || {},
    { createRayLiquidFilmWGSL }
  );
})();
