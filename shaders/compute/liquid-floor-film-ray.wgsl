// Standalone shared optical geometry reader for the accepted floor-film
// thickness packet (packFloorFilmThicknessPacket / publication layout).
// QA-only: no production default, no screen decal, no host registration.
//
// First reliable scope: bounded TOP-FACE water-air queries.
// Side faces and film-interior launches are unsupported (not completed),
// returned explicitly — never as transparent air.
// Opaque floor y=floorY is not a dielectric interface.
// Neighboring wet cells do not invent a water-air interface on a shared face
// where both are filled; equal-height shared top edges are ambiguous.
// Invalid packet, ambiguous boundary and budget exhaustion reject explicitly.
//
// Traversal: floor-grid DDA in XZ + O(log cells) lexicographic (iz,ix) lookup.
// No all-cells scan per ray. Caller direction units are preserved in t.
const FF_RAY_F32_MAX: f32 = 3.4028234663852886e38;
const FF_RAY_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const FF_RAY_LOCAL: f32 = 4096.0;
const FF_RAY_HDR_WORDS: u32 = 16u;
const FF_RAY_CELL_WORDS: u32 = 8u;
const FF_RAY_MAX_CELLS: u32 = 8192u;
const FF_RAY_VERSION: u32 = 1u;
const FF_RAY_MAX_STEPS_CAP: u32 = 4096u;

// reason: 0=ok, 1=invalid_packet, 2=ambiguous_boundary,
//         3=budget_exhausted, 4=unsupported_side_or_inside
struct FloorFilmRayHit {
  valid: u32,
  hit: u32,
  reason: u32,
  cellIndex: u32,
  t: f32,
  thicknessM: f32,
  normal: vec3f,
}

const FF_RAY_REASON_OK: u32 = 0u;
const FF_RAY_REASON_INVALID_PACKET: u32 = 1u;
const FF_RAY_REASON_AMBIGUOUS: u32 = 2u;
const FF_RAY_REASON_EXHAUSTED: u32 = 3u;
const FF_RAY_REASON_UNSUPPORTED: u32 = 4u;

fn ffRayFinite(x: f32) -> bool { return abs(x) <= FF_RAY_F32_MAX; }
fn ffRayFinite3(v: vec3f) -> bool {
  return ffRayFinite(v.x) && ffRayFinite(v.y) && ffRayFinite(v.z);
}
fn ffRayOrdinary(x: f32) -> bool {
  return ffRayFinite(x) && (x == 0.0 || abs(x) >= FF_RAY_MIN_NORMAL);
}
fn ffRayOrdinary3(v: vec3f) -> bool {
  return ffRayOrdinary(v.x) && ffRayOrdinary(v.y) && ffRayOrdinary(v.z);
}

fn ffRayReject(reason: u32) -> FloorFilmRayHit {
  return FloorFilmRayHit(0u, 0u, reason, 0u, 0.0, 0.0, vec3f(0.0));
}

fn ffRayMiss() -> FloorFilmRayHit {
  return FloorFilmRayHit(1u, 0u, FF_RAY_REASON_OK, 0u, 0.0, 0.0, vec3f(0.0));
}

fn ffRayHit(t: f32, thicknessM: f32, normal: vec3f, cellIndex: u32) -> FloorFilmRayHit {
  return FloorFilmRayHit(1u, 1u, FF_RAY_REASON_OK, cellIndex, t, thicknessM, normal);
}

fn ffRayCellLess(aIx: i32, aIz: i32, bIx: i32, bIz: i32) -> bool {
  return (aIz < bIz) || (aIz == bIz && aIx < bIx);
}

fn ffRayFloorDiv(coordinate: f32, cellSize: f32) -> i32 {
  // Same sparse floor contract as publishFloorFilmVolume: floor division.
  return i32(floor(coordinate / cellSize));
}

fn ffRayPacketWord(packet: ptr<storage, array<u32>, read>, index: u32) -> u32 {
  return (*packet)[index];
}

fn ffRayPacketF32(packet: ptr<storage, array<u32>, read>, index: u32) -> f32 {
  return bitcast<f32>(ffRayPacketWord(packet, index));
}

fn ffRayPacketI32(packet: ptr<storage, array<u32>, read>, index: u32) -> i32 {
  return bitcast<i32>(ffRayPacketWord(packet, index));
}

fn ffRayCellBase(index: u32) -> u32 {
  return FF_RAY_HDR_WORDS + index * FF_RAY_CELL_WORDS;
}

fn ffRayCellIx(packet: ptr<storage, array<u32>, read>, index: u32) -> i32 {
  return ffRayPacketI32(packet, ffRayCellBase(index));
}

fn ffRayCellIz(packet: ptr<storage, array<u32>, read>, index: u32) -> i32 {
  return ffRayPacketI32(packet, ffRayCellBase(index) + 1u);
}

fn ffRayCellThickness(packet: ptr<storage, array<u32>, read>, index: u32) -> f32 {
  return ffRayPacketF32(packet, ffRayCellBase(index) + 3u);
}

fn ffRayCellVolume(packet: ptr<storage, array<u32>, read>, index: u32) -> f32 {
  return ffRayPacketF32(packet, ffRayCellBase(index) + 2u);
}

fn ffRayCellArea(packet: ptr<storage, array<u32>, read>, index: u32) -> f32 {
  return ffRayPacketF32(packet, ffRayCellBase(index) + 4u);
}

// Authenticate header + lexicographic (iz,ix) order + positive finite thickness.
// Returns cellCount on success, or 0xffffffff on reject.
fn ffRayAuthenticate(packet: ptr<storage, array<u32>, read>) -> u32 {
  let words = arrayLength(packet);
  if (words < FF_RAY_HDR_WORDS) { return 0xffffffffu; }
  if (ffRayPacketWord(packet, 0u) != FF_RAY_VERSION) { return 0xffffffffu; }
  let cellCount = ffRayPacketWord(packet, 3u);
  if (cellCount > FF_RAY_MAX_CELLS) { return 0xffffffffu; }
  let need = FF_RAY_HDR_WORDS + cellCount * FF_RAY_CELL_WORDS;
  if (words < need) { return 0xffffffffu; }
  let cellSize = ffRayPacketF32(packet, 11u);
  let floorY = ffRayPacketF32(packet, 12u);
  if (!ffRayOrdinary(cellSize) || !(cellSize >= FF_RAY_MIN_NORMAL) || !(cellSize <= FF_RAY_LOCAL)) {
    return 0xffffffffu;
  }
  if (!ffRayOrdinary(floorY) || abs(floorY) > FF_RAY_LOCAL) { return 0xffffffffu; }
  let maxCells = ffRayPacketWord(packet, 13u);
  if (cellCount > maxCells && maxCells != 0u) { return 0xffffffffu; }
  var prevIx: i32 = 0;
  var prevIz: i32 = 0;
  for (var i = 0u; i < cellCount; i++) {
    let ix = ffRayCellIx(packet, i);
    let iz = ffRayCellIz(packet, i);
    let thickness = ffRayCellThickness(packet, i);
    let volume = ffRayCellVolume(packet, i);
    let area = ffRayCellArea(packet, i);
    if (!ffRayOrdinary(thickness) || !(thickness > 0.0) || !(thickness <= FF_RAY_LOCAL)) {
      return 0xffffffffu;
    }
    if (!ffRayFinite(volume) || !(volume > 0.0) || !ffRayFinite(area) || !(area > 0.0)) {
      return 0xffffffffu;
    }
    // Reserved cell lanes must stay zero in the accepted packet ABI.
    if (ffRayPacketWord(packet, ffRayCellBase(i) + 5u) != 0u
      || ffRayPacketWord(packet, ffRayCellBase(i) + 6u) != 0u
      || ffRayPacketWord(packet, ffRayCellBase(i) + 7u) != 0u) {
      return 0xffffffffu;
    }
    if (i > 0u) {
      if (!ffRayCellLess(prevIx, prevIz, ix, iz)) { return 0xffffffffu; }
    }
    prevIx = ix;
    prevIz = iz;
  }
  return cellCount;
}

// O(log N) lexicographic lookup; requires authenticated (iz,ix) order.
fn ffRayFindCell(
  packet: ptr<storage, array<u32>, read>,
  cellCount: u32,
  ix: i32,
  iz: i32
) -> i32 {
  var lo = 0;
  var hi = i32(cellCount);
  loop {
    if (lo >= hi) { break; }
    let mid = lo + (hi - lo) / 2;
    let mix = ffRayCellIx(packet, u32(mid));
    let miz = ffRayCellIz(packet, u32(mid));
    if (ffRayCellLess(mix, miz, ix, iz)) { lo = mid + 1; }
    else { hi = mid; }
  }
  if (lo < i32(cellCount)) {
    if (ffRayCellIx(packet, u32(lo)) == ix && ffRayCellIz(packet, u32(lo)) == iz) {
      return lo;
    }
  }
  return -1;
}

fn ffRayPointInOpenTop(px: f32, pz: f32, ix: i32, iz: i32, cellSize: f32) -> u32 {
  // 0=outside, 1=strict interior, 2=on boundary (ambiguous for adjacency).
  let x0 = cellSize * f32(ix);
  let x1 = cellSize * f32(ix + 1);
  let z0 = cellSize * f32(iz);
  let z1 = cellSize * f32(iz + 1);
  if (!ffRayFinite(x0) || !ffRayFinite(x1) || !ffRayFinite(z0) || !ffRayFinite(z1)) {
    return 2u;
  }
  let onX = px == x0 || px == x1;
  let onZ = pz == z0 || pz == z1;
  if (onX || onZ) {
    if (px >= x0 && px <= x1 && pz >= z0 && pz <= z1) { return 2u; }
    return 0u;
  }
  if (px > x0 && px < x1 && pz > z0 && pz < z1) { return 1u; }
  return 0u;
}

fn ffRayWetNeighbor(
  packet: ptr<storage, array<u32>, read>,
  cellCount: u32,
  ix: i32,
  iz: i32,
  dx: i32,
  dz: i32
) -> bool {
  return ffRayFindCell(packet, cellCount, ix + dx, iz + dz) >= 0;
}

fn ffRayInsideFilm(
  packet: ptr<storage, array<u32>, read>,
  cellCount: u32,
  cellSize: f32,
  floorY: f32,
  p: vec3f
) -> u32 {
  // 0=outside, 1=inside wet volume, 2=ambiguous (exact floor/top/edge).
  if (!ffRayFinite3(p) || abs(p.x) > FF_RAY_LOCAL || abs(p.z) > FF_RAY_LOCAL) {
    return 0u;
  }
  let ix = ffRayFloorDiv(p.x, cellSize);
  let iz = ffRayFloorDiv(p.z, cellSize);
  let found = ffRayFindCell(packet, cellCount, ix, iz);
  if (found < 0) { return 0u; }
  let thickness = ffRayCellThickness(packet, u32(found));
  let top = floorY + thickness;
  if (!ffRayFinite(top)) { return 2u; }
  if (p.y == floorY || p.y == top) { return 2u; }
  if (p.y > floorY && p.y < top) {
    let open = ffRayPointInOpenTop(p.x, p.z, ix, iz, cellSize);
    if (open == 1u) { return 1u; }
    if (open == 2u) { return 2u; }
  }
  return 0u;
}

fn floorFilmRayIntersect(
  packet: ptr<storage, array<u32>, read>,
  ro: vec3f,
  rd: vec3f,
  tMin: f32,
  tMax: f32,
  maxSteps: u32
) -> FloorFilmRayHit {
  if (!ffRayOrdinary3(ro) || !ffRayOrdinary3(rd)
    || !ffRayOrdinary(tMin) || !ffRayOrdinary(tMax)
    || !ffRayFinite3(ro) || !ffRayFinite3(rd)
    || abs(ro.x) > FF_RAY_LOCAL || abs(ro.y) > FF_RAY_LOCAL || abs(ro.z) > FF_RAY_LOCAL
    || !(tMax > tMin) || maxSteps < 1u || maxSteps > FF_RAY_MAX_STEPS_CAP) {
    return ffRayReject(FF_RAY_REASON_INVALID_PACKET);
  }
  let rdLen2 = dot(rd, rd);
  if (!(rdLen2 > 0.0) || !ffRayFinite(rdLen2)) {
    return ffRayReject(FF_RAY_REASON_INVALID_PACKET);
  }

  let cellCount = ffRayAuthenticate(packet);
  if (cellCount == 0xffffffffu) {
    return ffRayReject(FF_RAY_REASON_INVALID_PACKET);
  }
  if (cellCount == 0u) { return ffRayMiss(); }

  let cellSize = ffRayPacketF32(packet, 11u);
  let floorY = ffRayPacketF32(packet, 12u);

  let pMin = ro + rd * tMin;
  if (!ffRayFinite3(pMin)) { return ffRayReject(FF_RAY_REASON_INVALID_PACKET); }
  let inside = ffRayInsideFilm(packet, cellCount, cellSize, floorY, pMin);
  if (inside == 1u) { return ffRayReject(FF_RAY_REASON_UNSUPPORTED); }
  if (inside == 2u) { return ffRayReject(FF_RAY_REASON_AMBIGUOUS); }

  // Parallel to floor: no top-face crossing; side/interior not supported here.
  if (rd.y == 0.0) {
    return ffRayMiss();
  }

  // Floor-grid DDA in XZ over the clipped ray segment.
  let pMax = ro + rd * tMax;
  if (!ffRayFinite3(pMax)) { return ffRayReject(FF_RAY_REASON_INVALID_PACKET); }

  var tCursor = tMin;
  var ix = ffRayFloorDiv(pMin.x, cellSize);
  var iz = ffRayFloorDiv(pMin.z, cellSize);
  let stepX = select(-1, 1, rd.x > 0.0);
  let stepZ = select(-1, 1, rd.z > 0.0);
  var tDeltaX = FF_RAY_F32_MAX;
  var tDeltaZ = FF_RAY_F32_MAX;
  var tMaxX = FF_RAY_F32_MAX;
  var tMaxZ = FF_RAY_F32_MAX;

  if (rd.x != 0.0) {
    let nextX = cellSize * f32(ix + select(0, 1, rd.x > 0.0));
    tMaxX = (nextX - ro.x) / rd.x;
    tDeltaX = cellSize / abs(rd.x);
    if (!ffRayFinite(tMaxX) || !ffRayFinite(tDeltaX) || !(tDeltaX > 0.0)) {
      return ffRayReject(FF_RAY_REASON_INVALID_PACKET);
    }
  }
  if (rd.z != 0.0) {
    let nextZ = cellSize * f32(iz + select(0, 1, rd.z > 0.0));
    tMaxZ = (nextZ - ro.z) / rd.z;
    tDeltaZ = cellSize / abs(rd.z);
    if (!ffRayFinite(tMaxZ) || !ffRayFinite(tDeltaZ) || !(tDeltaZ > 0.0)) {
      return ffRayReject(FF_RAY_REASON_INVALID_PACKET);
    }
  }

  var bestT = tMax + 1.0;
  var bestIndex: i32 = -1;
  var bestThickness = 0.0;
  var bestNormal = vec3f(0.0);
  var steps = 0u;
  var exhausted = false;

  loop {
    if (tCursor > tMax) { break; }
    if (steps >= maxSteps) { exhausted = true; break; }
    steps = steps + 1u;

    let found = ffRayFindCell(packet, cellCount, ix, iz);
    if (found >= 0) {
      let thickness = ffRayCellThickness(packet, u32(found));
      let topY = floorY + thickness;
      if (!ffRayFinite(topY)) { return ffRayReject(FF_RAY_REASON_INVALID_PACKET); }
      let tTop = (topY - ro.y) / rd.y;
      if (!ffRayOrdinary(tTop)) { return ffRayReject(FF_RAY_REASON_AMBIGUOUS); }
      // Opaque floor is never a dielectric interface: ignore y=floorY roots.
      // Cell XZ occupancy along the ray ends at the next DDA face.
      var cellExit = tMax;
      if (rd.x != 0.0) { cellExit = min(cellExit, tMaxX); }
      if (rd.z != 0.0) { cellExit = min(cellExit, tMaxZ); }
      if (tTop >= tMin && tTop <= tMax && tTop >= tCursor
        && (tTop < cellExit || (rd.x == 0.0 && rd.z == 0.0))) {
        let p = ro + rd * tTop;
        if (!ffRayFinite3(p)) { return ffRayReject(FF_RAY_REASON_INVALID_PACKET); }
        let place = ffRayPointInOpenTop(p.x, p.z, ix, iz, cellSize);
        if (place == 2u) {
          // Top-edge contacts are ambiguous. A wet neighbor on the touched edge
          // still must not invent a water-air interface where both are filled.
          let sharedWet =
            (p.x == cellSize * f32(ix) && ffRayWetNeighbor(packet, cellCount, ix, iz, -1, 0))
            || (p.x == cellSize * f32(ix + 1) && ffRayWetNeighbor(packet, cellCount, ix, iz, 1, 0))
            || (p.z == cellSize * f32(iz) && ffRayWetNeighbor(packet, cellCount, ix, iz, 0, -1))
            || (p.z == cellSize * f32(iz + 1) && ffRayWetNeighbor(packet, cellCount, ix, iz, 0, 1));
          if (sharedWet) { return ffRayReject(FF_RAY_REASON_AMBIGUOUS); }
          return ffRayReject(FF_RAY_REASON_AMBIGUOUS);
        }
        if (place == 1u && tTop < bestT) {
          // Outward water->air geometry normal on the top face.
          let outward = select(vec3f(0.0, -1.0, 0.0), vec3f(0.0, 1.0, 0.0), rd.y < 0.0);
          bestT = tTop;
          bestIndex = found;
          bestThickness = thickness;
          bestNormal = outward;
        }
      }
    }

    // Advance DDA. Pure vertical rays stay in one XZ cell.
    if (rd.x == 0.0 && rd.z == 0.0) { break; }
    if (rd.x != 0.0 && (rd.z == 0.0 || tMaxX <= tMaxZ)) {
      tCursor = tMaxX;
      tMaxX = tMaxX + tDeltaX;
      ix = ix + stepX;
    } else {
      tCursor = tMaxZ;
      tMaxZ = tMaxZ + tDeltaZ;
      iz = iz + stepZ;
    }
  }

  if (exhausted && !(bestIndex >= 0 && bestT <= tMax)) {
    return ffRayReject(FF_RAY_REASON_EXHAUSTED);
  }
  if (bestIndex >= 0 && bestT <= tMax) {
    return ffRayHit(bestT, bestThickness, bestNormal, u32(bestIndex));
  }
  return ffRayMiss();
}

// Optional QA probe bindings — not a production pass.
@group(0) @binding(0) var<storage, read> floorFilmPacket: array<u32>;
@group(0) @binding(1) var<storage, read> floorFilmRayIn: array<f32>;
@group(0) @binding(2) var<storage, read_write> floorFilmRayOut: array<f32>;

@compute @workgroup_size(1)
fn floorFilmRayProbe(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x != 0u) { return; }
  if (arrayLength(&floorFilmRayIn) < 8u || arrayLength(&floorFilmRayOut) < 8u) { return; }
  let ro = vec3f(floorFilmRayIn[0], floorFilmRayIn[1], floorFilmRayIn[2]);
  let rd = vec3f(floorFilmRayIn[3], floorFilmRayIn[4], floorFilmRayIn[5]);
  let tMin = floorFilmRayIn[6];
  let tMax = floorFilmRayIn[7];
  var maxSteps = 64u;
  if (arrayLength(&floorFilmRayIn) >= 9u) {
    let raw = floorFilmRayIn[8];
    if (ffRayOrdinary(raw) && raw >= 1.0 && raw <= f32(FF_RAY_MAX_STEPS_CAP)) {
      maxSteps = u32(raw);
    }
  }
  let hit = floorFilmRayIntersect(&floorFilmPacket, ro, rd, tMin, tMax, maxSteps);
  floorFilmRayOut[0] = f32(hit.valid);
  floorFilmRayOut[1] = f32(hit.hit);
  floorFilmRayOut[2] = f32(hit.reason);
  floorFilmRayOut[3] = f32(hit.cellIndex);
  floorFilmRayOut[4] = hit.t;
  floorFilmRayOut[5] = hit.thicknessM;
  floorFilmRayOut[6] = hit.normal.x;
  floorFilmRayOut[7] = hit.normal.y;
  if (arrayLength(&floorFilmRayOut) > 8u) { floorFilmRayOut[8] = hit.normal.z; }
}
