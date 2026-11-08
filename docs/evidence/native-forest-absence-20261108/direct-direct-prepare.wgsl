struct DirectCompactPixel {
  color: vec3f,
  solarVisibility: f32,
}

struct GlassTileParams { origin: vec2u, extent: vec2u, }
@group(2) @binding(1) var<uniform> glassTile: GlassTileParams;

fn glassTilePixel(gid: vec3u) -> vec2i {
  if (gid.x >= glassTile.extent.x || gid.y >= glassTile.extent.y) { return vec2i(-1, -1); }
  return proPixelCoord(vec3u(gid.xy + glassTile.origin, 0u));
}

fn glassTileRecordIndex(gid: vec3u) -> u32 {
  return gid.y * glassTile.extent.x + gid.x;
}


// Relative engine radiometry: retain the existing unit-albedo Lambertian
// reference. Irradiance E = pi * L at normal incidence; phases use E, not L.
const SOLAR_DIFFUSE_PER_UNIT: f32 = 0.06;
const SOLAR_IRRADIANCE_PER_UNIT: f32 = SOLAR_DIFFUSE_PER_UNIT * 3.141592653589793;

fn solarIrradiance(intensity: f32) -> f32 {
  return max(intensity, 0.0) * SOLAR_IRRADIANCE_PER_UNIT;
}

const BODY_ATMOSPHERE_THICKNESS = 100000.0;
const BODY_ATMOSPHERE_SCALE_HEIGHT = 8500.0;
const CLOUD_LAYER_BOTTOM = 1800.0;
const CLOUD_LAYER_TOP = 12000.0;
const SURFACE_RAY_BIAS = 2.0;

struct FrameUniforms {
  resolutionEyeTime: vec4f,
  camPosFov: vec4f,
  camAnglesApertureFocus: vec4f,
  flags0: vec4f,
  flags1: vec4f,
  flags2: vec4f,
  params0: vec4f,
  lightColor: vec4f,
  playerLightPosIntensity: vec4f,
  playerLightColor: vec4f,
  sunDirIntensity: vec4f,
  atmosphereParams: vec4f,
  atmosphereColor: vec4f,
  renderParams: vec4f,
  bodyCenterRadius: vec4f,
  renderOriginPad: vec4f,
  cloudLayer: vec4f,
  terrainTile: vec4f,
  cameraForward: vec4f,
  cameraRight: vec4f,
  cameraUp: vec4f,
  characterShadow: vec4f,
  characterParams: vec4f,
  playerLightBeam: vec4f,
  labMaterialParams: vec4f,
  orbitalFrame: vec4f, // radial X/Z, camera distance from centerline, camera body Y
  orbitalDetail: vec4f, // xyz = arc/iterations/ribs; w = integer coverageSampleIndex 0..4
  // Previous presented camera relative to CURRENT render origin (see docs/motion-vector-contract.md).
  prevCamPosFov: vec4f,
  prevCamForward: vec4f, // xyz basis, w = correspondence valid
  prevCamRight: vec4f,   // xyz basis, w = rayYSign for motion UV (-1 browser, +1 native)
  prevCamUp: vec4f,
};

struct LineLightPrim {
  p0Radius: vec4f,
  p1Emission: vec4f,
  colorPad: vec4f,
};

struct Sphere {
  centerRadius: vec4f,
  colorReflectivity: vec4f,
  roughnessEmission: vec4f,
  // Previous PRESENTED center relative to the CURRENT render origin.
  prevCenterPad: vec4f,
};

struct BoxPrim {
  centerHalfX: vec4f,
  axisXHalfY: vec4f,
  axisYHalfZ: vec4f,
  axisZReflectivity: vec4f,
  colorRoughness: vec4f,
  matTypePad: vec4f,
};

struct Hit {
  t: f32,
  normal: vec3f,
  color: vec3f,
  reflectivity: f32,
  roughness: f32,
  emission: f32,
  isGravityBody: f32,
  isCharacter: f32,
  isRing: f32,
  isWater: f32,
  uv: vec2f,
  // Authoritative sphere slot; -1 = non-sphere (never approximate by surface distance).
  sphereId: f32,
};

struct FragmentOutput {
  @location(0) color: vec4f,
  @location(1) focus: vec4f,
};

@group(0) @binding(0) var<uniform> u: FrameUniforms;
@group(0) @binding(1) var<storage, read> spheres: array<Sphere, 32>;
@group(0) @binding(2) var groundSampler: sampler;
@group(0) @binding(3) var groundTexture: texture_2d<f32>;
@group(0) @binding(4) var nightTexture: texture_2d<f32>;
@group(0) @binding(5) var terrainTexture: texture_2d<f32>;
@group(0) @binding(6) var<storage, read> boxes: array<BoxPrim>;
@group(0) @binding(7) var<storage, read> characterTris: array<f32>;
@group(0) @binding(8) var characterColorMap: texture_2d<f32>;
@group(0) @binding(9) var characterNormalMap: texture_2d<f32>;
@group(0) @binding(10) var characterMetallicMap: texture_2d<f32>;
@group(0) @binding(11) var characterRoughnessMap: texture_2d<f32>;
@group(0) @binding(12) var<storage, read> lineLights: array<LineLightPrim>;
@group(0) @binding(13) var labFloorTexture: texture_2d<f32>;
@group(0) @binding(14) var labWallTexture: texture_2d<f32>;
@group(0) @binding(15) var labCeilingTexture: texture_2d<f32>;
// Terrain heightfield packet (EngineTerrainGpuPacket): header + Y grid. Disabled header => no behavior change.
@group(0) @binding(16) var<storage, read> terrainPatch: array<f32>;
// Water-surface packet (EngineWaterGpuPacket): fixed 32-float header. Disabled => no water behavior.
@group(0) @binding(17) var<storage, read> waterSurface: array<f32>;

// Stable ABI slots — keep in sync with engine/terrain/gpu-packet.js / docs/terrain-gpu-contract.md
const TERRAIN_GPU_VERSION: f32 = 1.0;
const TERRAIN_HDR_VERSION: i32 = 0;
const TERRAIN_HDR_ENABLED: i32 = 1;
const TERRAIN_HDR_CELLS: i32 = 2;
const TERRAIN_HDR_SPACING: i32 = 3;
const TERRAIN_HDR_MIN_X: i32 = 4;
const TERRAIN_HDR_MAX_X: i32 = 5;
const TERRAIN_HDR_MIN_Z: i32 = 6;
const TERRAIN_HDR_MAX_Z: i32 = 7;
const TERRAIN_HDR_MIN_Y: i32 = 8;
const TERRAIN_HDR_MAX_Y: i32 = 9;
const TERRAIN_HDR_ORIGIN_X: i32 = 10;
const TERRAIN_HDR_ORIGIN_Y: i32 = 11;
const TERRAIN_HDR_ORIGIN_Z: i32 = 12;
const TERRAIN_HDR_EAST_X: i32 = 13;
const TERRAIN_HDR_EAST_Y: i32 = 14;
const TERRAIN_HDR_EAST_Z: i32 = 15;
const TERRAIN_HDR_UP_X: i32 = 16;
const TERRAIN_HDR_UP_Y: i32 = 17;
const TERRAIN_HDR_UP_Z: i32 = 18;
const TERRAIN_HDR_SOUTH_X: i32 = 19;
const TERRAIN_HDR_SOUTH_Y: i32 = 20;
const TERRAIN_HDR_SOUTH_Z: i32 = 21;
const TERRAIN_HEADER_FLOATS: i32 = 32;
const TERRAIN_MAX_CELLS: i32 = 512;


fn coverageSampleFramebufferOffset(encodedIndex: f32) -> vec2f {
  // Integer index, not a packed vec2: 0 = center, 1..4 = symmetric framebuffer offsets.
  // Invalid encodings stay at the pixel center and never index the table out of range.
  let index = i32(round(encodedIndex));
  if (abs(encodedIndex - f32(index)) > 1.0e-4 || index <= 0 || index > 4) {
    return vec2f(0.0);
  }
  let offsets = array<vec2f, 4>(
    vec2f(-0.25, -0.25),
    vec2f(0.25, -0.25),
    vec2f(-0.25, 0.25),
    vec2f(0.25, 0.25)
  );
  return offsets[index - 1];
}










fn sphereCount() -> i32 { return i32(u.params0.w + 0.5); }
fn boxCount() -> i32 { return i32(u.lightColor.w + 0.5); }

fn uResolution() -> vec2f { return u.resolutionEyeTime.xy; }
fn uEyeOffsetX() -> f32 { return u.resolutionEyeTime.z; }
fn uTime() -> f32 { return u.resolutionEyeTime.w; }
fn uCamPos() -> vec3f { return u.camPosFov.xyz; }
fn uBodyCenter() -> vec3f { return u.bodyCenterRadius.xyz; }
fn uCameraHeight() -> f32 { return u.bodyCenterRadius.w; }
fn uGravityBodyRadius() -> f32 { return u.characterParams.y; }



fn uRenderOrigin() -> vec3f { return u.renderOriginPad.xyz; }


fn uFov() -> f32 { return u.camPosFov.w; }


fn uAperture() -> f32 { return u.camAnglesApertureFocus.z; }
fn uFocusDist() -> f32 { return u.camAnglesApertureFocus.w; }

fn uGlowStrength() -> f32 { return u.params0.z; }


fn uSkyRotation() -> f32 { return u.playerLightColor.w; }
fn uCamForward() -> vec3f { return normalize(u.cameraForward.xyz); }
fn uCamRight() -> vec3f { return normalize(u.cameraRight.xyz); }
fn uCamUp() -> vec3f { return normalize(u.cameraUp.xyz); }







// Shared by active Standard and Pro. Packed character weight is quantized in Pro.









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




fn terrainPatchUp() -> vec3f {
  return terrainPatchUpAt(0);
}



fn sceneToTerrainLocal(pos: vec3f) -> vec3f {
  return sceneToTerrainLocalAt(0, pos);
}





fn terrainInsideFootprintXZ(local: vec3f) -> bool {
  return terrainInsideFootprintXZAt(0, local);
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







const ORBITAL_RIB_DEPTH: f32 = 0.32;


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











const HOOP_GLOW_EXPAND_START: f32 = 3000.0;
const HOOP_GLOW_EXPAND_FULL: f32 = 80000.0;
const HOOP_IMPOSTOR_MIN_DIST: f32 = 2000.0;



































fn orbitalRingSkyGlow(rd: vec3f, camPos: vec3f) -> vec3f {
  return vec3f(0.0);
}





























































// height and analytical X/Z derivatives, all in the local-meter frame.



// Pro raster characters replace transport radiance after the direct/effect passes.
// Their camera leg is still unattenuated; ordinary scene pixels already own it.


// Positive ray floor for interface hits. Rejects behind-origin roots while
// accepting millimeter camera crossings that the old 2mm gate missed.


// Checked root query: HIT/MISS/EXHAUSTED/INVALID. Exhaustion is not a miss.

const WATER_SURFACE_HIT: u32 = 1u;
const WATER_SURFACE_MISS: u32 = 2u;
const WATER_SURFACE_EXHAUSTED: u32 = 3u;
const WATER_SURFACE_INVALID: u32 = 4u;
struct WaterSurfaceQuery {
  status: u32,
  hit: vec4f,
  unresolved: vec2f,
}






// Conservative derivative bound prevents stepping over a surface crossing.
// Taylor curvature bounds accelerate grazing rays without stepping over a root.

// Compatibility: hit vec4 on HIT, otherwise the historical -1 miss sentinel.





// Effects alpha is half precision: store log-distance, never raw orbital meters.
// Legacy path metadata only: atmospheric integration must read full-precision hit0.




fn unpackHitFlags(flags: f32) -> vec4f {
  let f = flags + 0.01;
  return vec4f(
    select(0.0, 1.0, f32(i32(f) % 2) == 1),
    select(0.0, 1.0, f32(i32(f) / 2) % 2 == 1),
    select(0.0, 1.0, f32(i32(f) / 4) % 2 == 1),
    select(0.0, 1.0, f32(i32(f) / 8) % 2 == 1)
  );
}

fn proPixelCoord(gid: vec3u) -> vec2i {
  // gid is local to the active view rectangle (dispatch sized to view W/H).
  // Reject partial-workgroup threads; u32(-1) fails existing dims early-outs.
  let local = vec2i(i32(gid.x), i32(gid.y));
  if (u32(local.x) >= u32(uResolution().x) || u32(local.y) >= u32(uResolution().y)) {
    return vec2i(-1, -1);
  }
  // Shared-target pixel. Native mono keeps uEyeOffsetX()==0.
  return local + vec2i(i32(uEyeOffsetX()), 0);
}

fn proScreenUv(pixel: vec2i, dims: vec2u) -> vec2f {
  var frag = vec2f(f32(pixel.x) + 0.5, f32(pixel.y) + 0.5);
  frag.x = frag.x - uEyeOffsetX();
  var baseUv = (frag - 0.5 * uResolution()) / uResolution().y;
  baseUv.y = -baseUv.y;
  let coverage = coverageSampleFramebufferOffset(u.orbitalDetail.w);
  if (u.orbitalDetail.w != 0.0) {
    let resY = uResolution().y;
    baseUv.x = baseUv.x + coverage.x / resY;
    // Native strips the canvas Y flip above; this is framebuffer sample dy.
    baseUv.y = baseUv.y + coverage.y * u.prevCamRight.w / resY;
  }
  return baseUv;
}



fn proCameraRay(baseUv: vec2f, lensDisk: vec2f, dofOn: f32) -> vec3f {
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let fovScale = tan(radians(uFov()) * 0.5);
  let rdIdeal = normalize(forward + baseUv.x * fovScale * right + baseUv.y * fovScale * up);
  var camPos = uCamPos();
  var rd = rdIdeal;
  if (dofOn > 0.5 && uAperture() > 0.0001) {
    let lensRadius = uAperture() * 0.5;
    let lensOffset = (right * lensDisk.x + up * lensDisk.y) * lensRadius;
    camPos = uCamPos() + lensOffset;
    let focusPoint = uCamPos() + rdIdeal * uFocusDist();
    rd = normalize(focusPoint - camPos);
  }
  return rd;
}




@group(1) @binding(0) var gbufHit0: texture_storage_2d<rgba32float, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<rgba16float, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<rgba16float, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<rgba16float, read>;
@group(1) @binding(4) var litColor: texture_storage_2d<rgba16float, write>;


fn proRasterRigidFlag(flags: f32) -> bool {
  return (i32(flags + 0.01) & 64) != 0;
}
fn loadPrimaryHit(pixel: vec2i) -> Hit {
  let h0 = textureLoad(gbufHit0, pixel);
  let h1 = textureLoad(gbufHit1, pixel);
  let h2 = textureLoad(gbufHit2, pixel);
  let h3 = textureLoad(gbufHit3, pixel);
  let flags = unpackHitFlags(h2.b);
  let rigid = proRasterRigidFlag(h2.b);
  return Hit(
    h0.w,
    h0.xyz,
    select(h1.xyz, vec3f(1.0), rigid),
    select(h1.w, 0.04, rigid),
    select(select(h2.r, 1.0, flags.y > 0.5), clamp(-h2.a - 2.0, 0.04, 1.0), rigid),
    select(select(h2.g, 0.0, flags.y > 0.5), 0.0, rigid),
    flags.x,
    flags.y,
    flags.z,
    flags.w,
    select(h3.xy, vec2f(0.0), rigid),
    select(h2.a, -1.0, rigid)
  );
}
















// Clip emitter parameter t against h0 + t * dh >= 0.


// Exact blocked interval of a zero-width segment emitter. The three cone
// planes bound the projected triangle; the fourth rejects emitters before it.






// Conservative emitter-space projection of an AABB. A branch can be skipped
// only when this entire range is already covered by actual triangle intervals.






// Integrates the blocked part of the existing inverse-square line irradiance.
// This is a center-line emitter, not a finite-radius cylinder area integral.
const CHARACTER_LINE_COVERAGE_CULL = true;


// Not wired into scene lighting yet: full-mesh probe passes, but per-pixel cost
// exceeds the real-time budget. See docs/platform-parity-goal.md before enabling.


// Stackless preorder nodes: lo.xyz, escape, hi.xyz, triangle (-1 for internal).
// Bounds and triangle vertices are in the same camera-relative space as rays.















fn atmosphereDensity(pos: vec3f, scaleHeight: f32) -> f32 {
  let h = max(heightAboveGravityBody(pos), 0.0);
  return exp(-h / scaleHeight);
}

fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32 {
  let up = normalize(pos - uBodyCenter());
  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);
  if (blocked > 0.0) {
    return -1.0;
  }
  let range = intersectGravityBodyShellRange(pos, sunDir, atmosphereRadius);
  if (range.y <= 0.0) {
    return 0.0;
  }
  let rayLen = max(range.y, 0.0);
  let stepLen = rayLen / 4.0;
  var od = 0.0;
  for (var i = 0; i < 4; i = i + 1) {
    let fi = (f32(i) + 0.5) / 4.0;
    let samplePos = pos + sunDir * rayLen * fi;
    od = od + atmosphereDensity(samplePos, scaleHeight) * stepLen;
  }
  return od;
}

fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool) -> vec4f {
  if (u.atmosphereParams.z < 0.5) {
    return vec4f(0.0);
  }
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let atmosphereThickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let atmosphereRadius = uGravityBodyRadius() + atmosphereThickness;
  let scaleHeight = BODY_ATMOSPHERE_SCALE_HEIGHT;
  let range = intersectGravityBodyShellRange(uCamPos(), rd, atmosphereRadius);
  let pathStart = max(range.x, 0.0);
  var pathEnd = range.y;
  if (maxDist > 0.0) {
    pathEnd = min(pathEnd, maxDist);
  }
  if (pathEnd <= pathStart) { return vec4f(0.0); }
  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }
  let path = max(pathEnd - pathStart, 0.0);
  if (path <= 0.0001) {
    return vec4f(0.0);
  }

  let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
  let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
  let extinction = betaR + betaM;
  let mu = clamp(dot(rd, sunDir), -1.0, 1.0);
  let phaseR = 0.0596831 * (1.0 + mu * mu);
  let g = 0.76;
  let phaseM = 0.0795775 * ((1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * mu, 0.001), 1.5));

  let stepLen = path / 12.0;
  var transView = vec3f(1.0);
  var scatter = vec3f(0.0);
  for (var i = 0; i < 12; i = i + 1) {
    let fi = (f32(i) + 0.5) / 12.0;
    let samplePos = uCamPos() + rd * (pathStart + path * fi);
    let density = atmosphereDensity(samplePos, scaleHeight);
    let segmentTransmittance = exp(-extinction * density * stepLen);
    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
    if (odSun >= 0.0) {
      let transSun = exp(-extinction * odSun);
      let scatterCoeff = betaR * phaseR + betaM * phaseM;
      // Exact constant-source integration within this density sample. This
      // avoids left-endpoint over-scattering on optically thick segments.
      let segmentScatter = scatterCoeff / max(extinction, vec3f(1.0e-12)) * (vec3f(1.0) - segmentTransmittance);
      scatter = scatter + transView * transSun * segmentScatter * solarIrradiance(u.sunDirIntensity.w);
    }
    transView = transView * segmentTransmittance;
  }
  let alpha = 1.0 - clamp(dot(transView, vec3f(0.299, 0.587, 0.114)), 0.0, 1.0);
  return vec4f(scatter, alpha);
}






fn cloudHash(p: vec3f) -> f32 {
  return fract(sin(dot(p, vec3f(17.17, 113.91, 271.43))) * 43758.5453);
}

fn cloudNoise(p: vec3f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec3f(3.0) - 2.0 * f);
  let n000 = cloudHash(i + vec3f(0.0, 0.0, 0.0));
  let n100 = cloudHash(i + vec3f(1.0, 0.0, 0.0));
  let n010 = cloudHash(i + vec3f(0.0, 1.0, 0.0));
  let n110 = cloudHash(i + vec3f(1.0, 1.0, 0.0));
  let n001 = cloudHash(i + vec3f(0.0, 0.0, 1.0));
  let n101 = cloudHash(i + vec3f(1.0, 0.0, 1.0));
  let n011 = cloudHash(i + vec3f(0.0, 1.0, 1.0));
  let n111 = cloudHash(i + vec3f(1.0, 1.0, 1.0));
  let nx00 = mix(n000, n100, f.x);
  let nx10 = mix(n010, n110, f.x);
  let nx01 = mix(n001, n101, f.x);
  let nx11 = mix(n011, n111, f.x);
  let nxy0 = mix(nx00, nx10, f.y);
  let nxy1 = mix(nx01, nx11, f.y);
  return mix(nxy0, nxy1, f.z);
}

fn cloudFbm(pIn: vec3f) -> f32 {
  var p = pIn;
  var v = 0.0;
  var amp = 0.55;
  for (var i = 0; i < 4; i = i + 1) {
    v = v + cloudNoise(p) * amp;
    p = p * 2.03 + vec3f(17.2, 9.4, 5.7);
    amp = amp * 0.52;
  }
  return v;
}

fn cloudDensityAt(pos: vec3f) -> f32 {
  if (u.cloudLayer.x < 0.5 || u.cloudLayer.w <= 0.0001) {
    return 0.0;
  }
  let up = normalize(pos - uBodyCenter());
  let h = heightAboveGravityBody(pos);
  let cloudBottom = u.cloudLayer.y;
  let cloudTop = max(u.cloudLayer.z, cloudBottom + 250.0);
  let heightMask = smoothstep(cloudBottom, cloudBottom + 1800.0, h) *
    (1.0 - smoothstep(cloudTop - 3200.0, cloudTop, h));
  if (heightMask <= 0.0) {
    return 0.0;
  }
  let worldPos = pos + uRenderOrigin();
  let wind = vec3f(uTime() * 0.0016, 0.0, -uTime() * 0.0009);
  let pLarge = up * 3.6 + wind;
  let pDetail = worldPos * 0.00016 + wind * 5.0;
  let coverage = cloudFbm(pLarge);
  let detail = cloudFbm(pDetail);
  let cells = smoothstep(0.72, 0.90, coverage);
  let edge = smoothstep(0.50, 0.88, detail);
  let wisps = smoothstep(0.84, 0.96, cloudFbm(up * 8.0 + wind * 1.7));
  let body = cells * mix(0.52, 0.88, edge);
  return clamp((body + wisps * 0.025) * heightMask * u.cloudLayer.w, 0.0, 1.0);
}

fn cloudOpticalDepth(pos: vec3f, dir: vec3f, maxDist: f32) -> f32 {
  if (u.cloudLayer.x < 0.5 || u.cloudLayer.w <= 0.0001) {
    return 0.0;
  }
  let cloudTop = max(u.cloudLayer.z, u.cloudLayer.y + 250.0);
  let outerRadius = uGravityBodyRadius() + cloudTop;
  let range = intersectGravityBodyShellRange(pos, dir, outerRadius);
  if (range.y <= 0.0) {
    return 0.0;
  }
  let pathStart = max(range.x, 0.0);
  var pathEnd = range.y;
  if (maxDist > 0.0) {
    pathEnd = min(pathEnd, maxDist);
  }
  let bodyHit = intersectGravityBody(pos + normalize(pos - uBodyCenter()) * SURFACE_RAY_BIAS, dir);
  if (bodyHit > 0.0) {
    pathEnd = min(pathEnd, bodyHit);
  }
  let path = max(pathEnd - pathStart, 0.0);
  if (path <= 0.0) {
    return 0.0;
  }
  let stepLen = path;
  var od = 0.0;
  od = od + cloudDensityAt(pos + dir * (pathStart + path * 0.5)) * stepLen;
  return od;
}

fn integrateClouds(rd: vec3f, maxDist: f32) -> vec4f {
  if (u.atmosphereParams.z < 0.5) {
    return vec4f(0.0);
  }
  if (u.cloudLayer.x < 0.5 || u.cloudLayer.w <= 0.0001) {
    return vec4f(0.0);
  }
  let camHeight = max(heightAboveGravityBody(uCamPos()), 0.0);
  let cloudBottom = u.cloudLayer.y;
  let cloudTop = max(u.cloudLayer.z, cloudBottom + 250.0);
  if (maxDist > 0.0 && camHeight < cloudBottom && maxDist < (cloudBottom - camHeight) * 0.75) {
    return vec4f(0.0);
  }
  let outerRadius = uGravityBodyRadius() + cloudTop;
  let range = intersectGravityBodyShellRange(uCamPos(), rd, outerRadius);
  if (range.y <= 0.0) {
    return vec4f(0.0);
  }
  let localUp = normalize(uCamPos() - uBodyCenter());
  let pathStart = max(range.x, 0.0);
  var pathEnd = range.y;
  if (maxDist > 0.0) {
    pathEnd = min(pathEnd, maxDist);
  }
  let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
  if (bodyHit > 0.0) {
    pathEnd = min(pathEnd, bodyHit);
  }
  let path = max(pathEnd - pathStart, 0.0);
  if (path <= 0.0001) {
    return vec4f(0.0);
  }

  let sunDir = normalize(u.sunDirIntensity.xyz);
  let stepLen = path / 3.0;
  var trans = 1.0;
  var scatter = vec3f(0.0);
  for (var i = 0; i < 3; i = i + 1) {
    let fi = (f32(i) + 0.5) / 3.0;
    let samplePos = uCamPos() + rd * (pathStart + path * fi);
    let density = cloudDensityAt(samplePos);
    if (density > 0.001) {
      let up = normalize(samplePos - uBodyCenter());
      let sunOd = opticalDepthToSun(samplePos + up * 4.0, sunDir, uGravityBodyRadius() + BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, BODY_ATMOSPHERE_SCALE_HEIGHT);
      var sunVisible = 1.0;
      if (sunOd < 0.0) {
        sunVisible = 0.0;
      }
      let sunTrans = sunVisible * exp(-cloudOpticalDepth(samplePos + up * 6.0, sunDir, -1.0) * 0.00008);
      let mu = clamp(dot(rd, sunDir), -1.0, 1.0);
      let forwardScatter = pow(max(mu, 0.0), 10.0) * 2.4 + 0.55;
      let dayLight = max(dot(up, sunDir), 0.0) * sunTrans;
      let dayCol = vec3f(1.0, 0.965, 0.90) * dayLight * forwardScatter * u.sunDirIntensity.w * 0.40;
      let ambientCol = vec3f(0.62, 0.69, 0.76) * (0.45 + 0.55 * max(dot(up, sunDir), 0.0));
      var cloudCol = mix(ambientCol * 0.70, ambientCol + dayCol, sunVisible);
      var sampleAlpha = 1.0 - exp(-density * stepLen * 0.000018);
      let daylightGuard = smoothstep(0.02, 0.18, max(dot(up, sunDir), 0.0) * sunVisible);
      cloudCol = max(cloudCol, vec3f(0.42, 0.48, 0.55) * daylightGuard);
      sampleAlpha = sampleAlpha * mix(0.42, 1.0, daylightGuard);
      scatter = scatter + trans * cloudCol * sampleAlpha;
      trans = trans * (1.0 - sampleAlpha);
      if (trans < 0.015) {
        break;
      }
    }
  }
  return vec4f(scatter, 1.0 - trans);
}


fn starHash(p: vec3f) -> f32 {
  return fract(sin(dot(p, vec3f(127.1, 311.7, 74.7))) * 43758.5453123);
}

fn rotateY(v: vec3f, a: f32) -> vec3f {
  let c = cos(a);
  let s = sin(a);
  return vec3f(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

fn getStarField(rd: vec3f) -> vec3f {
  let lon = atan2(rd.z, rd.x);
  let lat = asin(clamp(rd.y, -1.0, 1.0));
  let uv = vec2f(lon * 54.0, lat * 108.0);
  let baseCell = floor(uv);
  let f = fract(uv);
  var stars = vec3f(0.0);
  for (var y = -1; y <= 1; y = y + 1) {
    for (var x = -1; x <= 1; x = x + 1) {
      let cell = baseCell + vec2f(f32(x), f32(y));
      let rnd = starHash(vec3f(cell, 3.1));
      let p = vec2f(
        starHash(vec3f(cell, 11.3)),
        starHash(vec3f(cell, 27.7))
      );
      let d = vec2f(f32(x), f32(y)) + p - f;
      let small = step(0.976, rnd) * smoothstep(0.105, 0.0, length(d));
      let big = step(0.996, rnd) * smoothstep(0.205, 0.0, length(d));
      let tint = mix(vec3f(0.75, 0.86, 1.0), vec3f(1.0, 0.78, 0.42), starHash(vec3f(cell, 9.7)));
      stars = stars + tint * (small * 0.72 + big * 1.95);
    }
  }
  return stars;
}

fn sunVisibilityFromCamera(sunDir: vec3f) -> f32 {
  let toBodyCenter = uBodyCenter() - uCamPos();
  let distToBodyCenter = length(toBodyCenter);
  if (distToBodyCenter <= uGravityBodyRadius() * 0.25) {
    return 1.0;
  }
  let bodyDir = toBodyCenter / distToBodyCenter;
  let bodyAngularRadius = asin(clamp(uGravityBodyRadius() / distToBodyCenter, 0.0, 0.9999));
  let sunBodyAngle = acos(clamp(dot(sunDir, bodyDir), -1.0, 1.0));
  let softSunRadius = max(u.atmosphereParams.y * 1.35, 0.001);
  return smoothstep(bodyAngularRadius - softSunRadius, bodyAngularRadius + softSunRadius, sunBodyAngle);
}

fn sunVisibilityFromScene(sunDir: vec3f) -> f32 {
  var visibility = 1.0;
  for (var i = 0; i < boxCount(); i = i + 1) {
    if (intersectBoxDistance(uCamPos(), sunDir, boxes[i]) > 0.0) {
      return 0.0;
    }
  }
  let sunRadius = max(u.atmosphereParams.y, 0.0005);
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let toSphere = s.centerRadius.xyz - uCamPos();
    let dist = length(toSphere);
    let radius = s.centerRadius.w;
    if (dist <= radius * 1.02) {
      continue;
    }
    let sphereDir = toSphere / dist;
    let facing = dot(sphereDir, sunDir);
    if (facing <= 0.0) {
      continue;
    }
    let sphereRadius = asin(clamp(radius / dist, 0.0, 0.999));
    let separation = acos(clamp(facing, -1.0, 1.0));
    let clear = smoothstep(sphereRadius - sunRadius, sphereRadius + sunRadius, separation);
    visibility = visibility * clear;
  }
  return visibility;
}

fn sunInCameraFrame(sunDir: vec3f) -> f32 {
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let sunForward = dot(sunDir, forward);
  if (sunForward <= 0.0) {
    return 0.0;
  }
  let fovScale = tan(radians(uFov()) * 0.5);
  let sunUv = vec2f(dot(sunDir, right), dot(sunDir, up)) / max(sunForward * fovScale, 0.001);
  let aspectHalf = 0.5 * uResolution().x / max(uResolution().y, 1.0);
  let diskPad = max(u.atmosphereParams.y / max(fovScale, 0.001), 0.002);
  let insideX = 1.0 - smoothstep(aspectHalf + diskPad, aspectHalf + diskPad * 3.0, abs(sunUv.x));
  let insideY = 1.0 - smoothstep(0.5 + diskPad, 0.5 + diskPad * 3.0, abs(sunUv.y));
  return insideX * insideY;
}











fn getPrimarySkyColorFromProMiss(rd: vec3f) -> vec3f {
  let allowClouds = 1.0;
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  var bodyBlockRay = -1.0;
  if (uGravityBodyRadius() <= 1.0) {
    bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
  }
  let skyVisible = select(1.0, 0.0, bodyBlockRay > 0.0);
  let sunMuSigned = dot(rd, sunDir);
  let sunVisible = sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir) * skyVisible;
  let cameraSunFade = 1.0 - sunVisible * 0.55;
  let stars = getStarField(rotateY(rd, uSkyRotation())) * skyVisible * cameraSunFade;
  let atmosphereThicknessForGlow = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let camHeight = max(heightAboveGravityBody(uCamPos()), 0.0);
  var cameraInAtmosphere = 0.0;
  if (u.atmosphereParams.z > 0.5) {
    cameraInAtmosphere = 1.0 - smoothstep(atmosphereThicknessForGlow * 0.85, atmosphereThicknessForGlow * 1.25, camHeight);
  }
  let atmosphereRadiusForSun = uGravityBodyRadius() + atmosphereThicknessForGlow;
  let scaleHeightForSun = BODY_ATMOSPHERE_SCALE_HEIGHT;
  var sunViewTransmittance = vec3f(1.0);
  if (u.atmosphereParams.z > 0.5) {
    let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);
    let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
    let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
    if (sunViewOd < 0.0) {
      sunViewTransmittance = vec3f(0.0);
    } else {
      sunViewTransmittance = exp(-(betaR + betaM * 0.35) * sunViewOd);
    }
  }
  let sunViewLuma = dot(sunViewTransmittance, vec3f(0.299, 0.587, 0.114));
  var disk = 0.0;
  if (u.atmosphereParams.x > 0.5 && sunVisible > 0.001) {
    let c0 = cos(max(u.atmosphereParams.y * 2.0, 0.001));
    let c1 = cos(max(u.atmosphereParams.y, 0.0005));
    disk = smoothstep(c0, c1, sunMuSigned) * sunVisible;
  }
  let sunAngle = acos(clamp(sunMuSigned, -1.0, 1.0));
  let sunAir = 1.0 / max(dot(sunDir, localUp) + 0.12, 0.08);
  let airGlowAttenuation = 1.0 / (1.0 + u.atmosphereParams.w * u.atmosphereColor.x * sunAir * 0.85);
  let apertureGlow = clamp(0.40 + uAperture() * 2.20, 0.40, 1.35);
  let glowSetting = clamp(0.28 + uGlowStrength() * 1.45, 0.28, 1.45);
  let frameGlow = sunInCameraFrame(sunDir);
  let visibilityGlow = pow(clamp(sunVisible * frameGlow, 0.0, 1.0), 0.90);
  let glareRadius = max(u.atmosphereParams.y * mix(18.0, 56.0, apertureGlow), 0.032);
  let core = exp(-pow(sunAngle / max(glareRadius * 0.50, 0.001), 2.0)) * 3.20;
  let veil = exp(-pow(sunAngle / max(glareRadius * 1.25, 0.001), 1.45)) * 1.10;
  let skirt = exp(-pow(sunAngle / max(glareRadius * 3.20, 0.001), 1.14)) * 0.18;
  let sunGlare = (core + veil + skirt) * visibilityGlow * apertureGlow * glowSetting * airGlowAttenuation * sunViewLuma;
  let rawSunDisk = sunViewTransmittance * (disk * 12.0 + sunGlare) * u.sunDirIntensity.w;
  if (u.atmosphereParams.z < 0.5) {
    return stars + rawSunDisk + orbitalRingSkyGlow(rd, uCamPos());
  }

  // Reuse the identical body query above; positive roots clip the same segment.
  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);
  let sunDisk = sunViewTransmittance * (disk * 12.0 + sunGlare) * u.sunDirIntensity.w;
  var sky = stars * (1.0 - atmosphere.a) + atmosphere.rgb + sunDisk;
  if (allowClouds > 0.5) {
    let clouds = integrateClouds(rd, -1.0);
    sky = sky * (1.0 - clouds.a) + clouds.rgb;
  }
  sky = sky + orbitalRingSkyGlow(rd, uCamPos());
  return sky;
}


const LINE_LIGHT_MIN_DIAMETER_PX = 2.0;














const LAB_MAT_FLOOR = 1.0;
const LAB_MAT_WALL = 2.0;
const LAB_MAT_CEILING = 3.0;
const LAB_MAT_MIRROR = 4.0;
// Eight 20cm boards per 1.6m texture tile; shared by browser and native.
const LAB_FLOOR_TILE = 0.625;
const LAB_WALL_TILE = 0.55;
const LAB_CEILING_TILE = 0.35;
















struct SceneTraceResult {
  hit: Hit,
  bodyDistance: f32,
}















































struct GlassTransmissionLeg {
  exitRo: vec3f,
  exitDir: vec3f,
  behind: Hit,
  pathBehind: f32,
  transAcc: f32,
  behindDist: f32,
}

// One opaque shadeInternal site for transmission / surface / reflection legs.
// fullShade maps to shadeHit main=player=1. Else ordinary reflection useShaded flag.

























const WATER_SEC_INACTIVE: u32 = 0u;
const WATER_SEC_OPAQUE: u32 = 1u;
const WATER_SEC_SKY: u32 = 2u;
const WATER_SEC_EXHAUSTED: u32 = 3u;
const WATER_SEC_UNSUPPORTED: u32 = 4u;
const WATER_SEC_BIAS: f32 = 1.0e-5;



// Height-field up is the projection direction. Outward rounding makes the
// displacement representable; the actual field sign, not a guessed epsilon,
// admits the launch. w=0 is an explicit unsupported launch, never a sky miss.


struct WaterSecondaryLeaf {
  ro: vec3f,
  rd: vec3f,
  hit: Hit,
  waterPath: f32,
  weight: f32,
  status: u32,
}

struct WaterSecondaryExpansion {
  leaves: array<WaterSecondaryLeaf, 2>,
}









// Stable radial exit only — never a cylindrical dielectric interface.




// Up-directed side admission may shift the ray sideways. Recover its actual
// backward surface crossing in local meters; dot(displacement, rd) is not travel.
// A failed/grazing solve is unsupported, not an invented attenuation distance.




// Checked root-status event pick shared by initial and child consumers.
// 0 miss, 1 opaque, 2 wave, 3 radial, 4 exhausted terminal, 5 invalid.
// EXHAUSTED: known opaque/radial strictly before unresolved.x may win; else 4.
// INVALID never collapses to miss/sky. HIT/MISS keep opaque exact-tie precedence.









































struct DirectContinuationLeaf {
  ro: vec3f,
  rd: vec3f,
  hit: Hit,
  inWater: f32,
  waterPath: f32,
  status: f32,
  solarVisibility: f32,
  color: vec3f,
  weight: f32,
}
struct DirectContinuationParent {
  exiting: f32,
  fresnel: f32,
  rayCount: f32,
  leaves: array<DirectContinuationLeaf, 4>,
}
struct DirectStageBase {
  modeSky: f32,
  modeRing: f32,
  modeWater: f32,
  modeOrdinary: f32,
  camPos: vec3f,
  rd: vec3f,
  primaryHit: Hit,
  preparedColor: vec3f,
}
struct DirectContinuationPixel {
  base: DirectStageBase,
  parent: DirectContinuationParent,
}
@group(2) @binding(0) var<storage, read_write> directStageRecords: array<DirectCompactPixel>;
















@compute @workgroup_size(8, 8)
fn directMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let recordIndex = glassTileRecordIndex(gid);
  if (recordIndex >= arrayLength(&directStageRecords)) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  var color = vec3f(0.0);
  if (hit.t < 0.0) { color = getPrimarySkyColorFromProMiss(rd); }
  else if (hit.isRing > 0.5) { color = hit.color; }
  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0);
}
