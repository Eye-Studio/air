(function () {
  function createRayIntersectionsWGSL({worldGeometry=true,globalRelief=false}={}) {
    if(typeof worldGeometry!=='boolean')throw TypeError('intersection worldGeometry must be boolean');
    if(typeof globalRelief!=='boolean')throw TypeError('intersection globalRelief must be boolean');
    let source=`
fn intersectSphere(ro: vec3f, rd: vec3f, center: vec3f, radius: f32) -> f32 {
  let oc = ro - center;
  let a = dot(rd, rd);
  let b = 2.0 * dot(oc, rd);
  let c = dot(oc, oc) - radius * radius;
  let disc = b * b - 4.0 * a * c;
  if (disc < 0.0) { return -1.0; }
  let s = sqrt(disc);
  var t = (-b - s) / (2.0 * a);
  if (t < 0.0) { t = (-b + s) / (2.0 * a); }
  if (t < 0.0) { return -1.0; }
  return t;
}

fn intersectSphereRange(ro: vec3f, rd: vec3f, center: vec3f, radius: f32) -> vec2f {
  let oc = ro - center;
  let a = dot(rd, rd);
  let b = 2.0 * dot(oc, rd);
  let c = dot(oc, oc) - radius * radius;
  let disc = b * b - 4.0 * a * c;
  if (disc < 0.0) { return vec2f(-1.0); }
  let s = sqrt(disc);
  return vec2f((-b - s) / (2.0 * a), (-b + s) / (2.0 * a));
}

fn hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453123);
}

fn intersectGravityBodyShellRange(ro: vec3f, rd: vec3f, radius: f32) -> vec2f {
  // Keep altitude separate from the planet radius, including for secondary rays.
  let up = normalize(uCamPos() - uBodyCenter());
  let rel = ro - uCamPos();
  let radialOffset = dot(rel, up);
  let tangent = rel - up * radialOffset;
  let h = (uCameraHeight() + radialOffset) + (uGravityBodyRadius() - radius);
  let c = h * (2.0 * radius + h) + dot(tangent, tangent);
  let b = (radius + h) * dot(up, rd) + dot(tangent, rd);
  let a = dot(rd, rd);
  let disc = b * b - a * c;
  if (disc < 0.0) {
    return vec2f(-1.0);
  }
  // The small root c/q avoids subtracting two almost equal million-meter values.
  let q = -b - select(-sqrt(disc), sqrt(disc), b >= 0.0);
  if (abs(q) < 1.0e-12) { return vec2f(-b / a); }
  let t0 = q / a;
  let t1 = c / q;
  return vec2f(min(t0, t1), max(t0, t1));
}

// Multipatch atlas ABI (v2 directory at base 0). v1 single-patch layout unchanged.
const TERRAIN_GPU_VERSION_2: f32 = 2.0;
const TERRAIN_MAX_PATCHES: i32 = 16;
const TERRAIN_DIR_PATCH_COUNT: i32 = 2;
const TERRAIN_DIR_USED_FLOAT_COUNT: i32 = 3;
const TERRAIN_DIR_OFFSET_BASE: i32 = 8;
// Fixed binding-16 capacity (== EngineTerrainGpuPacket.CAPACITY_FLOATS).
const TERRAIN_STORAGE_FLOATS: u32 = 288358u;

// Probe extract start marker (must remain first terrain fn). Forwards to offset-aware helper.
fn terrainPatchEnabled() -> bool {
  return terrainPatchEnabledAt(0);
}

fn terrainIndexInBounds(idx: i32) -> bool {
  return idx >= 0 && u32(idx) < min(TERRAIN_STORAGE_FLOATS, arrayLength(&terrainPatch));
}

fn terrainHeaderInBounds(base: i32) -> bool {
  return terrainIndexInBounds(base + TERRAIN_HEADER_FLOATS - 1);
}

fn terrainReadAt(base: i32, slot: i32) -> f32 {
  let idx = base + slot;
  if (!terrainIndexInBounds(idx)) { return 0.0; }
  return terrainPatch[idx];
}

fn terrainPatchEnabledAt(base: i32) -> bool {
  if (!terrainHeaderInBounds(base)) { return false; }
  let cells = terrainReadAt(base, TERRAIN_HDR_CELLS);
  return terrainReadAt(base, TERRAIN_HDR_ENABLED) > 0.5
    && abs(terrainReadAt(base, TERRAIN_HDR_VERSION) - TERRAIN_GPU_VERSION) < 0.5
    && cells >= 1.0
    && cells <= f32(TERRAIN_MAX_CELLS)
    && cells == floor(cells);
}

fn terrainPatchPayloadOkAt(base: i32) -> bool {
  if (!terrainPatchEnabledAt(base)) { return false; }
  let cells = i32(terrainReadAt(base, TERRAIN_HDR_CELLS) + 0.5);
  let count = cells + 1;
  let last = base + TERRAIN_HEADER_FLOATS + count * count - 1;
  return terrainIndexInBounds(last);
}

fn terrainPatchOriginAt(base: i32) -> vec3f {
  return vec3f(
    terrainReadAt(base, TERRAIN_HDR_ORIGIN_X),
    terrainReadAt(base, TERRAIN_HDR_ORIGIN_Y),
    terrainReadAt(base, TERRAIN_HDR_ORIGIN_Z)
  );
}

fn terrainPatchEastAt(base: i32) -> vec3f {
  return vec3f(
    terrainReadAt(base, TERRAIN_HDR_EAST_X),
    terrainReadAt(base, TERRAIN_HDR_EAST_Y),
    terrainReadAt(base, TERRAIN_HDR_EAST_Z)
  );
}

fn terrainPatchUpAt(base: i32) -> vec3f {
  return vec3f(
    terrainReadAt(base, TERRAIN_HDR_UP_X),
    terrainReadAt(base, TERRAIN_HDR_UP_Y),
    terrainReadAt(base, TERRAIN_HDR_UP_Z)
  );
}

fn terrainPatchSouthAt(base: i32) -> vec3f {
  return vec3f(
    terrainReadAt(base, TERRAIN_HDR_SOUTH_X),
    terrainReadAt(base, TERRAIN_HDR_SOUTH_Y),
    terrainReadAt(base, TERRAIN_HDR_SOUTH_Z)
  );
}

fn sceneToTerrainLocalAt(base: i32, pos: vec3f) -> vec3f {
  let d = pos - terrainPatchOriginAt(base);
  return vec3f(
    dot(d, terrainPatchEastAt(base)),
    dot(d, terrainPatchUpAt(base)),
    dot(d, terrainPatchSouthAt(base))
  );
}

fn sceneDirToTerrainLocalAt(base: i32, dir: vec3f) -> vec3f {
  return vec3f(
    dot(dir, terrainPatchEastAt(base)),
    dot(dir, terrainPatchUpAt(base)),
    dot(dir, terrainPatchSouthAt(base))
  );
}

fn terrainLocalDirToSceneAt(base: i32, dir: vec3f) -> vec3f {
  return dir.x * terrainPatchEastAt(base)
    + dir.y * terrainPatchUpAt(base)
    + dir.z * terrainPatchSouthAt(base);
}

fn terrainInsideFootprintXZAt(base: i32, local: vec3f) -> bool {
  return local.x >= terrainReadAt(base, TERRAIN_HDR_MIN_X)
    && local.x <= terrainReadAt(base, TERRAIN_HDR_MAX_X)
    && local.z >= terrainReadAt(base, TERRAIN_HDR_MIN_Z)
    && local.z <= terrainReadAt(base, TERRAIN_HDR_MAX_Z);
}

fn terrainHeightSampleAt(base: i32, i: i32, j: i32, count: i32) -> f32 {
  let idx = base + TERRAIN_HEADER_FLOATS + j * count + i;
  if (!terrainIndexInBounds(idx)) { return 0.0; }
  return terrainPatch[idx];
}

fn terrainCornerLocalAt(base: i32, i: i32, j: i32, count: i32, minX: f32, minZ: f32, spacing: f32) -> vec3f {
  return vec3f(minX + f32(i) * spacing, terrainHeightSampleAt(base, i, j, count), minZ + f32(j) * spacing);
}

fn terrainIntersectTriangle(ox: f32, oy: f32, oz: f32, dx: f32, dy: f32, dz: f32,
  ax: f32, ay: f32, az: f32, bx: f32, by: f32, bz: f32, cx: f32, cy: f32, cz: f32) -> f32 {
  let e1x = bx - ax; let e1y = by - ay; let e1z = bz - az;
  let e2x = cx - ax; let e2y = cy - ay; let e2z = cz - az;
  let px = dy * e2z - dz * e2y;
  let py = dz * e2x - dx * e2z;
  let pz = dx * e2y - dy * e2x;
  let det = e1x * px + e1y * py + e1z * pz;
  if (abs(det) < 1.0e-18) { return -1.0; }
  let inv = 1.0 / det;
  // Cell selection and triangle edges can round opposite ways at shared grid
  // nodes. Bound the barycentric guard by local f32 coordinate resolution,
  // rather than the previous f64-sized 1e-9 tolerance that created ray holes.
  let coordinateScale = max(1.0, max(max(max(abs(ax), abs(ay)), abs(az)),
    max(max(max(abs(bx), abs(by)), abs(bz)), max(max(abs(cx), abs(cy)), abs(cz)))));
  let edgeScale = max(1.0e-12, min(length(vec3f(e1x, e1y, e1z)), length(vec3f(e2x, e2y, e2z))));
  let barycentricGuard = 4.0 * 1.1920929e-7 * coordinateScale / edgeScale;
  let tx = ox - ax; let ty = oy - ay; let tz = oz - az;
  let u = (tx * px + ty * py + tz * pz) * inv;
  if (u < -barycentricGuard || u > 1.0 + barycentricGuard) { return -1.0; }
  let qx = ty * e1z - tz * e1y;
  let qy = tz * e1x - tx * e1z;
  let qz = tx * e1y - ty * e1x;
  let v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < -barycentricGuard || u + v > 1.0 + barycentricGuard) { return -1.0; }
  let t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return select(-1.0, t, t == t);
}

fn terrainTriangleNormalLocal(ax: f32, ay: f32, az: f32, bx: f32, by: f32, bz: f32, cx: f32, cy: f32, cz: f32) -> vec3f {
  var n = cross(vec3f(bx - ax, by - ay, bz - az), vec3f(cx - ax, cy - ay, cz - az));
  if (n.y < 0.0) { n = -n; }
  let len = length(n);
  return select(vec3f(0.0, 1.0, 0.0), n / len, len > 1.0e-20);
}

fn clipTerrainRayAabb(ox: f32, oy: f32, oz: f32, dx: f32, dy: f32, dz: f32,
  bmin: vec3f, bmax: vec3f, tMin: f32, tMax: f32) -> vec2f {
  var t0 = tMin;
  var t1 = tMax;
  // Rotated f32 origins can land on opposite sides of a shared chunk boundary.
  let boundsScale = max(1.0, max(max(max(abs(bmin.x), abs(bmin.y)), abs(bmin.z)),
    max(max(abs(bmax.x), abs(bmax.y)), abs(bmax.z))));
  let pad = 4.0 * 1.1920929e-7 * boundsScale;
  for (var axis = 0; axis < 3; axis = axis + 1) {
    let o = select(select(oz, oy, axis == 1), ox, axis == 0);
    let d = select(select(dz, dy, axis == 1), dx, axis == 0);
    let mn = select(select(bmin.z, bmin.y, axis == 1), bmin.x, axis == 0) - pad;
    let mx = select(select(bmax.z, bmax.y, axis == 1), bmax.x, axis == 0) + pad;
    if (abs(d) < 1.0e-30) {
      if (o < mn || o > mx) { return vec2f(1.0, -1.0); }
    } else {
      let inv = 1.0 / d;
      var ta = (mn - o) * inv;
      var tb = (mx - o) * inv;
      if (ta > tb) {
        let tmp = ta; ta = tb; tb = tmp;
      }
      t0 = max(t0, ta);
      t1 = min(t1, tb);
      if (t0 > t1) { return vec2f(1.0, -1.0); }
    }
  }
  return vec2f(t0, t1);
}

// Exact heightfield triangles via XZ DDA. Bounded steps: 2*cells + margin (no full-mesh loop).
fn intersectTerrainPatchLocalAt(base: i32, ox: f32, oy: f32, oz: f32, dx: f32, dy: f32, dz: f32, tMin: f32, tMax: f32) -> vec4f {
  if (!terrainPatchPayloadOkAt(base)) { return vec4f(-1.0); }
  let cells = i32(terrainReadAt(base, TERRAIN_HDR_CELLS) + 0.5);
  let spacing = terrainReadAt(base, TERRAIN_HDR_SPACING);
  let minX = terrainReadAt(base, TERRAIN_HDR_MIN_X);
  let maxX = terrainReadAt(base, TERRAIN_HDR_MAX_X);
  let minZ = terrainReadAt(base, TERRAIN_HDR_MIN_Z);
  let maxZ = terrainReadAt(base, TERRAIN_HDR_MAX_Z);
  let minY = terrainReadAt(base, TERRAIN_HDR_MIN_Y);
  let maxY = terrainReadAt(base, TERRAIN_HDR_MAX_Y);
  let count = cells + 1;
  let clip = clipTerrainRayAabb(ox, oy, oz, dx, dy, dz, vec3f(minX, minY, minZ), vec3f(maxX, maxY, maxZ), tMin, tMax);
  if (clip.x > clip.y) { return vec4f(-1.0); }
  var bestT = 1.0e30;
  var bestN = vec3f(0.0, 1.0, 0.0);
  var found = false;
  var sx = ox + dx * clip.x;
  var sz = oz + dz * clip.x;
  sx = clamp(sx, minX, maxX);
  sz = clamp(sz, minZ, maxZ);
  var i = i32(floor((sx - minX) / spacing));
  var j = i32(floor((sz - minZ) / spacing));
  i = clamp(i, 0, cells - 1);
  j = clamp(j, 0, cells - 1);
  let stepI = select(select(-1, 1, dx > 0.0), 0, abs(dx) < 1.0e-30);
  let stepJ = select(select(-1, 1, dz > 0.0), 0, abs(dz) < 1.0e-30);
  let tDeltaI = select(1.0e30, spacing / abs(dx), stepI != 0);
  let tDeltaJ = select(1.0e30, spacing / abs(dz), stepJ != 0);
  let nextPlaneI = select(minX + f32(i) * spacing, minX + f32(i + 1) * spacing, stepI > 0);
  let nextPlaneJ = select(minZ + f32(j) * spacing, minZ + f32(j + 1) * spacing, stepJ > 0);
  var tNextI = select(1.0e30, (nextPlaneI - ox) / dx, stepI != 0);
  var tNextJ = select(1.0e30, (nextPlaneJ - oz) / dz, stepJ != 0);
  let maxSteps = 2 * cells + 8;
  for (var step = 0; step < maxSteps; step = step + 1) {
    let a = terrainCornerLocalAt(base, i, j, count, minX, minZ, spacing);
    let b = terrainCornerLocalAt(base, i + 1, j, count, minX, minZ, spacing);
    let c = terrainCornerLocalAt(base, i, j + 1, count, minX, minZ, spacing);
    let d = terrainCornerLocalAt(base, i + 1, j + 1, count, minX, minZ, spacing);
    // Runtime topology: [a,c,b] then [b,c,d]
    let t0 = terrainIntersectTriangle(ox, oy, oz, dx, dy, dz, a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);
    if (t0 >= tMin && t0 <= tMax && t0 < bestT) {
      bestT = t0;
      bestN = terrainTriangleNormalLocal(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);
      found = true;
    }
    let t1 = terrainIntersectTriangle(ox, oy, oz, dx, dy, dz, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
    if (t1 >= tMin && t1 <= tMax && t1 < bestT) {
      bestT = t1;
      bestN = terrainTriangleNormalLocal(b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      found = true;
    }
    let tCross = min(tNextI, tNextJ);
    if (found && bestT <= tCross) { break; }
    if (tCross > clip.y + 1.0e-12) { break; }
    if (tNextI < tNextJ) {
      i = i + stepI;
      tNextI = tNextI + tDeltaI;
    } else if (tNextJ < tNextI) {
      j = j + stepJ;
      tNextJ = tNextJ + tDeltaJ;
    } else {
      i = i + stepI;
      j = j + stepJ;
      tNextI = tNextI + tDeltaI;
      tNextJ = tNextJ + tDeltaJ;
    }
    if (i < 0 || i >= cells || j < 0 || j >= cells) { break; }
  }
  if (!found) { return vec4f(-1.0); }
  return vec4f(bestT, bestN);
}

fn intersectTerrainPatchAt(base: i32, ro: vec3f, rd: vec3f, tMin: f32, tMax: f32) -> vec4f {
  if (!terrainPatchEnabledAt(base)) { return vec4f(-1.0); }
  let lo = sceneToTerrainLocalAt(base, ro);
  let ld = sceneDirToTerrainLocalAt(base, rd);
  let hit = intersectTerrainPatchLocalAt(base, lo.x, lo.y, lo.z, ld.x, ld.y, ld.z, tMin, tMax);
  if (hit.x < 0.0) { return vec4f(-1.0); }
  let nScene = terrainLocalDirToSceneAt(base, hit.yzw);
  let nLen = length(nScene);
  return vec4f(hit.x, select(vec3f(0.0, 1.0, 0.0), nScene / nLen, nLen > 1.0e-20));
}

// Preserved v1 callables (base 0) for probe / secondary consumers.
fn terrainPatchOrigin() -> vec3f {
  return terrainPatchOriginAt(0);
}

fn terrainPatchEast() -> vec3f {
  return terrainPatchEastAt(0);
}

fn terrainPatchUp() -> vec3f {
  return terrainPatchUpAt(0);
}

fn terrainPatchSouth() -> vec3f {
  return terrainPatchSouthAt(0);
}

fn sceneToTerrainLocal(pos: vec3f) -> vec3f {
  return sceneToTerrainLocalAt(0, pos);
}

fn sceneDirToTerrainLocal(dir: vec3f) -> vec3f {
  return sceneDirToTerrainLocalAt(0, dir);
}

fn terrainLocalDirToScene(dir: vec3f) -> vec3f {
  return terrainLocalDirToSceneAt(0, dir);
}

fn terrainInsideFootprintXZ(local: vec3f) -> bool {
  return terrainInsideFootprintXZAt(0, local);
}

fn terrainHeightSample(i: i32, j: i32, count: i32) -> f32 {
  return terrainHeightSampleAt(0, i, j, count);
}

fn terrainCornerLocal(i: i32, j: i32, count: i32, minX: f32, minZ: f32, spacing: f32) -> vec3f {
  return terrainCornerLocalAt(0, i, j, count, minX, minZ, spacing);
}

fn intersectTerrainPatchLocal(ox: f32, oy: f32, oz: f32, dx: f32, dy: f32, dz: f32, tMin: f32, tMax: f32) -> vec4f {
  return intersectTerrainPatchLocalAt(0, ox, oy, oz, dx, dy, dz, tMin, tMax);
}

fn terrainAtlasActive() -> bool {
  if (!terrainHeaderInBounds(0)) { return false; }
  if (abs(terrainPatch[TERRAIN_HDR_VERSION] - TERRAIN_GPU_VERSION_2) >= 0.5) { return false; }
  if (terrainPatch[TERRAIN_HDR_ENABLED] <= 0.5) { return false; }
  let countValue = terrainPatch[TERRAIN_DIR_PATCH_COUNT];
  if (!(countValue >= 1.0 && countValue <= f32(TERRAIN_MAX_PATCHES)) || countValue != floor(countValue)) { return false; }
  let n = i32(countValue);
  if (n < 1 || n > TERRAIN_MAX_PATCHES) { return false; }
  let usedValue = terrainPatch[TERRAIN_DIR_USED_FLOAT_COUNT];
  if (!(usedValue >= f32(TERRAIN_HEADER_FLOATS) && usedValue <= f32(TERRAIN_STORAGE_FLOATS)) || usedValue != floor(usedValue)) { return false; }
  let used = i32(usedValue);
  if (u32(used) > arrayLength(&terrainPatch)) { return false; }
  return true;
}

fn terrainAtlasPatchBase(patchIndex: i32) -> i32 {
  if (patchIndex < 0 || patchIndex >= TERRAIN_MAX_PATCHES) { return -1; }
  if (!terrainIndexInBounds(TERRAIN_DIR_OFFSET_BASE + patchIndex)) { return -1; }
  let baseValue = terrainPatch[TERRAIN_DIR_OFFSET_BASE + patchIndex];
  let used = i32(terrainPatch[TERRAIN_DIR_USED_FLOAT_COUNT]);
  if (!(baseValue >= f32(TERRAIN_HEADER_FLOATS) && baseValue <= f32(used - TERRAIN_HEADER_FLOATS)) || baseValue != floor(baseValue)) { return -1; }
  let base = i32(baseValue);
  if (!terrainPatchPayloadOkAt(base)) { return -1; }
  let cells = i32(terrainReadAt(base, TERRAIN_HDR_CELLS));
  if (base + TERRAIN_HEADER_FLOATS + (cells + 1) * (cells + 1) > used) { return -1; }
  return base;
}

fn intersectTerrainPatch(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32) -> vec4f {
  let atlas = terrainAtlasActive();
  var patchCount = 1;
  if (atlas) {
    patchCount = i32(terrainPatch[TERRAIN_DIR_PATCH_COUNT] + 0.5);
  }
  var bestT = 1.0e30;
  var bestN = vec3f(0.0, 1.0, 0.0);
  var found = false;
  // The validated storage count bounds this loop; keep one DDA call site for v1/v2.
  for (var p = 0; p < patchCount; p = p + 1) {
    var base = 0;
    if (atlas) { base = terrainAtlasPatchBase(p); }
    if (base < 0) { continue; }
    let hit = intersectTerrainPatchAt(base, ro, rd, tMin, tMax);
    if (hit.x >= tMin && hit.x <= tMax && hit.x < bestT) {
      bestT = hit.x;
      bestN = hit.yzw;
      found = true;
    }
  }
  if (!found) { return vec4f(-1.0); }
  return vec4f(bestT, bestN);
}

fn gravityBodySphereRootMasked(ro: vec3f, rd: vec3f, t: f32) -> bool {
  if (t <= 0.01) { return true; }
  if (terrainAtlasActive()) {
    let patchCount = i32(terrainPatch[TERRAIN_DIR_PATCH_COUNT] + 0.5);
    for (var p = 0; p < patchCount; p = p + 1) {
      let base = terrainAtlasPatchBase(p);
      if (base < 0) { continue; }
      // Mask base sphere iff any covering positive-hemisphere patch owns the hit.
      if (!terrainPatchEnabledAt(base)) { continue; }
      let local = sceneToTerrainLocalAt(base, ro + rd * t);
      let radial = normalize(ro + rd * t - uBodyCenter());
      if (dot(radial, terrainPatchUpAt(base)) > 0.0 && terrainInsideFootprintXZAt(base, local)) {
        return true;
      }
    }
    return false;
  }
  // A header alone cannot own ground: retain the sphere if its height payload is absent.
  if (!terrainPatchPayloadOkAt(0)) { return false; }
  let local = sceneToTerrainLocal(ro + rd * t);
  // Mask base-sphere hits inside resident patch XZ, including below-base valleys.
  let radial = normalize(ro + rd * t - uBodyCenter());
  return dot(radial, terrainPatchUp()) > 0.0 && terrainInsideFootprintXZ(local);
}

// Precision-aware positive floor for terrain only. Keeps sphere/self-shadow 10mm
// gates unchanged while allowing water secondary (3mm origin shift) to see
// shallow shore bottoms around 10mm instead of a combined ~13mm blind zone.
fn terrainExplicitRayMinT(ro: vec3f) -> f32 {
  let scale = max(1.0, max(max(abs(ro.x), abs(ro.y)), abs(ro.z)));
  return max(1.0e-4, scale * 1.0e-6);
}

struct GravityBodyHit {
  t: f32,
  isTerrain: f32,
  normal: vec3f,
};

fn intersectGravityBodyHit(ro: vec3f, rd: vec3f) -> GravityBodyHit {
  var out: GravityBodyHit;
  out.t = -1.0;
  out.isTerrain = 0.0;
  out.normal = vec3f(0.0, 1.0, 0.0);
  if (uGravityBodyRadius() < 0.5) { return out; }
  let range = intersectGravityBodyShellRange(ro, rd, uGravityBodyRadius());
  // Preserve distant uncovered fallback for BOTH sphere roots after footprint masking.
  var sphereT = -1.0;
  if (range.x > 0.01 && !gravityBodySphereRootMasked(ro, rd, range.x)) {
    sphereT = range.x;
  } else if (range.y > 0.01 && !gravityBodySphereRootMasked(ro, rd, range.y)) {
    sphereT = range.y;
  }
  let terrainMinT = terrainExplicitRayMinT(ro);
  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);
  var bestT = sphereT;
  var isTerrain = 0.0;
  var n = vec3f(0.0);
  if (terrain.x > terrainMinT && (bestT < 0.0 || terrain.x < bestT)) {
    bestT = terrain.x;
    isTerrain = 1.0;
    n = terrain.yzw;
  }
  out.t = bestT;
  out.isTerrain = isTerrain;
  out.normal = n;
  return out;
}

fn intersectGravityBody(ro: vec3f, rd: vec3f) -> f32 {
  return intersectGravityBodyHit(ro, rd).t;
}

fn intersectBoxDistance(ro: vec3f, rd: vec3f, b: BoxPrim) -> f32 {
  let c = b.centerHalfX.xyz;
  let ax = normalize(b.axisXHalfY.xyz);
  let ay = normalize(b.axisYHalfZ.xyz);
  let az = normalize(b.axisZReflectivity.xyz);
  let h = vec3f(b.centerHalfX.w, b.axisXHalfY.w, b.axisYHalfZ.w);
  let p = ro - c;
  let lo = vec3f(dot(p, ax), dot(p, ay), dot(p, az));
  let ld = vec3f(dot(rd, ax), dot(rd, ay), dot(rd, az));
  var tMin = -1.0e20;
  var tMax = 1.0e20;
  for (var axis = 0; axis < 3; axis = axis + 1) {
    let o = select(select(lo.z, lo.y, axis == 1), lo.x, axis == 0);
    let d = select(select(ld.z, ld.y, axis == 1), ld.x, axis == 0);
    let he = select(select(h.z, h.y, axis == 1), h.x, axis == 0);
    if (abs(d) < 1.0e-5) {
      if (abs(o) > he) { return -1.0; }
    } else {
      var t1 = (-he - o) / d;
      var t2 = ( he - o) / d;
      if (t1 > t2) {
        let tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tMin = max(tMin, t1);
      tMax = min(tMax, t2);
      if (tMin > tMax) { return -1.0; }
    }
  }
  let t = select(tMax, tMin, tMin > 0.001);
  return select(-1.0, t, t > 0.001);
}

fn heightAboveGravityBody(pos: vec3f) -> f32 {
  if (uGravityBodyRadius() < 0.5) { return pos.y; }
  let up = normalize(uCamPos() - uBodyCenter());
  let rel = pos - uCamPos();
  let radialOffset = dot(rel, up);
  let tangent = rel - up * radialOffset;
  let h = uCameraHeight() + radialOffset;
  let radius = uGravityBodyRadius();
  let c = h * (2.0 * radius + h) + dot(tangent, tangent);
  let dist = length(vec2f(radius + h, length(tangent)));
  return c / (dist + radius);
}

fn intersectPlane(ro: vec3f, rd: vec3f, n: vec3f, d: f32) -> f32 {
  let denom = dot(rd, n);
  if (abs(denom) < 0.0001) { return -1.0; }
  let t = -(dot(ro, n) + d) / denom;
  if (t > 0.0) { return t; }
  return -1.0;
}

fn orbitalRingMajorRadius() -> f32 {
  return uGravityBodyRadius() + 200000.0;
}

fn orbitalRingTubeRadius() -> f32 {
  return 125.0;
}

const ORBITAL_RIB_DEPTH: f32 = 0.32;
fn orbitalRibCenterRadius() -> f32 {
  return orbitalRingTubeRadius() - ORBITAL_RIB_DEPTH * 0.5;
}

const ORBITAL_TUBE_MAX_RANGE: f32 = 50000000.0;
const ORBITAL_HOOP_SPACING: f32 = 100.0;
const ORBITAL_HOOP_MAX_DIST: f32 = 1000000.0;
const ORBITAL_HOOP_WIDTH: f32 = 3.0;

struct OrbitalTubeFrame {
  cross: vec2f,
  radial: vec3f,
  tangent: vec3f,
  centerline: vec3f,
}

fn unwrapOrbitalTheta(theta: f32, thetaRef: f32) -> f32 {
  return thetaRef + atan2(sin(theta - thetaRef), cos(theta - thetaRef));
}

fn orbitalRingSpin() -> f32 {
  return 0.0;
}

fn orbitalTubeThetaRef(posWorld: vec3f) -> f32 {
  let p = posWorld - uBodyCenter();
  return atan2(p.z, p.x) - orbitalRingSpin();
}

fn orbitalTubeWorldArc(posWorld: vec3f, thetaRef: f32) -> f32 {
  let p = posWorld - uBodyCenter();
  let theta = unwrapOrbitalTheta(atan2(p.z, p.x) - orbitalRingSpin(), thetaRef);
  return theta * orbitalRingMajorRadius();
}

fn hoopArcDistance(arc: f32) -> f32 {
  let spacing = ORBITAL_HOOP_SPACING;
  let a = arc - floor(arc / spacing) * spacing;
  return min(a, spacing - a);
}

const HOOP_GLOW_EXPAND_START: f32 = 3000.0;
const HOOP_GLOW_EXPAND_FULL: f32 = 80000.0;
const HOOP_IMPOSTOR_MIN_DIST: f32 = 2000.0;

fn hoopPhysicalSigma() -> f32 {
  return ORBITAL_HOOP_WIDTH * 0.22;
}

fn hoopPixelArcSigma(viewDist: f32) -> f32 {
  let physical = hoopPhysicalSigma();
  if (viewDist < HOOP_GLOW_EXPAND_START) {
    return physical;
  }
  let pixelAng = tan(radians(uFov()) * 0.5) * 2.0 / max(uResolution().y, 1.0);
  let arcPerPixel = orbitalRingMajorRadius() * pixelAng;
  if (physical >= arcPerPixel * 2.0) {
    return physical;
  }
  let need = (arcPerPixel * 2.0) / max(physical, 1e-6);
  let expand = smoothstep(HOOP_GLOW_EXPAND_START, HOOP_GLOW_EXPAND_FULL, viewDist);
  return physical * mix(1.0, need, expand);
}

fn hoopDotMaskWorldArc(arc: f32, viewDist: f32) -> f32 {
  let arcDist = hoopArcDistance(arc);
  let sigma = hoopPixelArcSigma(viewDist);
  return exp(-(arcDist * arcDist) / (sigma * sigma));
}

fn orbitalHoopWorldArc(posWorld: vec3f) -> f32 {
  let p = posWorld - uBodyCenter();
  let theta = atan2(p.z, p.x) - orbitalRingSpin();
  return theta * orbitalRingMajorRadius();
}

fn distToOrbitalCenterline(rel: vec3f) -> f32 {
  let R = orbitalRingMajorRadius();
  let xz = length(rel.xz);
  if (xz < 1.0) {
    return abs(R);
  }
  let nearest = vec3f(rel.x * R / xz, 0.0, rel.z * R / xz);
  return length(rel - nearest);
}

fn insideOrbitalTube(rel: vec3f) -> bool {
  return distToOrbitalCenterline(rel) < orbitalRingTubeRadius();
}

fn hoopImpostorWeight(viewDist: f32) -> f32 {
  return smoothstep(HOOP_IMPOSTOR_MIN_DIST, HOOP_GLOW_EXPAND_START, viewDist);
}

fn hoopImpostorBoost(viewDist: f32) -> f32 {
  let physical = hoopPhysicalSigma();
  if (hoopPixelArcSigma(viewDist) <= physical * 1.05) {
    return 1.0;
  }
  return mix(1.0, 5.0, smoothstep(HOOP_GLOW_EXPAND_START, HOOP_GLOW_EXPAND_FULL, viewDist));
}

fn hoopRingPoint(phi: f32, alpha: f32) -> vec3f {
  let R = orbitalRingMajorRadius();
  let ra = orbitalRibCenterRadius();
  let radial = vec3f(cos(phi), 0.0, sin(phi));
  let cl = uBodyCenter() + radial * R;
  return cl + radial * (-ra * cos(alpha)) + vec3f(0.0, ra * sin(alpha), 0.0);
}

fn nearestHoopArc(arc: f32) -> f32 {
  return floor(arc / ORBITAL_HOOP_SPACING + 0.5) * ORBITAL_HOOP_SPACING;
}

fn hoopRibMask3D(posWorld: vec3f, viewDist: f32) -> f32 {
  let arc = orbitalHoopWorldArc(posWorld);
  let arcDist = hoopArcDistance(arc);
  let planeSigma = ORBITAL_HOOP_WIDTH * 0.45;
  let planeMask = exp(-(arcDist * arcDist) / (planeSigma * planeSigma));
  if (planeMask < 0.01) {
    return 0.0;
  }
  let R = orbitalRingMajorRadius();
  let ra = orbitalRibCenterRadius();
  let phiHoop = nearestHoopArc(arc) / R;
  let hoopRadial = vec3f(cos(phiHoop), 0.0, sin(phiHoop));
  let hoopCenter = uBodyCenter() + hoopRadial * R;
  let toPt = posWorld - hoopCenter;
  let inPlaneRadial = dot(toPt, hoopRadial);
  let inPlaneY = toPt.y;
  let ringDist = abs(length(vec2f(inPlaneRadial, inPlaneY)) - ra);
  var sigma = hoopPhysicalSigma();
  if (viewDist > HOOP_GLOW_EXPAND_START) {
    sigma = max(sigma, hoopPixelArcSigma(viewDist) * 0.35);
  }
  let ringMask = exp(-(ringDist * ringDist) / (sigma * sigma));
  return planeMask * ringMask;
}

fn sampleHoopRingRay(rd: vec3f, camPos: vec3f, phi: f32) -> f32 {
  let ra = orbitalRibCenterRadius();
  var best = 0.0;
  for (var j = 0; j < 16; j = j + 1) {
    let alpha = f32(j) / 16.0 * 6.2831853;
    let hoopPt = hoopRingPoint(phi, alpha);
    let dist = length(hoopPt - camPos);
    if (dist < 0.5 || dist > ORBITAL_HOOP_MAX_DIST) {
      continue;
    }
    let dir = (hoopPt - camPos) / dist;
    let align = dot(rd, dir);
    let angErr = acos(clamp(align, -1.0, 1.0));
    let angHit = atan(ra / max(dist, 1.0));
    if (angErr > angHit * 4.0) {
      continue;
    }
    let gate = exp(-(angErr * angErr) / (angHit * angHit * 0.22 + 1e-8));
    let fade = 1.0 - smoothstep(ORBITAL_HOOP_MAX_DIST * 0.96, ORBITAL_HOOP_MAX_DIST, dist);
    let boost = select(1.0, hoopImpostorBoost(dist), dist > HOOP_GLOW_EXPAND_START);
    best = max(best, gate * fade * boost);
  }
  return best;
}

fn hoopRayContribution(rd: vec3f, camPos: vec3f, hoopPt: vec3f, arc: f32, dist: f32) -> f32 {
  if (dist < 1.0) {
    return 0.0;
  }
  let dir = (hoopPt - camPos) / dist;
  let align = dot(rd, dir);
  let angErr = acos(clamp(align, -1.0, 1.0));
  let angHit = atan(orbitalRingTubeRadius() / max(dist, 1.0));
  if (angErr > angHit * 3.0) {
    return 0.0;
  }
  let gate = exp(-(angErr * angErr) / (angHit * angHit * 0.16 + 1e-8));
  let fade = 1.0 - smoothstep(ORBITAL_HOOP_MAX_DIST * 0.96, ORBITAL_HOOP_MAX_DIST, dist);
  let boost = select(1.0, hoopImpostorBoost(dist), dist > HOOP_GLOW_EXPAND_START);
  return gate * fade * boost;
}

fn sampleCurvedHoopImpostor(rd: vec3f, camPos: vec3f, camTheta: f32) -> f32 {
  let R = orbitalRingMajorRadius();
  var glow = 0.0;
  for (var n = 1; n <= 50; n = n + 1) {
    let dArc = f32(n) * ORBITAL_HOOP_SPACING;
    let phiFwd = camTheta + dArc / R;
    let phiBack = camTheta - dArc / R;
    glow = glow + sampleHoopRingRay(rd, camPos, phiFwd);
    glow = glow + sampleHoopRingRay(rd, camPos, phiBack);
  }
  return min(glow, 3.5);
}

fn orbitalRibPeriodicCoverage(arc: f32, footprintSigma: f32) -> f32 {
  let spacing = ORBITAL_HOOP_SPACING;
  let physical = ORBITAL_HOOP_WIDTH * 0.18;
  let mean = 1.772453850905516 * physical / spacing;
  let footprint = max(footprintSigma, 0.0);
  // The DC limit also avoids overflow at a tangent/infinite footprint.
  if (footprint >= spacing * 1.5) { return mean; }
  let sigma = sqrt(physical * physical + footprint * footprint);
  let phase = arc - floor(arc / spacing + 0.5) * spacing;
  if (sigma < spacing * 0.25) {
    let x = vec3f(phase, phase - spacing, phase + spacing) / sigma;
    let weights = exp(-x * x);
    return (physical / sigma) * (weights.x + weights.y + weights.z);
  }
  // Poisson summation converges rapidly once adjacent ribs overlap.
  var sum = 1.0;
  for (var harmonic = 1; harmonic <= 5; harmonic = harmonic + 1) {
    let h = f32(harmonic);
    let frequency = 3.141592653589793 * h / spacing;
    let attenuation = exp(-sigma * sigma * frequency * frequency);
    sum = sum + 2.0 * attenuation * cos(2.0 * frequency * phase);
  }
  return max(mean * sum, 0.0);
}

fn orbitalRibArcFootprint(p: vec3f, viewDir: vec3f, normal: vec3f, majorRadius: f32, pixelWorldSigma: f32) -> f32 {
  let d = viewDir / max(length(viewDir), 1e-8);
  let n = normal / max(length(normal), 1e-8);
  let radial = majorRadius + p.x;
  let denominator = max(radial * radial + p.z * p.z, 1e-12);
  let gradient = vec3f(-majorRadius * p.z, 0.0, majorRadius * radial) / denominator;
  let nDotD = dot(n, d);
  let signedCos = select(-1.0, 1.0, nDotD >= 0.0) * max(abs(nDotD), 1e-5);
  // Differentiate the ray/surface intersection, then arc = R * atan2(z,R+x).
  let projected = gradient - n * (dot(gradient, d) / signedCos);
  return max(pixelWorldSigma, 0.0) * length(projected);
}

fn orbitalTubeHoopGlow(hitWorld: vec3f, camPos: vec3f, nor: vec3f) -> vec3f {
  let p = orbitalLocalPoint(hitWorld);
  let arc = u.orbitalDetail.x + atan2(p.z, orbitalRingMajorRadius() + p.x) * orbitalRingMajorRadius();
  let viewDist = length(hitWorld - camPos);
  let pixelAngle = tan(radians(uFov()) * 0.5) * 2.0 / max(uResolution().y, 1.0);
  let viewDir = orbitalLocalDirection(hitWorld - camPos);
  let localNormal = orbitalLocalDirection(nor);
  let sigma = orbitalRibArcFootprint(p, viewDir, localNormal, orbitalRingMajorRadius(), viewDist * pixelAngle * 0.75);
  let rib = orbitalRibPeriodicCoverage(arc, sigma);
  let grazingCos = clamp(1.0 - abs(dot(normalize(camPos - hitWorld), nor)), 0.0, 1.0);
  let grazing = 0.55 + 0.45 * grazingCos * grazingCos;
  // Nearby ribs have real geometry. Use this filtered marking only beyond it.
  let distant = smoothstep(220.0, 300.0, abs(arc - u.orbitalDetail.x));
  return vec3f(0.42, 0.55, 0.68) * rib * grazing * 0.34 * distant;
}

fn orbitalRingSkyGlow(rd: vec3f, camPos: vec3f) -> vec3f {
  return vec3f(0.0);
}

fn orbitalTubeFrameAtRef(posWorld: vec3f, thetaRef: f32) -> OrbitalTubeFrame {
  let p = posWorld - uBodyCenter();
  let theta = unwrapOrbitalTheta(atan2(p.z, p.x) - orbitalRingSpin(), thetaRef);
  let R = orbitalRingMajorRadius();
  let radial = vec3f(cos(theta), 0.0, sin(theta));
  let tangent = vec3f(-sin(theta), 0.0, cos(theta));
  let centerline = uBodyCenter() + radial * R;
  let rel = posWorld - centerline;
  return OrbitalTubeFrame(vec2f(dot(rel, radial), rel.y), radial, tangent, centerline);
}

fn orbitalTubeFrameAt(posWorld: vec3f) -> OrbitalTubeFrame {
  return orbitalTubeFrameAtRef(posWorld, orbitalTubeThetaRef(posWorld));
}

fn sdOrbitalTube(posWorld: vec3f) -> f32 {
  let rel = posWorld - uBodyCenter();
  let q = vec2f(length(rel.xz) - orbitalRingMajorRadius(), rel.y);
  return length(q) - orbitalRingTubeRadius();
}

fn sdOrbitalTubeAtTheta(posWorld: vec3f, thetaRef: f32) -> f32 {
  let R = orbitalRingMajorRadius();
  let radial = vec3f(cos(thetaRef), 0.0, sin(thetaRef));
  let tangent = vec3f(-sin(thetaRef), 0.0, cos(thetaRef));
  let centerline = uBodyCenter() + radial * R;
  let delta = posWorld - centerline;
  let localRadial = dot(delta, radial);
  let localTangent = dot(delta, tangent);
  let radialLength = sqrt(
    (R + localRadial) * (R + localRadial) + localTangent * localTangent
  );
  let radialDelta = (
    2.0 * R * localRadial + localRadial * localRadial + localTangent * localTangent
  ) / max(radialLength + R, 1.0);
  return length(vec2f(radialDelta, delta.y)) - orbitalRingTubeRadius();
}

fn orbitalTorusPos(rel: vec3f) -> vec3f {
  return vec3f(rel.x, rel.z, rel.y);
}

fn orbitalTorusDir(dir: vec3f) -> vec3f {
  return vec3f(dir.x, dir.z, dir.y);
}

fn orbitalTorusToWorld(p: vec3f) -> vec3f {
  return vec3f(p.x, p.z, p.y);
}

fn torIntersect(ro: vec3f, rd: vec3f, tor: vec2f) -> f32 {
  var po = 1.0;
  let Ra2 = tor.x * tor.x;
  let ra2 = tor.y * tor.y;
  let m = dot(ro, ro);
  let n = dot(ro, rd);
  let k = (m + Ra2 - ra2) / 2.0;
  var k3 = n;
  var k2 = n * n - Ra2 * dot(rd.xy, rd.xy) + k;
  var k1 = n * k - Ra2 * dot(rd.xy, ro.xy);
  var k0 = k * k - Ra2 * dot(ro.xy, ro.xy);
  if (abs(k3 * (k3 * k3 - k2) + k1) < 0.01) {
    po = -1.0;
    let tmp = k1;
    k1 = k3;
    k3 = tmp;
    k0 = 1.0 / k0;
    k1 = k1 * k0;
    k2 = k2 * k0;
    k3 = k3 * k0;
  }
  var c2 = k2 * 2.0 - 3.0 * k3 * k3;
  var c1 = k3 * (k3 * k3 - k2) + k1;
  var c0 = k3 * (k3 * (c2 + 2.0 * k2) - 8.0 * k1) + 4.0 * k0;
  c2 = c2 / 3.0;
  c1 = c1 * 2.0;
  c0 = c0 / 3.0;
  let Q = c2 * c2 + c0;
  let R = c2 * c2 * c2 - 3.0 * c2 * c0 + c1 * c1;
  let h = R * R - Q * Q * Q;
  if (h >= 0.0) {
    let hs = sqrt(h);
    let v = sign(R + hs) * pow(abs(R + hs), 1.0 / 3.0);
    let u = sign(R - hs) * pow(abs(R - hs), 1.0 / 3.0);
    let s = vec2f((v + u) + 4.0 * c2, (v - u) * sqrt(3.0));
    let y = sqrt(0.5 * (length(s) + s.x));
    let x = 0.5 * s.y / y;
    let r = 2.0 * c1 / (x * x + y * y);
    var t1 = x - r - k3;
    t1 = select(t1, 2.0 / t1, po < 0.0);
    var t2 = -x - r - k3;
    t2 = select(t2, 2.0 / t2, po < 0.0);
    var t = 1e20;
    if (t1 > 0.0) { t = t1; }
    if (t2 > 0.0) { t = min(t, t2); }
    return t;
  }
  let sQ = sqrt(Q);
  let w = sQ * cos(acos(-R / (sQ * Q)) / 3.0);
  let d2 = -(w + c2);
  if (d2 < 0.0) {
    return -1.0;
  }
  let d1 = sqrt(d2);
  let h1 = sqrt(w - 2.0 * c2 + c1 / d1);
  let h2 = sqrt(w - 2.0 * c2 - c1 / d1);
  var t1 = -d1 - h1 - k3;
  t1 = select(t1, 2.0 / t1, po < 0.0);
  var t2 = -d1 + h1 - k3;
  t2 = select(t2, 2.0 / t2, po < 0.0);
  var t3 = d1 - h2 - k3;
  t3 = select(t3, 2.0 / t3, po < 0.0);
  var t4 = d1 + h2 - k3;
  t4 = select(t4, 2.0 / t4, po < 0.0);
  var t = 1e20;
  if (t1 > 0.0) { t = t1; }
  if (t2 > 0.0) { t = min(t, t2); }
  if (t3 > 0.0) { t = min(t, t3); }
  if (t4 > 0.0) { t = min(t, t4); }
  return select(t, -1.0, t > 1e19);
}

fn torNormal(pos: vec3f, tor: vec2f) -> vec3f {
  return normalize(pos * (dot(pos, pos) - tor.y * tor.y - tor.x * tor.x * vec3f(1.0, 1.0, -1.0)));
}

fn intersectOrbitalTorusAnalytic(ro: vec3f, rd: vec3f) -> f32 {
  let oc = ro - uBodyCenter();
  let TORUS_UNIT = 0.001;
  let roT = orbitalTorusPos(oc) * TORUS_UNIT;
  let rdT = orbitalTorusDir(rd);
  let tor = vec2f(orbitalRingMajorRadius(), orbitalRingTubeRadius()) * TORUS_UNIT;
  let tScaled = torIntersect(roT, rdT, tor);
  let t = tScaled / TORUS_UNIT;
  if (tScaled < 0.0 || t < 0.05 || t > ORBITAL_TUBE_MAX_RANGE) {
    return -1.0;
  }
  let sd = abs(sdOrbitalTube(ro + rd * t));
  if (sd > orbitalRingTubeRadius() * 0.15) {
    return -1.0;
  }
  return t;
}

fn intersectOrbitalTorusMarch(ro: vec3f, rd: vec3f, thetaRef: f32) -> f32 {
  var t = 0.05;
  for (var i = 0; i < 12; i = i + 1) {
    let d = sdOrbitalTubeAtTheta(ro + rd * t, thetaRef);
    if (abs(d) < 0.04) {
      return t;
    }
    t = t + max(abs(d) * 0.92, 0.04);
    if (t > 50000.0) {
      return -1.0;
    }
  }
  return -1.0;
}

fn intersectOrbitalLocalCylinder(ro: vec3f, rd: vec3f, thetaRef: f32) -> f32 {
  let R = orbitalRingMajorRadius();
  let radial = vec3f(cos(thetaRef), 0.0, sin(thetaRef));
  let centerline = uBodyCenter() + radial * R;
  let delta = ro - centerline;
  let o = vec2f(dot(delta, radial), delta.y);
  let d = vec2f(dot(rd, radial), rd.y);
  let a = dot(d, d);
  if (a < 1e-6) {
    return -1.0;
  }
  let b = dot(o, d);
  let c = dot(o, o) - orbitalRingTubeRadius() * orbitalRingTubeRadius();
  let h = b * b - a * c;
  if (h < 0.0) {
    return -1.0;
  }
  let root = sqrt(h);
  let t0 = (-b - root) / a;
  let t1 = (-b + root) / a;
  let t = select(t1, t0, t0 > 0.05);
  return select(-1.0, t, t > 0.05);
}

fn intersectOrbitalTorus(ro: vec3f, rd: vec3f) -> f32 {
  let o = orbitalLocalPoint(ro);
  let d = orbitalLocalDirection(rd);
  let r = orbitalRingTubeRadius();
  var limits = vec2f(0.05, ORBITAL_TUBE_MAX_RANGE);
  if (abs(d.y) < 1e-8) {
    if (abs(o.y) > r) { return -1.0; }
  } else {
    let slab = vec2f((-r - o.y) / d.y, (r - o.y) / d.y);
    limits = vec2f(max(limits.x, min(slab.x, slab.y)), min(limits.y, max(slab.x, slab.y)));
  }
  let outer = orbitalCylinderRange(o, d, r);
  limits = vec2f(max(limits.x, outer.x), min(limits.y, outer.y));
  if (limits.x > limits.y) { return -1.0; }
  // Remove the empty centre of the annulus before solving the tube surface.
  let inner = orbitalCylinderRange(o, d, -r);
  if (inner.x <= inner.y && inner.y > limits.x && inner.x < limits.y) {
    let nearHit = orbitalIntervalHit(o, d, limits.x, min(limits.y, inner.x));
    if (nearHit > 0.0) { return nearHit; }
    return orbitalIntervalHit(o, d, max(limits.x, inner.y), limits.y);
  }
  return orbitalIntervalHit(o, d, limits.x, limits.y);
}

fn orbitalLocalDirection(v: vec3f) -> vec3f {
  let radial = normalize(u.orbitalFrame.xy);
  return vec3f(dot(v.xz, radial), v.y, dot(v.xz, vec2f(-radial.y, radial.x)));
}

fn orbitalLocalPoint(p: vec3f) -> vec3f {
  return orbitalLocalDirection(p - uCamPos()) + vec3f(u.orbitalFrame.z, u.orbitalFrame.w, 0.0);
}

fn orbitalProfile(p: vec3f) -> vec2f {
  let R = orbitalRingMajorRadius();
  let rho = length(vec2f(R + p.x, p.z));
  let radialDelta = fma(p.x, 2.0 * R + p.x, p.z * p.z) / max(rho + R, 1.0);
  return vec2f(radialDelta, p.y);
}

fn orbitalCylinderRange(o: vec3f, d: vec3f, offset: f32) -> vec2f {
  let R = orbitalRingMajorRadius();
  let a = dot(d.xz, d.xz);
  let h = o.x - offset;
  let c = fma(h, 2.0 * (R + offset) + h, o.z * o.z);
  if (a < 1e-12) {
    return select(vec2f(1.0, -1.0), vec2f(-1e20, 1e20), c <= 0.0);
  }
  let b = (R + o.x) * d.x + o.z * d.z;
  let disc = fma(-a, c, b * b);
  if (disc < 0.0) { return vec2f(1.0, -1.0); }
  let q = -b - select(-sqrt(disc), sqrt(disc), b >= 0.0);
  if (abs(q) < 1e-12) { return vec2f(0.0); }
  let t = vec2f(q / a, c / q);
  // Conservative bound: final acceptance uses the actual torus, not this cylinder.
  let pad = max(0.002, max(abs(t.x), abs(t.y)) * 2e-7) * select(1.0, -1.0, offset < 0.0);
  return vec2f(min(t.x, t.y) - pad, max(t.x, t.y) + pad);
}

fn orbitalIntervalHit(o: vec3f, d: vec3f, start: f32, end: f32) -> f32 {
  if (start > end) { return -1.0; }
  let r = orbitalRingTubeRadius();
  let iterations = i32(clamp(u.orbitalDetail.y, 1.0, 24.0));
  var lo = start;
  var hi = end;
  let atStart = length(orbitalProfile(fma(d, vec3f(start), o))) - r;
  if (abs(atStart) < 0.001) { return start; }
  if (atStart > 0.0) {
    // Find the closest point in this bounded annulus interval, then bracket entry.
    for (var i = 0; i < iterations; i++) {
      let mid = (lo + hi) * 0.5;
      let p = fma(d, vec3f(mid), o);
      let cross = orbitalProfile(p);
      let rho = length(vec2f(orbitalRingMajorRadius() + p.x, p.z));
      let slope = cross.x * dot(vec2f(orbitalRingMajorRadius() + p.x, p.z), d.xz) / max(rho, 1.0) + p.y * d.y;
      if (slope < 0.0) { lo = mid; } else { hi = mid; }
    }
    hi = (lo + hi) * 0.5;
    if (length(orbitalProfile(fma(d, vec3f(hi), o))) > r + 0.001) { return -1.0; }
    lo = start;
  }
  for (var i = 0; i < iterations; i++) {
    let mid = (lo + hi) * 0.5;
    let outside = length(orbitalProfile(fma(d, vec3f(mid), o))) > r;
    if (outside == (atStart > 0.0)) { lo = mid; } else { hi = mid; }
    if (hi - lo < max(0.001, mid * 1e-7)) { break; }
  }
  return (lo + hi) * 0.5;
}

fn intersectOrbitalTubeWalls(ro: vec3f, rd: vec3f) -> vec2f {
  let tNear = intersectOrbitalTorus(ro, rd);
  if (tNear < 0.05) {
    return vec2f(-1.0);
  }
  let ro2 = ro + rd * (tNear + 0.04);
  let t2 = intersectOrbitalTorus(ro2, rd);
  let tFar = select(-1.0, tNear + 0.04 + t2, t2 > 0.05);
  return vec2f(tNear, tFar);
}

fn orbitalTubeNormalAt(hitWorld: vec3f, rd: vec3f) -> vec3f {
  let p = orbitalLocalPoint(hitWorld);
  let profile = orbitalProfile(p);
  let localRadial = normalize(vec2f(orbitalRingMajorRadius() + p.x, p.z));
  let radial = normalize(u.orbitalFrame.xy);
  let worldRadial = radial * localRadial.x + vec2f(-radial.y, radial.x) * localRadial.y;
  var nor = normalize(vec3f(worldRadial.x * profile.x, profile.y, worldRadial.y * profile.x));
  if (dot(nor, rd) > 0.0) {
    nor = -nor;
  }
  return nor;
}

fn intersectOrbitalHoops(ro: vec3f, rd: vec3f) -> f32 {
  let o = orbitalLocalPoint(ro);
  let d = orbitalLocalDirection(rd);
  if (abs(length(orbitalProfile(o)) - orbitalRingTubeRadius()) > 300.0) {
    return -1.0;
  }
  let R = orbitalRingMajorRadius();
  var best = 1e20;
  let ribCount = i32(clamp(u.orbitalDetail.z, 0.0, 3.0));
  for (var offset = -ribCount; offset <= ribCount; offset = offset + 1) {
    let arc = f32(offset) * ORBITAL_HOOP_SPACING - u.orbitalDetail.x;
    let phi = arc / R;
    let c = cos(phi);
    let s = sin(phi);
    let halfSin = sin(phi * 0.5);
    let center = vec3f(-2.0 * R * halfSin * halfSin, 0.0, R * s);
    let delta = o - center;
    let localO = vec3f(delta.x * c + delta.z * s, delta.y, -delta.x * s + delta.z * c);
    let localD = vec3f(d.x * c + d.z * s, d.y, -d.x * s + d.z * c);
    let t = intersectOrbitalRib(localO, localD);
    if (t > 0.05 && t < best) {
      best = t;
    }
  }
  return select(best, -1.0, best > 1e19);
}

fn orbitalHoopNormalAt(hitWorld: vec3f, rd: vec3f) -> vec3f {
  let p = orbitalLocalPoint(hitWorld);
  let R = orbitalRingMajorRadius();
  let arc = u.orbitalDetail.x + atan2(p.z, R + p.x) * R;
  let phi = (floor(arc / ORBITAL_HOOP_SPACING + 0.5) * ORBITAL_HOOP_SPACING - u.orbitalDetail.x) / R;
  let axial = -(R + p.x) * sin(phi) + p.z * cos(phi);
  let basis = normalize(u.orbitalFrame.xy);
  let radial = basis * cos(phi) + vec2f(-basis.y, basis.x) * sin(phi);
  var nor = vec3f(-radial.y, 0.0, radial.x);
  if (abs(axial) < 0.149) {
    let cross = orbitalProfile(p);
    nor = normalize(vec3f(radial.x * cross.x, p.y, radial.y * cross.x));
  }
  if (dot(nor, rd) > 0.0) {
    nor = -nor;
  }
  return nor;
}

fn intersectOrbitalRib(o: vec3f, d: vec3f) -> f32 {
  // A solid annular beam: 0.30 m axial thickness, attached to the tube wall.
  let inner = orbitalRingTubeRadius() - ORBITAL_RIB_DEPTH;
  let outer = orbitalRingTubeRadius();
  var limits = vec2f(0.05001, 1e20);
  if (abs(d.z) < 1e-7) {
    if (abs(o.z) > 0.15) { return -1.0; }
  } else {
    let slab = vec2f((-0.15 - o.z) / d.z, (0.15 - o.z) / d.z);
    limits = vec2f(max(limits.x, min(slab.x, slab.y)), max(slab.x, slab.y));
  }
  let wall = orbitalRibDiskRange(o.xy, d.xy, outer);
  limits = vec2f(max(limits.x, wall.x), min(limits.y, wall.y));
  if (limits.x > limits.y) { return -1.0; }
  let hole = orbitalRibDiskRange(o.xy, d.xy, inner);
  if (hole.x <= limits.x && hole.y >= limits.x) { limits.x = hole.y; }
  if (limits.x > limits.y || limits.x >= 1e19) { return -1.0; }
  if (length(o.xy) > inner && length(o.xy) < outer && abs(o.z) < 0.15) {
    return min(limits.y, select(1e20, hole.x, hole.x > 0.05));
  }
  return limits.x;
}

fn orbitalRibDiskRange(o: vec2f, d: vec2f, r: f32) -> vec2f {
  let a = dot(d, d);
  let c = dot(o, o) - r * r;
  if (a < 1e-10) { return select(vec2f(1.0, -1.0), vec2f(-1e20, 1e20), c <= 0.0); }
  let b = dot(o, d);
  let disc = b * b - a * c;
  if (disc < 0.0) { return vec2f(1.0, -1.0); }
  let q = -b - select(-sqrt(disc), sqrt(disc), b >= 0.0);
  if (abs(q) < 1e-12) { return vec2f(0.0); }
  return vec2f(min(q / a, c / q), max(q / a, c / q));
}

fn intersectOrbitalTube(ro: vec3f, rd: vec3f) -> f32 {
  return intersectOrbitalTorus(ro, rd);
}
`;
    if (globalRelief && worldGeometry) {
      const rangeStart = source.indexOf('  let range = intersectGravityBodyShellRange(ro, rd, uGravityBodyRadius());', source.indexOf('fn intersectGravityBodyHit('));
      const rangeEnd = source.indexOf('  let terrainMinT = terrainExplicitRayMinT(ro);', rangeStart);
      if (rangeStart < 0 || rangeEnd < rangeStart) throw Error('Global relief integration anchor');
      const sphere = source.slice(rangeStart, rangeEnd).replace('var sphereT = -1.0;', '');
      source = source.slice(0, rangeStart) + `
  var sphereT = -1.0;
  var globalNormal = vec3f(0.0);
  let usesGlobalRelief = globalReliefEnabled();
  if (usesGlobalRelief) {
    let relief = intersectGlobalRelief(ro, rd, 0.01, 1.0e12);
    if (relief.x > 0.01 && !gravityBodySphereRootMasked(ro, rd, relief.x)) {
      sphereT = relief.x;
      globalNormal = relief.yzw;
    }
  } else {
${sphere}
  }
` + source.slice(rangeEnd);
      const begin = source.indexOf('fn intersectGravityBodyHit('), end = source.indexOf('fn intersectGravityBody(', begin);
      const body = source.slice(begin, end).replace('var isTerrain = 0.0;', 'var isTerrain = select(0.0, 1.0, usesGlobalRelief);')
        .replace('var n = vec3f(0.0);', 'var n = globalNormal;');
      source = source.slice(0, begin) + body + source.slice(end);
      // Visibility/atmosphere queries need the same nearest root and masking,
      // but not the four extra height samples used to reconstruct its normal.
      const distanceBody = body.replace('fn intersectGravityBodyHit(', 'fn intersectGravityBodyDistanceHit(')
        .replace('let relief = intersectGlobalRelief(ro, rd, 0.01, 1.0e12);',
          'let relief = vec4f(intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12), vec3f(0.0));');
      if (distanceBody === body || distanceBody.includes('let relief = intersectGlobalRelief('))
        throw Error('Global relief distance integration anchor');
      const distanceAnchor = 'fn intersectGravityBody(ro: vec3f, rd: vec3f) -> f32 {\n  return intersectGravityBodyHit(ro, rd).t;\n}';
      if (!source.includes(distanceAnchor)) throw Error('Gravity body distance wrapper anchor');
      source = source.replace(distanceAnchor,
        distanceBody + 'fn intersectGravityBody(ro: vec3f, rd: vec3f) -> f32 {\n  return intersectGravityBodyDistanceHit(ro, rd).t;\n}');
      source = window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL() + source;
    }
    if(worldGeometry)return source;
    // Mirror existing constant-radius early returns before dependency pruning.
    let local=source;
    for(const [name,next,guard,result] of [
      ['intersectGravityBodyHit','intersectGravityBody','  if (uGravityBodyRadius() < 0.5) { return out; }','  return out;'],
      ['heightAboveGravityBody','intersectPlane','  if (uGravityBodyRadius() < 0.5) { return pos.y; }','  return pos.y;'],
    ]){
      const start=local.indexOf('fn '+name+'('),at=local.indexOf(guard,start);
      const footer='\n}\n\nfn '+next+'(',end=local.indexOf(footer,start);
      if(start<0||at<0||end<0||at>=end||local.indexOf(guard,at+guard.length)>=0
        ||local.slice(start,end).match(/\bfn\s+/g)?.length!==1)
        throw Error('Absent-world intersection guard changed: '+name);
      local=local.slice(0,at)+result+local.slice(end);
    }
    return local;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayIntersectionsWGSL });
})();
