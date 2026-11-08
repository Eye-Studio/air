

// Relative engine radiometry: retain the existing unit-albedo Lambertian
// reference. Irradiance E = pi * L at normal incidence; phases use E, not L.
const SOLAR_DIFFUSE_PER_UNIT: f32 = 0.06;
const SOLAR_IRRADIANCE_PER_UNIT: f32 = SOLAR_DIFFUSE_PER_UNIT * 3.141592653589793;
fn solarDiffuseRadianceScale(intensity: f32) -> f32 {
  return max(intensity, 0.0) * SOLAR_DIFFUSE_PER_UNIT;
}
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
@group(0) @binding(1) var<storage, read> spheres: array<Sphere, 31>;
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

fn uUseLabMaterials() -> f32 { return u.labMaterialParams.x; }
fn uLineLightDrawGeometry() -> f32 { return u.labMaterialParams.y; }
fn characterCapsuleCount() -> i32 { return i32(u.labMaterialParams.z + 0.5); }
fn characterCapsuleBase() -> i32 { return i32(u.labMaterialParams.w + 0.5); }

fn characterTriCount() -> i32 { return i32(u.characterParams.x + 0.5); }



fn sphereCount() -> i32 { return i32(u.params0.w + 0.5); }
fn boxCount() -> i32 { return i32(u.lightColor.w + 0.5); }
fn lineLightCount() -> i32 { return i32(u.characterParams.z + 0.5); }
fn uResolution() -> vec2f { return u.resolutionEyeTime.xy; }
fn uEyeOffsetX() -> f32 { return u.resolutionEyeTime.z; }
fn uTime() -> f32 { return u.resolutionEyeTime.w; }
fn uCamPos() -> vec3f { return u.camPosFov.xyz; }
fn uBodyCenter() -> vec3f { return u.bodyCenterRadius.xyz; }
fn uCameraHeight() -> f32 { return u.bodyCenterRadius.w; }
fn uGravityBodyRadius() -> f32 { return u.characterParams.y; }
fn uPlayerLightDir() -> vec3f { return normalize(u.playerLightBeam.xyz); }
fn uPlayerLightCosOuter() -> f32 { return u.playerLightBeam.w; }
fn uHeadlampRadius() -> f32 { return u.characterParams.w; }
fn uRenderOrigin() -> vec3f { return u.renderOriginPad.xyz; }


fn uFov() -> f32 { return u.camPosFov.w; }


fn uAperture() -> f32 { return u.camAnglesApertureFocus.z; }
fn uFocusDist() -> f32 { return u.camAnglesApertureFocus.w; }

fn uGlowStrength() -> f32 { return u.params0.z; }


fn uSkyRotation() -> f32 { return u.playerLightColor.w; }
fn uCamForward() -> vec3f { return normalize(u.cameraForward.xyz); }
fn uCamRight() -> vec3f { return normalize(u.cameraRight.xyz); }
fn uCamUp() -> vec3f { return normalize(u.cameraUp.xyz); }
fn uCharacterPrimaryVisible() -> f32 { return u.cameraUp.w; }




fn makeHit() -> Hit {
  return Hit(-1.0, vec3f(0.0), vec3f(0.0), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, vec2f(0.0), -1.0);
}

// Shared by active Standard and Pro. Packed character weight is quantized in Pro.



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




















































fn waterEnabled() -> bool { return waterSurface[0] == 1.0 && waterSurface[1] > 0.5; }
fn waterOrigin() -> vec3f { return vec3f(waterSurface[8], waterSurface[9], waterSurface[10]); }
fn waterEast() -> vec3f { return vec3f(waterSurface[12], waterSurface[13], waterSurface[14]); }
fn waterUp() -> vec3f { return vec3f(waterSurface[16], waterSurface[17], waterSurface[18]); }
fn waterSouth() -> vec3f { return vec3f(waterSurface[20], waterSurface[21], waterSurface[22]); }
fn waterLocal(p: vec3f) -> vec3f {
  let d = p - waterOrigin();
  return vec3f(dot(d, waterEast()), dot(d, waterUp()), dot(d, waterSouth()));
}
fn waterLocalDirection(d: vec3f) -> vec3f {
  return vec3f(dot(d, waterEast()), dot(d, waterUp()), dot(d, waterSouth()));
}
fn waterWaveEnergy() -> f32 {
  return (0.2 + 1.8 * waterSurface[7]) * min(waterSurface[30] / 4.0, 3.0);
}
fn waterWaveCurvatureBound() -> f32 {
  return 0.11831440051428345 * waterWaveEnergy();
}
// height and analytical X/Z derivatives, all in the local-meter frame.
fn waterWaveSample(xz: vec2f) -> vec3f {
  let windAngle = atan2(waterSurface[29], waterSurface[28]);
  let energy = waterWaveEnergy();
  if (energy == 0.0) { return vec3f(0.0); }
  var sample = vec3f(0.0);

  {
    let k = 1.5707963267948966;
    let direction = windAngle + -0.6;
    let axis = vec2f(cos(direction), sin(direction));
    let omega = 3.9254951236573885;
    let phase = k * dot(axis, xz) - omega * uTime() + 0.7;
    let amplitude = 0.035 * energy;
    sample += vec3f(amplitude * sin(phase), amplitude * k * cos(phase) * axis);
  }
  {
    let k = 0.5235987755982988;
    let direction = windAngle + 0.35;
    let axis = vec2f(cos(direction), sin(direction));
    let omega = 2.2663777626972084;
    let phase = k * dot(axis, xz) - omega * uTime() + 2.1;
    let amplitude = 0.09 * energy;
    sample += vec3f(amplitude * sin(phase), amplitude * k * cos(phase) * axis);
  }
  {
    let k = 0.17951958020513104;
    let direction = windAngle + -0.2;
    let axis = vec2f(cos(direction), sin(direction));
    let omega = 1.3093236519988272;
    let phase = k * dot(axis, xz) - omega * uTime() + 4.2;
    let amplitude = 0.18 * energy;
    sample += vec3f(amplitude * sin(phase), amplitude * k * cos(phase) * axis);
  }
  {
    let k = 0.07853981633974483;
    let direction = windAngle + 0.05;
    let axis = vec2f(cos(direction), sin(direction));
    let omega = 0.7532239590722924;
    let phase = k * dot(axis, xz) - omega * uTime() + 1.3;
    let amplitude = 0.24 * energy;
    sample += vec3f(amplitude * sin(phase), amplitude * k * cos(phase) * axis);
  }
  return sample;
}
fn waterContains(p: vec3f) -> bool {
  if (!waterEnabled()) { return false; }
  let local = waterLocal(p);
  return length(local.xz) < waterSurface[4]
    && local.y < waterSurface[3] + waterWaveSample(local.xz).x;
}
fn waterAttenuation(distance: f32) -> vec3f {
  return exp(-vec3f(waterSurface[24], waterSurface[25], waterSurface[26]) * max(distance, 0.0));
}
// Pro raster characters replace transport radiance after the direct/effect passes.
// Their camera leg is still unattenuated; ordinary scene pixels already own it.

fn waterSlab(o: f32, d: f32, lo: f32, hi: f32) -> vec2f {
  if (abs(d) < 1.0e-8) {
    if (o < lo || o > hi) { return vec2f(1.0, -1.0); }
    return vec2f(-1.0e20, 1.0e20);
  }
  let a = (lo - o) / d;
  let b = (hi - o) / d;
  return vec2f(min(a, b), max(a, b));
}
// Positive ray floor for interface hits. Rejects behind-origin roots while
// accepting millimeter camera crossings that the old 2mm gate missed.
fn waterSurfaceRayMinT() -> f32 { return 1.0e-5; }
fn waterSurfaceIterationLimit() -> u32 {
  // Slot31 was reserved in initial v1 packets; zero keeps their128step behavior.
  // A storage-supplied bound avoids baking a constant trip count into the shader.
  return u32(clamp(waterSurface[31], 128.0, 256.0));
}
// Checked root query: HIT/MISS/EXHAUSTED/INVALID. Exhaustion is not a miss.
fn waterRootDistanceTolerance() -> f32 { return 0.0005; }
const WATER_SURFACE_HIT: u32 = 1u;
const WATER_SURFACE_MISS: u32 = 2u;
const WATER_SURFACE_EXHAUSTED: u32 = 3u;
const WATER_SURFACE_INVALID: u32 = 4u;
struct WaterSurfaceQuery {
  status: u32,
  hit: vec4f,
  unresolved: vec2f,
}
fn waterSurfaceFinite(v: f32) -> bool {
  return v == v && abs(v) <= bitcast<f32>(0x7f7fffffu);
}
fn waterSurfaceFinite3(v: vec3f) -> bool {
  return all(v == v) && all(abs(v) <= vec3f(bitcast<f32>(0x7f7fffffu)));
}
fn waterSurfaceQueryHit(hit: vec4f) -> WaterSurfaceQuery {
  return WaterSurfaceQuery(WATER_SURFACE_HIT, hit, vec2f(0.0));
}
fn waterSurfaceQueryMiss() -> WaterSurfaceQuery {
  return WaterSurfaceQuery(WATER_SURFACE_MISS, vec4f(-1.0, 0.0, 0.0, 0.0), vec2f(0.0));
}
fn waterSurfaceQueryExhausted(lo: f32, hi: f32) -> WaterSurfaceQuery {
  return WaterSurfaceQuery(WATER_SURFACE_EXHAUSTED, vec4f(-1.0, 0.0, 0.0, 0.0), vec2f(lo, hi));
}
fn waterSurfaceQueryInvalid() -> WaterSurfaceQuery {
  return WaterSurfaceQuery(WATER_SURFACE_INVALID, vec4f(-1.0, 0.0, 0.0, 0.0), vec2f(0.0));
}
// Conservative derivative bound prevents stepping over a surface crossing.
// Taylor curvature bounds accelerate grazing rays without stepping over a root.
fn queryWaterSurface(ro: vec3f, rd: vec3f) -> WaterSurfaceQuery {
  if (!waterSurfaceFinite3(ro) || !waterSurfaceFinite3(rd)) {
    return waterSurfaceQueryInvalid();
  }
  if (!waterEnabled()) { return waterSurfaceQueryMiss(); }
  if (!waterSurfaceFinite(waterSurface[7]) || !waterSurfaceFinite(waterSurface[30])
    || !waterSurfaceFinite(waterSurface[28]) || !waterSurfaceFinite(waterSurface[29])
    || !waterSurfaceFinite(uTime())) { return waterSurfaceQueryInvalid(); }
  let o = waterLocal(ro);
  let d = waterLocalDirection(rd);
  let radius = waterSurface[4];
  let base = waterSurface[3];
  if (!waterSurfaceFinite(radius) || radius <= 0.0 || !waterSurfaceFinite(base)
    || !waterSurfaceFinite3(o) || !waterSurfaceFinite3(d) || dot(d, d) < 1.0e-12) {
    return waterSurfaceQueryInvalid();
  }
  let minT = waterSurfaceRayMinT();
  var radial = vec2f(-1.0e20, 1.0e20);
  let a = dot(d.xz, d.xz);
  let c = dot(o.xz, o.xz) - radius * radius;
  if (!waterSurfaceFinite(a) || !waterSurfaceFinite(c)) { return waterSurfaceQueryInvalid(); }
  if (a < 1.0e-12) {
    if (c > 0.0) { return waterSurfaceQueryMiss(); }
  } else {
    let b = dot(o.xz, d.xz);
    let discriminant = b * b - a * c;
    if (!waterSurfaceFinite(discriminant)) { return waterSurfaceQueryInvalid(); }
    if (discriminant < 0.0) { return waterSurfaceQueryMiss(); }
    let root = sqrt(discriminant);
    let q = -b - select(-root, root, b >= 0.0);
    if (abs(q) < 1.0e-12) { radial = vec2f(-b / a); }
    else { radial = vec2f(min(q / a, c / q), max(q / a, c / q)); }
  }
  if (!waterSurfaceFinite(radial.x) || !waterSurfaceFinite(radial.y)) {
    return waterSurfaceQueryInvalid();
  }
  if (waterWaveEnergy() == 0.0) {
    if (abs(d.y) < 1.0e-8) { return waterSurfaceQueryMiss(); }
    let flatT = (base - o.y) / d.y;
    if (!waterSurfaceFinite(flatT)) { return waterSurfaceQueryInvalid(); }
    if (flatT > minT && flatT >= radial.x && flatT <= radial.y) {
      return waterSurfaceQueryHit(vec4f(flatT, waterUp()));
    }
    return waterSurfaceQueryMiss();
  }
  let amplitudeBound = 0.5449999999999999 * waterWaveEnergy();
  if (!waterSurfaceFinite(amplitudeBound) || amplitudeBound < 0.0) { return waterSurfaceQueryInvalid(); }
  let x = waterSlab(o.x, d.x, -radius, radius);
  let y = waterSlab(o.y, d.y, base - amplitudeBound - 0.001,
    base + amplitudeBound + 0.001);
  let z = waterSlab(o.z, d.z, -radius, radius);
  var t = max(minT, max(radial.x, max(x.x, max(y.x, z.x))));
  let end = min(radial.y, min(x.y, min(y.y, z.y)));
  let unresolvedStart = t;
  if (!waterSurfaceFinite(t) || !waterSurfaceFinite(end)) {
    return waterSurfaceQueryInvalid();
  }
  let slopeBound = 0.15326484160013062 * waterWaveEnergy();
  let derivativeBound = max(abs(d.y) + slopeBound * length(d.xz), 1.0e-6);
  let curvatureBound = 0.11831440051428345
    * waterWaveEnergy() * dot(d.xz, d.xz);
  let iterationLimit = waterSurfaceIterationLimit();
  if (!waterSurfaceFinite(derivativeBound) || !waterSurfaceFinite(curvatureBound)
    || !waterSurfaceFinite(waterSurface[31])) { return waterSurfaceQueryInvalid(); }
  var pastEnd = false;
  for (var iteration = 0u; iteration < iterationLimit; iteration++) {
    if (t > end) { pastEnd = true; break; }
    let p = o + t * d;
    let wave = waterWaveSample(p.xz);
    if (!waterSurfaceFinite3(wave)) { return waterSurfaceQueryInvalid(); }
    let residual = p.y - base - wave.x;
    let derivative = d.y - dot(wave.yz, d.xz);
    if (abs(derivative) > 1.0e-5 && abs(residual / derivative) < 0.03) {
      let refinedT = t - residual / derivative;
      let refined = waterWaveSample((o + refinedT * d).xz);
      let refinedResidual = o.y + refinedT * d.y - base - refined.x;
      let refinedDerivative = d.y - dot(refined.yz, d.xz);
      // Candidate must stay strictly ahead of the origin (no behind-ray hits).
      if (refinedT > minT && refinedT >= t - 0.001 && refinedT <= end
        && abs(refinedResidual) / max(abs(refinedDerivative), 1.0e-5) < waterRootDistanceTolerance()) {
        let n = normalize(waterUp() - refined.y * waterEast() - refined.z * waterSouth());
        return waterSurfaceQueryHit(vec4f(refinedT, n));
      }
    }
    let linearStep = abs(residual) / derivativeBound;
    let taylorStep = 2.0 * abs(residual)
      / max(abs(derivative) + sqrt(derivative * derivative + 2.0 * curvatureBound * abs(residual)), 1.0e-8);
    t += max(0.0001, max(linearStep, taylorStep) * 0.9);
  }
  if (!waterSurfaceFinite(t)) { return waterSurfaceQueryInvalid(); }
  if (pastEnd || t > end) { return waterSurfaceQueryMiss(); }
  // The old minimum step is not a certified empty-interval proof. Retain the
  // admitted interval rather than advertising unproven prefix progress.
  return waterSurfaceQueryExhausted(unresolvedStart, end);
}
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


fn charTriPos(tri: i32, slot: i32) -> vec3f {
  let b = tri * 16 + slot * 3;
  return vec3f(characterTris[b + 0], characterTris[b + 1], characterTris[b + 2]);
}

fn charTriUv(tri: i32, slot: i32) -> vec2f {
  let b = tri * 16 + 9 + slot * 2;
  return vec2f(characterTris[b + 0], characterTris[b + 1]);
}

fn useCharacterShadowFallback() -> bool {
  return characterCapsuleCount() <= 0 && characterTriCount() <= 0 && u.characterShadow.w > 0.0;
}

fn charCapsuleA(index: i32) -> vec3f {
  let b = characterCapsuleBase() + index * 8;
  return vec3f(characterTris[b + 0], characterTris[b + 1], characterTris[b + 2]);
}

fn charCapsuleB(index: i32) -> vec3f {
  let b = characterCapsuleBase() + index * 8;
  return vec3f(characterTris[b + 4], characterTris[b + 5], characterTris[b + 6]);
}

fn charCapsuleRadius(index: i32) -> f32 {
  let b = characterCapsuleBase() + index * 8;
  return characterTris[b + 3];
}

fn characterShadowUpDir() -> vec3f {
  if (uUseLabMaterials() > 0.5 || uGravityBodyRadius() <= 0.5) {
    return vec3f(0.0, 1.0, 0.0);
  }
  let centerWorld = u.characterShadow.xyz + uRenderOrigin();
  let up = centerWorld - uBodyCenter();
  let upLen = length(up);
  if (upLen <= 1.0e-5) {
    return vec3f(0.0, 1.0, 0.0);
  }
  return up / upLen;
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
fn characterBvhQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32, stopOnHit: bool) -> f32 {
  var node = 0;
  var best = maxDist;
  var found = false;
  loop {
    if (node >= nodes) { break; }
    let b = triBase - nodes * 8 + node * 8;
    let lo = vec3f(characterTris[b], characterTris[b + 1], characterTris[b + 2]);
    let hi = vec3f(characterTris[b + 4], characterTris[b + 5], characterTris[b + 6]);
    let parallel = abs(rd) < vec3f(1e-20);
    // Parallel slabs use the original interval and never divide by zero.
    let denominator = select(rd, vec3f(1.0), parallel);
    let t0 = (lo - ro) / denominator;
    let t1 = (hi - ro) / denominator;
    let lower = select(min(t0, t1), vec3f(0.001), parallel);
    let upper = select(max(t0, t1), vec3f(best), parallel);
    let near = max(0.001, max(lower.x, max(lower.y, lower.z)));
    let far = min(best, min(upper.x, min(upper.y, upper.z)));
    let overlap = !any(parallel & ((ro < lo) | (ro > hi)));
    if (!overlap || near > far) {
      node = i32(characterTris[b + 3]);
      continue;
    }
    let tri = i32(characterTris[b + 7]);
    if (tri >= 0) {
      let t = triBase + tri * 16;
      let a = vec3f(characterTris[t], characterTris[t+1], characterTris[t+2]);
      let c = vec3f(characterTris[t+3], characterTris[t+4], characterTris[t+5]);
      let d = vec3f(characterTris[t+6], characterTris[t+7], characterTris[t+8]);
      let hit = intersectTriangle(ro, rd, a, c, d);
      if (hit.x > 0.0 && hit.x < best) {
        if (stopOnHit) { return hit.x; }
        best = hit.x;
        found = true;
      }
    }
    node = node + 1;
  }
  return select(-1.0, best, found);
}

fn characterBvhHit(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32) -> f32 {
  return characterBvhQuery(ro, rd, maxDist, nodes, triBase, false);
}

fn characterShadowHitDistance(ro: vec3f, rd: vec3f, maxDist: f32) -> f32 {
  if (u.labMaterialParams.z < -0.5) {
    return characterBvhHit(ro, rd, maxDist, i32(-u.labMaterialParams.z), i32(u.labMaterialParams.w));
  }
  let capsuleCount = characterCapsuleCount();
  if (capsuleCount > 0) {
    var best = -1.0;
    for (var i = 0; i < capsuleCount; i = i + 1) {
      let t = intersectCapsule(ro, rd, charCapsuleA(i), charCapsuleB(i), charCapsuleRadius(i));
      if (t > 0.0 && t < maxDist && (best < 0.0 || t < best)) {
        best = t;
      }
    }
    return best;
  }
  if (!useCharacterShadowFallback()) {
    return -1.0;
  }
  let radius = u.characterShadow.w;
  let up = characterShadowUpDir();
  let halfSegment = radius * 3.0;
  let a = u.characterShadow.xyz - up * halfSegment;
  let b = u.characterShadow.xyz + up * halfSegment;
  let t = intersectCapsule(ro, rd, a, b, radius);
  if (t > 0.0 && t < maxDist) {
    return t;
  }
  return -1.0;
}

fn characterShadowBlocked(ro: vec3f, rd: vec3f, maxDist: f32) -> bool {
  if (u.labMaterialParams.z < -0.5) {
    return characterBvhQuery(ro, rd, maxDist, i32(-u.labMaterialParams.z), i32(u.labMaterialParams.w), true) > 0.0;
  }
  return characterShadowHitDistance(ro, rd, maxDist) > 0.0;
}

fn intersectTriangle(ro: vec3f, rd: vec3f, v0: vec3f, v1: vec3f, v2: vec3f) -> vec4f {
  let e1 = v1 - v0;
  let e2 = v2 - v0;
  let p = cross(rd, e2);
  let det = dot(e1, p);
  if (abs(det) < 1e-7) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  let invDet = 1.0 / det;
  let tvec = ro - v0;
  let u = dot(tvec, p) * invDet;
  if (u < 0.0 || u > 1.0) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  let q = cross(tvec, e1);
  let v = dot(rd, q) * invDet;
  if (v < 0.0 || u + v > 1.0) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  let t = dot(e2, q) * invDet;
  if (t <= 0.001) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  return vec4f(t, u, v, 1.0);
}

fn applyCharacterNormal(n: vec3f, uv: vec2f, p0: vec3f, p1: vec3f, p2: vec3f,
                        uv0: vec2f, uv1: vec2f, uv2: vec2f) -> vec3f {
  let rawMapN = textureSampleLevel(characterNormalMap, groundSampler, uv, 0.0).rgb * 2.0 - 1.0;
  let mapN = normalize(vec3f(rawMapN.x * 2.0, rawMapN.y * 2.0, rawMapN.z));
  // Derive the authored tangent frame from the posed triangle and its UVs.
  let px = p1 - p0;
  let py = p2 - p0;
  let ux = uv1 - uv0;
  let uy = uv2 - uv0;
  let uvScale = max(length(ux), length(uy));
  let pScale = max(length(px), length(py));
  if (uvScale < 1e-20 || pScale < 1e-20) { return n; }
  let dx = ux / uvScale;
  let dy = uy / uvScale;
  let det = dx.x * dy.y - dx.y * dy.x;
  if (abs(det) < 1e-6) { return n; }
  let tx = px / pScale;
  let ty = py / pScale;
  let tangent = (tx * dy.y - ty * dx.y) * sign(det);
  let bitangent = (ty * dx.x - tx * dy.x) * sign(det);
  let projected = tangent - n * dot(n, tangent);
  if (dot(projected, projected) < 1e-12) { return n; }
  let t = normalize(projected);
  let crossB = cross(n, t);
  let handedness = dot(crossB, bitangent);
  if (abs(handedness) < 1e-8) { return n; }
  let b = crossB * sign(handedness);
  return normalize(t * mapN.x + b * mapN.y + n * mapN.z);
}

fn traceCharacter(ro: vec3f, rd: vec3f) -> Hit {
  var hit = makeHit();
  let count = characterTriCount();
  if (count <= 0) {
    return hit;
  }
  for (var i = 0; i < count; i = i + 1) {
    let v0 = charTriPos(i, 0);
    let v1 = charTriPos(i, 1);
    let v2 = charTriPos(i, 2);
    let triHit = intersectTriangle(ro, rd, v0, v1, v2);
    if (triHit.x > 0.0 && (hit.t < 0.0 || triHit.x < hit.t)) {
      let w = 1.0 - triHit.y - triHit.z;
      let uv0 = charTriUv(i, 0);
      let uv1 = charTriUv(i, 1);
      let uv2 = charTriUv(i, 2);
      let uv = uv0 * w + uv1 * triHit.y + uv2 * triHit.z;
      let e1 = v1 - v0;
      let e2 = v2 - v0;
      var n = normalize(cross(e1, e2));
      if (dot(n, rd) > 0.0) {
        n = -n;
      }
      n = applyCharacterNormal(n, uv, v0, v1, v2, uv0, uv1, uv2);
      let rawAlbedo = textureSampleLevel(characterColorMap, groundSampler, uv, 0.0).rgb;
      let roughness = clamp(textureSampleLevel(characterRoughnessMap, groundSampler, uv, 0.0).r, 0.04, 1.0);
      let albedoLuma = dot(rawAlbedo, vec3f(0.299, 0.587, 0.114));
      let darkMask = 1.0 - smoothstep(0.12, 0.30, albedoLuma);
      let glassMask = 1.0 - smoothstep(0.08, 0.28, roughness);
      let visorMask = darkMask * glassMask;
      let rawMapN = textureSampleLevel(characterNormalMap, groundSampler, uv, 0.0).rgb * 2.0 - 1.0;
      let relief = clamp(1.0 - rawMapN.z, 0.0, 1.0);
      let seamShade = clamp((0.66 - roughness) * 0.58 + relief * 0.18, 0.0, 0.22);
      let albedo = clamp(rawAlbedo * vec3f(0.985, 0.988, 0.995) * (1.0 - seamShade), vec3f(0.0), vec3f(1.0));
      hit.t = triHit.x;
      hit.normal = n;
      hit.color = albedo;
      // Encode authored visor weight without changing the Hit/buffer layout.
      hit.reflectivity = mix(0.03, 0.04, visorMask);
      hit.roughness = mix(0.10, clamp(0.70 + roughness * 0.18, 0.70, 0.90), 1.0 - visorMask);
      hit.emission = 0.0;
      hit.isGravityBody = 0.0;
      hit.isCharacter = 1.0;
      hit.isRing = 0.0;
      hit.uv = uv;
      hit.sphereId = -1.0;
    }
  }
  return hit;
}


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







fn cloudOpticalDepth(pos: vec3f, dir: vec3f, maxDist: f32) -> f32 { return 0.0; }
fn integrateClouds(rd: vec3f, maxDist: f32) -> vec4f { return vec4f(0.0); }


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


fn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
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

fn getSkyColor(rd: vec3f) -> vec3f {
  return getSkyColorInternal(rd, 0.0);
}



fn getPrimarySkyColor(rd: vec3f) -> vec3f {
  return getSkyColorInternal(rd, 1.0);
}




const LINE_LIGHT_MIN_DIAMETER_PX = 2.0;



fn intersectCapsuleRange(ro: vec3f, rd: vec3f, a: vec3f, b: vec3f, r: f32) -> vec2f {
  let ba = b - a;
  let oa = ro - a;
  let baba = dot(ba, ba);
  let bard = dot(ba, rd);
  let baoa = dot(ba, oa);
  let rdoa = dot(rd, oa);
  let oaoa = dot(oa, oa);
  let aa = baba - bard * bard;
  let bb = baba * rdoa - baoa * bard;
  let cc = baba * oaoa - baoa * baoa - r * r * baba;
  let h = bb * bb - aa * cc;
  if (h < 0.0) {
    return vec2f(-1.0);
  }
  let hs = sqrt(h);
  let invAa = 1.0 / max(aa, 1.0e-8);
  return vec2f((-bb - hs) * invAa, (-bb + hs) * invAa);
}

fn intersectCapsule(ro: vec3f, rd: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
  let ba = b - a;
  let baba = dot(ba, ba);
  if (baba < 1.0e-8) {
    let tS = intersectSphere(ro, rd, a, r);
    if (tS > 0.001) { return tS; }
    return -1.0;
  }

  var best = 1.0e20;
  let range = intersectCapsuleRange(ro, rd, a, b, r);
  for (var i = 0; i < 2; i = i + 1) {
    let t = select(range.y, range.x, i == 0);
    if (t < 0.001) { continue; }
    let p = ro + rd * t;
    let u = dot(p - a, ba) / baba;
    if (u >= -0.001 && u <= 1.001) { best = min(best, t); }
  }

  let tA = intersectSphere(ro, rd, a, r);
  if (tA > 0.001) { best = min(best, tA); }
  let tB = intersectSphere(ro, rd, b, r);
  if (tB > 0.001) { best = min(best, tB); }

  if (best > 1.0e19) { return -1.0; }
  return best;
}

fn capsuleNormal(pos: vec3f, a: vec3f, b: vec3f) -> vec3f {
  let ba = b - a;
  let t = clamp(dot(pos - a, ba) / max(dot(ba, ba), 1.0e-8), 0.0, 1.0);
  let closest = a + ba * t;
  let n = pos - closest;
  let lenN = length(n);
  if (lenN < 1.0e-5) {
    return vec3f(0.0, -1.0, 0.0);
  }
  return n / lenN;
}

fn intersectLineLight(ro: vec3f, rd: vec3f, light: LineLightPrim) -> Hit {
  var hit = makeHit();
  let a = light.p0Radius.xyz;
  let b = light.p1Emission.xyz;
  let physicalRadius = light.p0Radius.w;
  let emission = light.p1Emission.w;
  let t = intersectCapsule(ro, rd, a, b, physicalRadius);
  if (t < 0.001) {
    return hit;
  }
  let pos = ro + rd * t;
  hit.t = t;
  hit.normal = capsuleNormal(pos, a, b);
  hit.color = light.colorPad.xyz;
  hit.emission = emission;
  hit.roughness = 0.04;
  hit.isRing = 0.0;
  hit.isCharacter = 0.0;
  return hit;
}




const LAB_MAT_FLOOR = 1.0;
const LAB_MAT_WALL = 2.0;
const LAB_MAT_CEILING = 3.0;
const LAB_MAT_MIRROR = 4.0;
// Eight 20cm boards per 1.6m texture tile; shared by browser and native.
const LAB_FLOOR_TILE = 0.625;
const LAB_WALL_TILE = 0.55;
const LAB_CEILING_TILE = 0.35;

fn labSurfaceDifferentials(pos: vec3f, normal: vec3f) -> mat2x3f {
  let cameraRay = pos - uCamPos();
  let distance = max(length(cameraRay), 0.0001);
  let rd = cameraRay / distance;
  let denominator = dot(rd, normal);
  let safeDenominator = select(-max(abs(denominator), 0.001), max(abs(denominator), 0.001), denominator >= 0.0);
  let width = distance * (2.0 * tan(radians(uFov()) * 0.5) / max(uResolution().y, 1.0))
    * max(abs(dot(rd, uCamForward())), 0.001);
  let dx = (uCamRight() - rd * dot(uCamRight(), normal) / safeDenominator) * width;
  let dy = (uCamUp() - rd * dot(uCamUp(), normal) / safeDenominator) * width;
  return mat2x3f(dx, dy);
}

fn boxSurfaceUV(pos: vec3f, center: vec3f, ax: vec3f, ay: vec3f, az: vec3f, half: vec3f, normal: vec3f) -> vec2f {
  let p = vec3f(dot(pos - center, ax), dot(pos - center, ay), dot(pos - center, az));
  let nLocal = vec3f(dot(normal, ax), dot(normal, ay), dot(normal, az));
  var uv: vec2f;
  if (abs(nLocal.y) >= max(abs(nLocal.x), abs(nLocal.z))) {
    uv = vec2f(p.x / max(half.x, 0.001), p.z / max(half.z, 0.001));
  } else if (abs(nLocal.x) >= abs(nLocal.z)) {
    uv = vec2f(p.z / max(half.z, 0.001), p.y / max(half.y, 0.001));
  } else {
    uv = vec2f(p.x / max(half.x, 0.001), p.y / max(half.y, 0.001));
  }
  return uv * 0.5 + 0.5;
}

fn sampleLabMaterial(uv: vec2f, pos: vec3f, matType: f32, fallback: vec3f, worldDx: vec3f, worldDy: vec3f, uvDx: vec2f, uvDy: vec2f) -> vec3f {
  if (uUseLabMaterials() < 0.5) { return fallback; }
  if (matType < 1.5) {
    let worldPos = pos + uRenderOrigin();
    let tuv = fract(vec2f(worldPos.x, worldPos.z) * LAB_FLOOR_TILE);
    let wood = pow(textureSampleGrad(labFloorTexture, groundSampler, tuv,
      worldDx.xz * LAB_FLOOR_TILE, worldDy.xz * LAB_FLOOR_TILE).rgb, vec3f(1.05));
    return wood * vec3f(0.92, 0.90, 0.86);
  }
  if (matType < 2.5) {
    let tuv = fract(uv * LAB_WALL_TILE);
    let plaster = pow(textureSampleGrad(labWallTexture, groundSampler, tuv,
      uvDx * LAB_WALL_TILE, uvDy * LAB_WALL_TILE).rgb, vec3f(1.02));
    return plaster * vec3f(0.78, 0.84, 0.92);
  }
  if (matType < 3.5) {
    let tuv = fract(uv * LAB_CEILING_TILE);
    let tex = textureSampleGrad(labCeilingTexture, groundSampler, tuv,
      uvDx * LAB_CEILING_TILE, uvDy * LAB_CEILING_TILE).rgb;
    let base = mix(vec3f(0.985, 0.985, 0.99), tex, 0.18);
    let grain = hash(tuv * 180.0) * 0.012;
    return base - grain;
  }
  if (matType < 4.5) {
    return mix(fallback, vec3f(0.90, 0.94, 0.98), 0.42);
  }
  return fallback;
}

fn applyLabBoxMaterial(hit: ptr<function, Hit>, pos: vec3f, b: BoxPrim) {
  let matType = b.matTypePad.x;
  if (matType < 0.5) { return; }
  let c = b.centerHalfX.xyz;
  let ax = normalize(b.axisXHalfY.xyz);
  let ay = normalize(b.axisYHalfZ.xyz);
  let az = normalize(b.axisZReflectivity.xyz);
  let h = vec3f(b.centerHalfX.w, b.axisXHalfY.w, b.axisYHalfZ.w);
  (*hit).uv = boxSurfaceUV(pos, c, ax, ay, az, h, (*hit).normal);
  let differential = labSurfaceDifferentials(pos, (*hit).normal);
  let uvDx = boxSurfaceUV(pos + differential[0], c, ax, ay, az, h, (*hit).normal) - (*hit).uv;
  let uvDy = boxSurfaceUV(pos + differential[1], c, ax, ay, az, h, (*hit).normal) - (*hit).uv;
  (*hit).color = sampleLabMaterial((*hit).uv, pos, matType, (*hit).color,
    differential[0], differential[1], uvDx, uvDy);
  if (matType > 3.5) {
    (*hit).roughness = min((*hit).roughness, 0.04);
  } else if (matType > 2.5) {
    (*hit).roughness = max((*hit).roughness, 0.88);
    (*hit).reflectivity = 0.0;
  } else if (matType > 1.5) {
    (*hit).roughness = max((*hit).roughness, 0.90);
    (*hit).reflectivity = 0.0;
  } else {
    (*hit).roughness = max((*hit).roughness, 0.88);
    (*hit).reflectivity = min((*hit).reflectivity, 0.035);
  }
}


fn sampleGroundTexture(normal: vec3f, footprint: f32) -> vec3f {
  // Body-fixed Air coordinates: +Z Greenwich, +X 90E, +Y north.
  let uTex = atan2(normal.x, normal.z) / 6.2831853 + 0.5;
  let vTex = 0.5 - asin(clamp(normal.y, -1.0, 1.0)) / 3.14159265;
  var groundColor = textureSampleLevel(groundTexture, groundSampler, vec2f(uTex, vTex), 0.0).rgb;
  if (u.terrainTile.x > u.terrainTile.w) {
    let bodyLon = atan2(normal.x, normal.z) * 180.0 / 3.14159265;
    let windowCenter = 0.5 * (u.terrainTile.y + u.terrainTile.z);
    let lon = bodyLon + 360.0 * round((windowCenter - bodyLon) / 360.0);
    let lat = asin(clamp(normal.y, -1.0, 1.0)) * 180.0 / 3.14159265;
    let inside = step(u.terrainTile.y, lon) * step(lon, u.terrainTile.z) *
      step(u.terrainTile.w, lat) * step(lat, u.terrainTile.x);
    if (inside > 0.5) {
      let tuv = vec2f(
        (lon - u.terrainTile.y) / max(0.0001, u.terrainTile.z - u.terrainTile.y),
        (u.terrainTile.x - lat) / max(0.0001, u.terrainTile.x - u.terrainTile.w)
      );
      let tileSize = vec2f(textureDimensions(terrainTexture));
      let pixelUv = clamp(tuv, vec2f(0.5) / tileSize, vec2f(1.0) - vec2f(0.5) / tileSize);
      let metersPerTexel = uGravityBodyRadius() * 3.14159265 / 180.0
        * (u.terrainTile.x-u.terrainTile.w) / tileSize.y;
      let lod = clamp(log2(max(footprint/max(metersPerTexel,0.001),1.0)),0.0,log2(tileSize.y));
      let child = textureSampleLevel(terrainTexture, groundSampler, pixelUv, lod);
      // Missing children are transparent. Linear mip filtering stores coverage-weighted color.
      let imagery = child.rgb / max(child.a, 0.000001);
      let border = min(min(tuv.x, 1.0-tuv.x), min(tuv.y, 1.0-tuv.y));
      groundColor = mix(groundColor, imagery, child.a * smoothstep(0.0, 0.02, border));
    }
  }
  return groundColor;
}

fn sampleNightTexture(normal: vec3f) -> vec3f {
  let uTex = atan2(normal.x, normal.z) / 6.2831853 + 0.5;
  let vTex = 0.5 - asin(clamp(normal.y, -1.0, 1.0)) / 3.14159265;
  let lights = textureSampleLevel(nightTexture, groundSampler, vec2f(uTex, vTex), 0.0).rgb;
  return pow(max(lights, vec3f(0.0)), vec3f(1.55));
}

fn intersectBox(ro: vec3f, rd: vec3f, b: BoxPrim) -> Hit {
  var hit = makeHit();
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
  var nLocal = vec3f(0.0);
  var exitNormal = vec3f(0.0);
  for (var axis = 0; axis < 3; axis = axis + 1) {
    let o = select(select(lo.z, lo.y, axis == 1), lo.x, axis == 0);
    let d = select(select(ld.z, ld.y, axis == 1), ld.x, axis == 0);
    let he = select(select(h.z, h.y, axis == 1), h.x, axis == 0);
    if (abs(d) < 1.0e-5) {
      if (abs(o) > he) {
        return hit;
      }
    } else {
      var t1 = (-he - o) / d;
      var t2 = ( he - o) / d;
      var signN = -1.0;
      if (t1 > t2) {
        let tmp = t1;
        t1 = t2;
        t2 = tmp;
        signN = 1.0;
      }
      if (t1 > tMin) {
        tMin = t1;
        nLocal = select(select(vec3f(0.0, 0.0, signN), vec3f(0.0, signN, 0.0), axis == 1), vec3f(signN, 0.0, 0.0), axis == 0);
      }
      if (t2 < tMax) {
        exitNormal = select(select(vec3f(0.0, 0.0, -signN), vec3f(0.0, -signN, 0.0), axis == 1), vec3f(-signN, 0.0, 0.0), axis == 0);
      }
      tMax = min(tMax, t2);
      if (tMin > tMax) {
        return hit;
      }
    }
  }
  let t = select(tMax, tMin, tMin > 0.001);
  if (t <= 0.001) {
    return hit;
  }
  hit.t = t;
  let selectedNormal = select(exitNormal, nLocal, tMin > 0.001);
  hit.normal = normalize(ax * selectedNormal.x + ay * selectedNormal.y + az * selectedNormal.z);
  hit.color = b.colorRoughness.xyz;
  let refl = b.axisZReflectivity.w;
  hit.reflectivity = select(refl, 0.0, refl < 0.0);
  hit.roughness = b.colorRoughness.w;
  hit.emission = select(0.0, -refl, refl < 0.0);
  hit.isGravityBody = 0.0;
  hit.isCharacter = 0.0;
  hit.isRing = 0.0;
  hit.uv = vec2f(0.0);
  return hit;
}

struct SceneTraceResult {
  hit: Hit,
  bodyDistance: f32,
}

fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32) -> SceneTraceResult {
  var hit = makeHit();

  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let center = s.centerRadius.xyz;
    let radius = s.centerRadius.w;
    let tSphere = intersectSphere(ro, rd, center, radius);
    if (tSphere > 0.0 && (hit.t < 0.0 || tSphere < hit.t)) {
      let pos = ro + rd * tSphere;
      hit.t = tSphere;
      hit.normal = normalize(pos - center);
      hit.color = s.colorReflectivity.xyz;
      hit.reflectivity = s.colorReflectivity.w;
      hit.roughness = s.roughnessEmission.x;
      hit.emission = s.roughnessEmission.y;
      hit.isGravityBody = 0.0;
      hit.isCharacter = 0.0;
      hit.isRing = 0.0;
      hit.uv = vec2f(0.0);
      hit.sphereId = f32(i);
      if (hit.emission > 0.001) {
        hit.color = vec3f(1.0, 0.64, 0.32);
      }
    }
  }

  for (var i = 0; i < boxCount(); i = i + 1) {
    let boxHit = intersectBox(ro, rd, boxes[i]);
    if (boxHit.t > 0.0 && (hit.t < 0.0 || boxHit.t < hit.t)) {
      hit = boxHit;
      hit.isRing = 0.0;
      let pos = ro + rd * hit.t;
      applyLabBoxMaterial(&hit, pos, boxes[i]);
    }
  }

  for (var i = 0; i < lineLightCount(); i = i + 1) {
    if (uLineLightDrawGeometry() < 0.5) { break; }
    let lineHit = intersectLineLight(ro, rd, lineLights[i]);
    if (lineHit.t > 0.0 && (hit.t < 0.0 || lineHit.t < hit.t)) {
      hit = lineHit;
      hit.isRing = 0.0;
    }
  }

  if (uCharacterPrimaryVisible() > 0.5) {
    let charHit = traceCharacter(ro, rd);
    if (charHit.t > 0.0 && (hit.t < 0.0 || charHit.t < hit.t)) {
      hit = charHit;
    }
  }

  let bodyHit = intersectGravityBodyHit(ro, rd);
  let tBody = bodyHit.t;
  if (tBody > 0.0 && uGravityBodyRadius() > 1.0 && (hit.t < 0.0 || tBody < hit.t)) {
    let pos = ro + rd * tBody;
    let bodyN = normalize(pos - uBodyCenter());
    let scale = 0.22;
    let lon = atan2(bodyN.z, bodyN.x) * uGravityBodyRadius() * scale;
    let lat = asin(clamp(bodyN.y, -1.0, 1.0)) * uGravityBodyRadius() * scale;
    let cx = floor(lon);
    let cz = floor(lat);
    var checker = ((cx + cz) - 2.0 * floor((cx + cz) / 2.0));
    if (checker < 0.0) { checker = checker + 2.0; }
    checker = step(1.0, checker);
    let darkAlbedo = 0.12;
    let lightAlbedo = 0.86;
    let mean = 0.5 * (darkAlbedo + lightAlbedo);
    let sign = checker * 2.0 - 1.0;
    let dist = length(pos - ro);
    let fade = clamp((dist - 7.0) / (120.0 - 7.0), 0.0, 1.0);
    let distContrast = mix(1.0, 0.45, fade);
    let fovFootprint = tBody * scale * tan(radians(uFov()) * 0.5) * 2.0 / max(uResolution().y, 1.0);
    let mipContrast = 1.0 - smoothstep(0.25, 0.95, fovFootprint);
    let contrast = distContrast * mix(1.0, mipContrast, u.renderParams.x);
    let amp = 0.5 * (lightAlbedo - darkAlbedo) * contrast;
    let filtered = mean + sign * amp;
    // Use the actual ray segment, not the camera's height above reference datum.
    let photoFootprint = dist * tan(radians(uFov()) * 0.5) / max(uResolution().y, 1.0);
    let groundTex = sampleGroundTexture(bodyN, photoFootprint);
    hit.t = tBody;
    // Terrain triangle normal when terrain owns the hit; else body-radial. Planet material retained.
    hit.normal = select(bodyN, bodyHit.normal, bodyHit.isTerrain > 0.5);
    hit.color = groundTex * 0.68;
    if (length(groundTex) < 0.001) {
      hit.color = vec3f(filtered);
    }
    hit.reflectivity = 0.0;
    hit.roughness = 0.82;
    hit.emission = 0.0;
    hit.isGravityBody = 1.0;
    hit.isCharacter = 0.0;
    hit.isRing = 0.0;
    hit.uv = vec2f(0.0);
    hit.sphereId = -1.0;
  }
  return SceneTraceResult(hit, tBody);
}

fn traceOpaqueSceneEx(ro: vec3f, rd: vec3f, skipRing: f32) -> Hit {
  return traceOpaqueSceneResult(ro, rd, skipRing).hit;
}








fn sunAtmosphereColor(pos: vec3f) -> vec3f {
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let atmosphereThickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let atmosphereRadius = uGravityBodyRadius() + atmosphereThickness;
  let scaleHeight = BODY_ATMOSPHERE_SCALE_HEIGHT;
  let od = opticalDepthToSun(pos, sunDir, atmosphereRadius, scaleHeight);
  if (od < 0.0) {
    return vec3f(0.0);
  }
  let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
  let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
  return exp(-(betaR + betaM) * od);
}



fn softSunDiffuse(ndotl: f32) -> f32 {
  return max(ndotl, 0.0);
}




fn headlampSpotFactor(pos: vec3f) -> f32 {
  let beamDir = uPlayerLightDir();
  let toSurface = pos - u.playerLightPosIntensity.xyz;
  let axialDist = dot(toSurface, beamDir);
  if (axialDist < 0.02) { return 0.0; }
  let cosAngle = dot(beamDir, normalize(toSurface));
  let cosOuter = uPlayerLightCosOuter();
  if (cosAngle < cosOuter) { return 0.0; }
  // Float32 normalization can put cosAngle above one; keep pow on its real domain.
  let edgeT = clamp((cosAngle - cosOuter) / max(1.0 - cosOuter, 1e-4), 0.0, 1.0);
  let cone = smoothstep(0.0, 0.10, edgeT);
  let radialT = 1.0 - edgeT;
  let lens = 0.68 + 0.32 * pow(radialT, 1.12);
  let lampRadius = uHeadlampRadius();
  let penumbra = smoothstep(
    cosOuter - lampRadius / max(axialDist, 0.08),
    cosOuter + lampRadius * 0.35 / max(axialDist, 0.08),
    cosAngle
  );
  let distAtt = 1.0 / (1.0 + 0.10 * axialDist + 0.012 * axialDist * axialDist);
  return cone * lens * penumbra * distAtt;
}

fn shadeInternal(ro: vec3f, rd: vec3f, hit: Hit, allowMainShadows: f32, allowPlayerShadows: f32) -> vec3f {
  if (hit.emission > 0.001) { return hit.color * hit.emission; }
  let pos = ro + rd * hit.t;
  var groundSurface = 1.0 - smoothstep(2.0, 12.0, abs(heightAboveGravityBody(pos)));
  if (hit.isCharacter > 0.5) {
    groundSurface = 1.0 - smoothstep(0.5, 4.0, abs(heightAboveGravityBody(pos)));
  }
  var ambient = 0.0;
  if (u.flags2.x > 1.5) {
    ambient = 0.04 + 0.20 * max(hit.normal.y, 0.0);
  } else if (u.flags2.x > 0.5) {
    ambient = select(0.18, 0.10, uUseLabMaterials() > 0.5);
  }
  if (hit.isCharacter > 0.5 && uUseLabMaterials() > 0.5) {
    ambient = max(ambient, 0.38);
  }
  var outCol = hit.color * ambient;
  if (u.playerLightPosIntensity.w > 0.001) {
    let pL = u.playerLightPosIntensity.xyz - pos;
    let pDir = pL / max(length(pL), 0.05);
    let pDiff = max(dot(hit.normal, pDir), 0.0);
    let spot = headlampSpotFactor(pos);
    var pShadow = 1.0;
    if (allowPlayerShadows > 0.5 && pDiff > 0.0001 && spot > 0.0) {
      pShadow = headlampShadow(pos, hit.normal);
    }
    let pLight = pDiff * pShadow * spot * u.playerLightPosIntensity.w * 2.4;
    outCol = outCol + hit.color * u.playerLightColor.xyz * pLight;
  }
  if (lineLightCount() > 0) {
    var lineLightCol = shadeLineLights(pos, hit.normal, hit.color, allowMainShadows);
    if (hit.isCharacter > 0.5) {
      lineLightCol = lineLightCol * 1.8;
    }
    outCol = outCol + lineLightCol;
  }
  let sunDir = normalize(u.sunDirIntensity.xyz);
  if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001) {
    let sunDiff = softSunDiffuse(dot(hit.normal, sunDir));
    if (sunDiff > 0.0001) {
      var sunShadow = 1.0;
      if (allowMainShadows > 0.5) {
        sunShadow = directionalShadow(pos, hit.normal, sunDir, hit.isGravityBody);
      }
      if (u.atmosphereParams.z > 0.5 && hit.isGravityBody > 0.5 && hit.t > 500.0) {
        let cloudShadowView = smoothstep(5000.0, 50000.0, uCameraHeight());
        let cloudShadow = exp(-cloudOpticalDepth(pos + hit.normal * 8.0, sunDir, -1.0) * 0.00008);
        sunShadow = sunShadow * mix(1.0, cloudShadow, cloudShadowView);
      }
      // A fully occluded solar term contributes nothing; retain the night tail below.
      if (sunShadow != 0.0) {
        var sunColor = vec3f(1.0);
        if (u.atmosphereParams.z > 0.5) {
          sunColor = sunAtmosphereColor(pos);
        }
        outCol = outCol + hit.color * sunColor * sunDiff * sunShadow * solarDiffuseRadianceScale(u.sunDirIntensity.w);
      }
    }
  }
  if (hit.isGravityBody > 0.5) {
    let ndotl = dot(hit.normal, sunDir);
    let nightSide = 1.0 - smoothstep(-0.08, 0.12, ndotl);
    let deepNight = 1.0 - smoothstep(-0.26, 0.02, ndotl);
    outCol = outCol * mix(1.0, 0.18, deepNight);
    let cityLights = sampleNightTexture(hit.normal);
    let cityLuma = dot(cityLights, vec3f(0.299, 0.587, 0.114));
    let cityMask = smoothstep(0.025, 0.22, cityLuma);
    let cityView = smoothstep(50000.0, 180000.0, uCameraHeight());
    let cityEmission = cityLights * vec3f(1.0, 0.78, 0.48) * cityMask * nightSide * cityView * 5.5;
    outCol = outCol + cityEmission;
  }
  return outCol;
}

fn shadeHit(ro: vec3f, rd: vec3f, hit: Hit) -> vec3f {
  return shadeInternal(ro, rd, hit, 1.0, 1.0);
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

fn waterSecondaryNextFloat(value: f32, direction: f32) -> f32 {
  if (direction == 0.0) { return value; }
  if (value == 0.0) {
    return bitcast<f32>(select(0x80000001u, 1u, direction > 0.0));
  }
  let bits = bitcast<u32>(value);
  if ((value > 0.0) == (direction > 0.0)) { return bitcast<f32>(bits + 1u); }
  return bitcast<f32>(bits - 1u);
}

// Height-field up is the projection direction. Outward rounding makes the
// displacement representable; the actual field sign, not a guessed epsilon,
// admits the launch. w=0 is an explicit unsupported launch, never a sky miss.
fn waterSecondaryLaunch(interfacePos: vec3f, inWater: bool) -> vec4f {
  let side = select(1.0, -1.0, inWater);
  let direction = waterUp() * side;
  var point = interfacePos;
  var clearance = WATER_SEC_BIAS;
  for (var attempt = 0u; attempt < 4u; attempt++) {
    let local = waterLocal(point);
    let height = waterSurface[3] + waterWaveSample(local.xz).x;
    let residual = local.y - height;
    point = point - waterUp() * residual;
    let shifted = point + direction * clearance;
    let candidate = vec3f(waterSecondaryNextFloat(shifted.x, direction.x),
      waterSecondaryNextFloat(shifted.y, direction.y), waterSecondaryNextFloat(shifted.z, direction.z));
    let check = waterLocal(candidate);
    let checkHeight = waterSurface[3] + waterWaveSample(check.xz).x;
    if (all(abs(candidate) < vec3f(3.402823466e38)) && side * (check.y - checkHeight) > 0.0) {
      return vec4f(candidate, 1.0);
    }
    point = candidate;
    clearance *= 2.0;
  }
  return vec4f(point, 0.0);
}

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

fn waterSecondaryEmptyHit() -> Hit {
  var h: Hit;
  h.t = -1.0;
  h.normal = vec3f(0.0);
  h.color = vec3f(0.0);
  h.reflectivity = 0.0;
  h.roughness = 0.0;
  h.emission = 0.0;
  h.isGravityBody = 0.0;
  h.isCharacter = 0.0;
  h.isRing = 0.0;
  h.isWater = 0.0;
  h.uv = vec2f(0.0);
  h.sphereId = -1.0;
  return h;
}

fn waterSecondaryInactiveLeaf() -> WaterSecondaryLeaf {
  var leaf: WaterSecondaryLeaf;
  leaf.ro = vec3f(0.0);
  leaf.rd = vec3f(0.0);
  leaf.hit = waterSecondaryEmptyHit();
  leaf.waterPath = 0.0;
  leaf.weight = 0.0;
  leaf.status = WATER_SEC_INACTIVE;
  return leaf;
}

fn waterSecondaryMakeLeaf(ro: vec3f, rd: vec3f, hit: Hit, waterPath: f32, weight: f32, status: u32) -> WaterSecondaryLeaf {
  var leaf: WaterSecondaryLeaf;
  leaf.ro = ro;
  leaf.rd = rd;
  leaf.hit = hit;
  leaf.waterPath = waterPath;
  leaf.weight = weight;
  leaf.status = status;
  return leaf;
}

fn waterSecondaryWaveHit(t: f32, n: vec3f) -> Hit {
  var h = waterSecondaryEmptyHit();
  h.t = t;
  h.normal = n;
  h.isWater = 1.0;
  return h;
}

// Stable radial exit only — never a cylindrical dielectric interface.
fn waterSecondaryRadialExitT(ro: vec3f, rd: vec3f) -> f32 {
  let o = waterLocal(ro);
  let d = waterLocalDirection(rd);
  let radius = waterSurface[4];
  let a = dot(d.xz, d.xz);
  let major = max(abs(o.x), abs(o.z));
  let minor = min(abs(o.x), abs(o.z));
  let c = fma(major - radius, major + radius, minor * minor);
  if (a < 1.0e-12) { return -1.0; }
  if (c > 0.0) { return -1.0; }
  let b = dot(o.xz, d.xz);
  let discriminant = b * b - a * c;
  if (discriminant < 0.0) { return -1.0; }
  let root = sqrt(discriminant);
  let q = -b - select(-root, root, b >= 0.0);
  var tFar: f32;
  if (abs(q) < 1.0e-12) { tFar = -b / a; }
  else { tFar = max(q / a, c / q); }
  if (tFar > WATER_SEC_BIAS) { return tFar; }
  return -1.0;
}

fn waterSecondaryOutsideRadius(p: vec3f) -> bool {
  let local = waterLocal(p);
  return length(local.xz) >= waterSurface[4];
}

// Up-directed side admission may shift the ray sideways. Recover its actual
// backward surface crossing in local meters; dot(displacement, rd) is not travel.
// A failed/grazing solve is unsupported, not an invented attenuation distance.
fn waterSecondaryLaunchAdvance(ro: vec3f, rd: vec3f, inWater: bool) -> vec2f {
  if (!inWater) { return vec2f(0.0, 1.0); }
  let o = waterLocal(ro);
  let d = waterLocalDirection(rd);
  let initialWave = waterWaveSample(o.xz);
  let initialDerivative = d.y - dot(initialWave.yz, d.xz);
  let curvature = waterWaveCurvatureBound() * dot(d.xz, d.xz);
  if (!(length(o.xz) < waterSurface[4]) || !(o.y < waterSurface[3] + initialWave.x)) {
    return vec2f(0.0);
  }
  var t = 0.0;
  for (var i = 0u; i < 4u; i++) {
    let p = o - d * t;
    let wave = waterWaveSample(p.xz);
    let residual = p.y - waterSurface[3] - wave.x;
    let derivative = d.y - dot(wave.yz, d.xz);
    if (!(derivative < -1.0e-7) || !(abs(t) < 3.402823466e38)) { break; }
    let correction = residual / derivative;
    let candidateT = t + correction;
    let pathTolerance = waterRootDistanceTolerance();
    if (candidateT >= 0.0 && abs(correction) <= pathTolerance) {
      let candidate = o - d * candidateT;
      // Convex disk endpoints contain the segment. The global curvature bound
      // keeps the backward segment monotone, excluding skipped earlier roots.
      if (length(p.xz) < waterSurface[4]
          && length(candidate.xz) < waterSurface[4]
          && initialDerivative + curvature * (candidateT + pathTolerance) < -1.0e-7) {
        return vec2f(candidateT, 1.0);
      }
      return vec2f(0.0);
    }
    t += correction;
    if (!(t >= 0.0)) { break; }
  }
  return vec2f(0.0);
}

fn waterSecondarySegmentPath(inWater: bool, segmentT: f32, prior: f32, advance: f32) -> f32 {
  if (inWater) { return prior + segmentT + advance; }
  return prior;
}

// Checked root-status event pick shared by initial and child consumers.
// 0 miss, 1 opaque, 2 wave, 3 radial, 4 exhausted terminal, 5 invalid.
// EXHAUSTED: known opaque/radial strictly before unresolved.x may win; else 4.
// INVALID never collapses to miss/sky. HIT/MISS keep opaque exact-tie precedence.
fn waterSecondarySelectSurfaceEvent(status: u32, waveT: f32, unresolvedLo: f32, opaqueT: f32, radialT: f32) -> u32 {
  if (status == WATER_SURFACE_INVALID) { return 5u; }
  if ((status == WATER_SURFACE_HIT && (!waterSurfaceFinite(waveT) || !(waveT > 0.0)))
      || (status == WATER_SURFACE_EXHAUSTED && (!waterSurfaceFinite(unresolvedLo) || unresolvedLo < 0.0))) { return 5u; }
  let opaqueValid = opaqueT >= 0.0;
  let radialValid = radialT > 0.0;
  if (status == WATER_SURFACE_EXHAUSTED) {
    var bestKind = 4u;
    var bestT = 1.0e30;
    if (opaqueValid && opaqueT < unresolvedLo) { bestKind = 1u; bestT = opaqueT; }
    if (radialValid && radialT < unresolvedLo && radialT < bestT) { bestKind = 3u; bestT = radialT; }
    return bestKind;
  }
  if (status != WATER_SURFACE_HIT && status != WATER_SURFACE_MISS) { return 5u; }
  let waveValid = (status == WATER_SURFACE_HIT) && (waveT > 0.0);
  var bestKind = 0u;
  var bestT = 1.0e30;
  if (opaqueValid) { bestKind = 1u; bestT = opaqueT; }
  if (waveValid && waveT < bestT) { bestKind = 2u; bestT = waveT; }
  if (waveValid && waveT == bestT && bestKind != 1u) { bestKind = 2u; }
  if (radialValid && radialT < bestT) { bestKind = 3u; bestT = radialT; }
  return bestKind;
}

fn waterSecondaryDielectric(rd: vec3f, geometricNormal: vec3f, ior: f32, reflectDir: ptr<function, vec3f>, transmitDir: ptr<function, vec3f>, fresnel: ptr<function, f32>, exiting: ptr<function, bool>) -> bool {
  var n = geometricNormal;
  *exiting = dot(rd, n) > 0.0;
  n = select(n, -n, *exiting);
  let eta = select(1.0 / ior, ior, *exiting);
  let cosI = clamp(-dot(rd, n), 0.0, 1.0);
  let sinT2 = eta * eta * (1.0 - cosI * cosI);
  *reflectDir = reflect(rd, n);
  *fresnel = 1.0;
  *transmitDir = *reflectDir;
  if (sinT2 >= 1.0) { return false; }
  let cosT = sqrt(max(0.0, 1.0 - sinT2));
  let ni = select(1.0, ior, *exiting);
  let nt = select(ior, 1.0, *exiting);
  let rs = (ni * cosI - nt * cosT) / max(ni * cosI + nt * cosT, 1.0e-6);
  let rp = (nt * cosI - ni * cosT) / max(nt * cosI + ni * cosT, 1.0e-6);
  *fresnel = clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
  *transmitDir = normalize(eta * rd + (eta * cosI - cosT) * n);
  return true;
}

fn waterSecondaryResolveChild(interfacePos: vec3f, rd: vec3f, inWater: bool, priorWaterPath: f32, weight: f32) -> WaterSecondaryLeaf {
  let launch = waterSecondaryLaunch(interfacePos, inWater);
  let ro = launch.xyz;
  if (launch.w < 0.5) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_UNSUPPORTED);
  }
  let pathLaunch = waterSecondaryLaunchAdvance(ro, rd, inWater);
  if (pathLaunch.y < 0.5) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_UNSUPPORTED);
  }
  let advance = pathLaunch.x;
  if (inWater && waterSecondaryOutsideRadius(ro)) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_UNSUPPORTED);
  }
  let opaque = traceOpaqueSceneEx(ro, rd, 0.0);
  let surface = queryWaterSurface(ro, rd);
  var radialT = -1.0;
  if (inWater) { radialT = waterSecondaryRadialExitT(ro, rd); }
  let bestKind = waterSecondarySelectSurfaceEvent(surface.status, surface.hit.x, surface.unresolved.x, opaque.t, radialT);
  if (bestKind == 5u) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_UNSUPPORTED);
  }
  if (bestKind == 4u) {
    // Unresolved interval: keep prior path only. Launch advance is real travel to
    // ro, but fabricating segment attenuation across an unknown root is forbidden.
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_EXHAUSTED);
  }
  if (bestKind == 1u) {
    return waterSecondaryMakeLeaf(ro, rd, opaque, waterSecondarySegmentPath(inWater, opaque.t, priorWaterPath, advance), weight, WATER_SEC_OPAQUE);
  }
  if (bestKind == 2u) {
    // Budget: one wave already consumed on the parent secondary ray — never shade through.
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryWaveHit(surface.hit.x, surface.hit.yzw), waterSecondarySegmentPath(inWater, surface.hit.x, priorWaterPath, advance), weight, WATER_SEC_EXHAUSTED);
  }
  if (bestKind == 3u) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), waterSecondarySegmentPath(inWater, radialT, priorWaterPath, advance), weight, WATER_SEC_UNSUPPORTED);
  }
  if (!inWater) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_SKY);
  }
  return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_UNSUPPORTED);
}

fn traceWaterSecondaryGeometry(interfacePos: vec3f, rd: vec3f, inWater: bool) -> WaterSecondaryExpansion {
  var out: WaterSecondaryExpansion;
  out.leaves[0] = waterSecondaryInactiveLeaf();
  out.leaves[1] = waterSecondaryInactiveLeaf();
  let launch = waterSecondaryLaunch(interfacePos, inWater);
  let ro = launch.xyz;
  if (launch.w < 0.5) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_UNSUPPORTED);
    return out;
  }
  let pathLaunch = waterSecondaryLaunchAdvance(ro, rd, inWater);
  if (pathLaunch.y < 0.5) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_UNSUPPORTED);
    return out;
  }
  let advance = pathLaunch.x;
  if (inWater && waterSecondaryOutsideRadius(ro)) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_UNSUPPORTED);
    return out;
  }
  let opaque = traceOpaqueSceneEx(ro, rd, 0.0);
  let surface = queryWaterSurface(ro, rd);
  var radialT = -1.0;
  if (inWater) { radialT = waterSecondaryRadialExitT(ro, rd); }
  let bestKind = waterSecondarySelectSurfaceEvent(surface.status, surface.hit.x, surface.unresolved.x, opaque.t, radialT);

  if (bestKind == 5u) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_UNSUPPORTED);
    return out;
  }
  if (bestKind == 4u) {
    // Same prior-only policy as the child: no fabricated path across unresolved roots.
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_EXHAUSTED);
    return out;
  }
  if (bestKind == 1u) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, opaque, waterSecondarySegmentPath(inWater, opaque.t, 0.0, advance), 1.0, WATER_SEC_OPAQUE);
    return out;
  }
  if (bestKind == 3u) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), waterSecondarySegmentPath(inWater, radialT, 0.0, advance), 1.0, WATER_SEC_UNSUPPORTED);
    return out;
  }
  if (bestKind == 0u) {
    if (!inWater) {
      out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_SKY);
    } else {
      out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_UNSUPPORTED);
    }
    return out;
  }

  let pos = ro + rd * surface.hit.x;
  let prior = waterSecondarySegmentPath(inWater, surface.hit.x, 0.0, advance);
  let ior = waterSurface[6];
  var reflectDir = vec3f(0.0);
  var transmitDir = vec3f(0.0);
  var fresnel = 1.0;
  var exiting = false;
  let hasTransmit = waterSecondaryDielectric(rd, surface.hit.yzw, ior, &reflectDir, &transmitDir, &fresnel, &exiting);
  out.leaves[0] = waterSecondaryResolveChild(pos, reflectDir, exiting, prior, fresnel);
  if (hasTransmit) {
    out.leaves[1] = waterSecondaryResolveChild(pos, transmitDir, !exiting, prior, 1.0 - fresnel);
  }
  return out;
}

fn waterSecondaryColor(interfacePos: vec3f, rd: vec3f, inWater: bool) -> vec3f {
  // Geometry expands at most two terminal leaves for this primary secondary ray.
  // Shade opaque terminals only; sky only for verified SKY escape; other statuses
  // contribute zero. Accumulated waterPath attenuates even when the terminal is air.
  let expansion = traceWaterSecondaryGeometry(interfacePos, rd, inWater);
  var color = vec3f(0.0);
  for (var leafIndex = 0u; leafIndex < 2u; leafIndex++) {
    let leaf = expansion.leaves[leafIndex];
    var leafColor = vec3f(0.0);
    if (leaf.status == WATER_SEC_OPAQUE) {
      leafColor = shadeHit(leaf.ro, leaf.rd, leaf.hit);
    } else if (leaf.status == WATER_SEC_SKY) {
      leafColor = getSkyColor(leaf.rd);
    }
    leafColor *= waterAttenuation(leaf.waterPath);
    color += leaf.weight * leafColor;
  }
  return color;
}
fn composeWaterColor(ro: vec3f, rd: vec3f, hit: Hit) -> vec4f {
  let exiting = dot(rd, hit.normal) > 0.0;
  let n = select(hit.normal, -hit.normal, exiting);
  let ior = waterSurface[6];
  let eta = select(1.0 / ior, ior, exiting);
  let cosI = clamp(-dot(rd, n), 0.0, 1.0);
  let sinT2 = eta * eta * (1.0 - cosI * cosI);
  let pos = ro + rd * hit.t;
  let reflectedDirection = reflect(rd, n);
  var transmittedDirection = reflectedDirection;
  var fresnel = 1.0;
  var rayCount = 1u;
  if (sinT2 < 1.0) {
    let cosT = sqrt(max(0.0, 1.0 - sinT2));
    let ni = select(1.0, ior, exiting);
    let nt = select(ior, 1.0, exiting);
    let rs = (ni * cosI - nt * cosT) / max(ni * cosI + nt * cosT, 1.0e-6);
    let rp = (nt * cosI - ni * cosT) / max(nt * cosI + ni * cosT, 1.0e-6);
    fresnel = clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
    transmittedDirection = normalize(eta * rd + (eta * cosI - cosT) * n);
    rayCount = 2u;
  }
  // One lighting call site for both physical rays limits duplicated shader IR.
  // The dynamic count retains a single reflected ray under total internal reflection.
  // Primary Fresnel weights stay here; secondary terminal weights live in geometry leaves.
  var color = vec3f(0.0);
  for (var rayIndex = 0u; rayIndex < rayCount; rayIndex++) {
    let transmitted = rayIndex == 1u;
    let direction = select(reflectedDirection, transmittedDirection, transmitted);
    let inWater = select(exiting, !exiting, transmitted);
    let weight = select(fresnel, 1.0 - fresnel, transmitted);
    color += weight * waterSecondaryColor(pos, direction, inWater);
  }
  if (exiting) { color *= waterAttenuation(hit.t); }
  return vec4f(color, hit.t);
}
fn attenuatePrimaryWater(ro: vec3f, hit: Hit, color: vec3f) -> vec3f {
  if (hit.t > 0.0 && hit.isWater < 0.5 && waterContains(ro)) {
    return color * waterAttenuation(hit.t);
  }
  return color;
}


fn diskSample(index: i32) -> vec2f {
  if (index == 0) { return vec2f(-0.326, -0.406); }
  if (index == 1) { return vec2f(-0.840, -0.074); }
  if (index == 2) { return vec2f(-0.696, 0.457); }
  if (index == 3) { return vec2f(-0.203, 0.621); }
  if (index == 4) { return vec2f(0.962, -0.195); }
  if (index == 5) { return vec2f(0.473, -0.480); }
  if (index == 6) { return vec2f(0.519, 0.767); }
  if (index == 7) { return vec2f(0.185, -0.893); }
  if (index == 8) { return vec2f(0.507, 0.064); }
  if (index == 9) { return vec2f(0.896, 0.412); }
  if (index == 10) { return vec2f(-0.322, -0.933); }
  return vec2f(-0.792, -0.598);
}

fn diskBasis(dir: vec3f) -> mat3x3f {
  let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(dir.y) > 0.92);
  let right = normalize(cross(helper, dir));
  let up = normalize(cross(dir, right));
  return mat3x3f(right, up, dir);
}

fn directionalSphereBlock(pos: vec3f, lightDir: vec3f, center: vec3f, radius: f32) -> bool {
  let toSphere = center - pos;
  let along = dot(toSphere, lightDir);
  if (along <= 0.0) { return false; }
  let perp2 = max(dot(toSphere, toSphere) - along * along, 0.0);
  let r = radius + 0.01;
  return perp2 <= r * r;
}


fn sphereSilhouetteBlock(pos: vec3f, lightDir: vec3f, center: vec3f, radius: f32) -> bool {
  let toSphere = center - pos;
  let along = dot(toSphere, lightDir);
  if (along <= 0.0) { return false; }
  let perp2 = max(dot(toSphere, toSphere) - along * along, 0.0);
  let r = radius + 0.02;
  return perp2 <= r * r;
}

fn shadowRayOrigin(pos: vec3f, normal: vec3f, lightDir: vec3f) -> vec3f {
  let n = select(vec3f(0.0, 1.0, 0.0), normal, length(normal) > 0.25);
  return pos + n * 0.035 + lightDir * 0.003;
}



fn headlampShadowBlocked(ro: vec3f, lightDir: vec3f, distToLight: f32) -> bool {
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let tS = intersectSphere(ro, lightDir, s.centerRadius.xyz, s.centerRadius.w);
    if (tS > 0.015 && tS < distToLight - 0.02) { return true; }
  }
  for (var b = 0; b < boxCount(); b = b + 1) {
    if (boxes[b].axisZReflectivity.w < 0.0) { continue; }
    let h = intersectBox(ro, lightDir, boxes[b]);
    if (h.t > 0.015 && h.t < distToLight - 0.02) { return true; }
  }
  if (characterShadowBlocked(ro, lightDir, distToLight - 0.02)) { return true; }
  let tP = intersectGravityBody(ro, lightDir);
  if (tP > 0.015 && tP < distToLight - 0.02) { return true; }
  return false;
}

fn headlampSphereVisibilityAnalytic(pos: vec3f, ro: vec3f, lightDir: vec3f, distToLight: f32, lightAngularRadius: f32) -> f32 {
  var visibility = 1.0;
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    if (sphereSilhouetteBlock(pos, lightDir, s.centerRadius.xyz, s.centerRadius.w)) {
      return 0.0;
    }
    let toSphere = s.centerRadius.xyz - ro;
    let dist = length(toSphere);
    let radius = s.centerRadius.w;
    if (dist < radius * 0.85 || dist >= distToLight) { continue; }
    let sphereDir = toSphere / dist;
    let forward = dot(sphereDir, lightDir);
    if (forward <= 0.0) { continue; }
    let blockerRadius = radius / max(dist, radius + 0.0001);
    let separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
    let inner = abs(blockerRadius - lightAngularRadius);
    let outer = blockerRadius + lightAngularRadius;
    let covered = 1.0 - smoothstep(inner, outer, separation);
    visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
    if (visibility <= 0.001) { return 0.0; }
  }
  return visibility;
}

fn headlampBoxVisibilityAnalytic(pos: vec3f, ro: vec3f, lightDir: vec3f, distToLight: f32, lightAngularRadius: f32) -> f32 {
  var visibility = 1.0;
  for (var b = 0; b < boxCount(); b = b + 1) {
    let boxPrim = boxes[b];
    if (boxPrim.axisZReflectivity.w < 0.0) { continue; }
    let h = intersectBox(ro, lightDir, boxPrim);
    if (h.t <= 0.015 || h.t >= distToLight - 0.02) { continue; }

    let c = boxPrim.centerHalfX.xyz;
    let ax = normalize(boxPrim.axisXHalfY.xyz) * boxPrim.centerHalfX.w;
    let ay = normalize(boxPrim.axisYHalfZ.xyz) * boxPrim.axisXHalfY.w;
    let az = normalize(boxPrim.axisZReflectivity.xyz) * boxPrim.axisYHalfZ.w;
    let boxExtent = max(max(length(ax), length(ay)), length(az));
    let toBox = c - pos;
    let boxDist = length(toBox);
    if (boxDist < boxExtent * 0.5) { return 0.0; }
    let boxDir = toBox / boxDist;
    let forward = dot(boxDir, lightDir);
    if (forward <= 0.0) { continue; }
    let blockerRadius = boxExtent * 1.15 / max(boxDist, boxExtent + 0.0001);
    let separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
    let inner = abs(blockerRadius - lightAngularRadius);
    let outer = blockerRadius + lightAngularRadius;
    let covered = 1.0 - smoothstep(inner, outer, separation);
    visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
    if (visibility <= 0.001) { return 0.0; }
  }
  return visibility;
}

fn headlampShadow(pos: vec3f, normal: vec3f) -> f32 {
  if (u.flags0.y < 0.5) { return 1.0; }

  let lightPos = u.playerLightPosIntensity.xyz;
  let toLight = lightPos - pos;
  let distToLight = length(toLight);
  if (distToLight < 0.04) { return 1.0; }
  let lightDir = toLight / distToLight;
  let ro = shadowRayOrigin(pos, normal, lightDir);
  let lampRadius = max(uHeadlampRadius(), 0.01);

  if (u.flags0.z < 0.5) {
    if (headlampShadowBlocked(ro, lightDir, distToLight)) { return 0.0; }
    return 1.0;
  }

  if (u.flags0.z < 2.5) {
    var visibility = 0.0;
    let sampleCount = 4;
    let basis = diskBasis(lightDir);
    let diskRight = basis[0];
    let diskUp = basis[1];
    for (var i = 0; i < sampleCount; i = i + 1) {
      let ds = diskSample(i);
      let d = normalize(ds) * sqrt(length(ds));
      let lp = lightPos + (diskRight * d.x + diskUp * d.y) * lampRadius;
      let sampleL = lp - pos;
      let sampleDist = length(sampleL);
      let sampleDir = sampleL / sampleDist;
      let sampleRo = shadowRayOrigin(pos, normal, sampleDir);
      if (!headlampShadowBlocked(sampleRo, sampleDir, sampleDist)) {
        visibility = visibility + 1.0;
      }
    }
    return visibility / f32(sampleCount);
  }

  let lightAngularRadius = lampRadius / max(distToLight, lampRadius + 0.0001);
  var visibility = headlampSphereVisibilityAnalytic(pos, ro, lightDir, distToLight, lightAngularRadius);
  visibility = visibility * headlampBoxVisibilityAnalytic(pos, ro, lightDir, distToLight, lightAngularRadius);
  if (characterShadowBlocked(ro, lightDir, distToLight - 0.02)) { return 0.0; }
  let tP = intersectGravityBody(ro, lightDir);
  if (tP > 0.015 && tP < distToLight - 0.02) { return 0.0; }
  return clamp(visibility, 0.0, 1.0);
}


fn shadeLineLights(pos: vec3f, normal: vec3f, surfColor: vec3f, allowShadows: f32) -> vec3f {
  return vec3f(0.0);
}


fn directionalShadow(pos: vec3f, normal: vec3f, lightDir: vec3f, receiverIsGravityBody: f32) -> f32 {
  if (u.flags0.y < 0.5) { return 1.0; }
  let ro = pos + normal * 0.025 + lightDir * 0.002;
  if (u.flags0.z < 0.5) {
    for (var b = 0; b < boxCount(); b = b + 1) {
      let h = intersectBox(ro, lightDir, boxes[b]);
      if (h.t > 0.0) { return 0.0; }
    }
    for (var i = 0; i < sphereCount(); i = i + 1) {
      let s = spheres[i];
      if (receiverIsGravityBody > 0.5) {
        if (directionalSphereBlock(pos, lightDir, s.centerRadius.xyz, s.centerRadius.w)) { return 0.0; }
      } else {
        let tS = intersectSphere(ro, lightDir, s.centerRadius.xyz, s.centerRadius.w);
        if (tS > 0.0) { return 0.0; }
      }
    }
    if (receiverIsGravityBody < 0.5) {
      let tP = intersectGravityBody(ro, lightDir);
      if (tP > 0.0) { return 0.0; }
    }
    if (characterShadowBlocked(ro, lightDir, 1.0e20)) {
      return 0.0;
    }
    return 1.0;
  }
  if (u.flags0.z < 2.5) {
    var visibility = 0.0;
    var sampleCount = 10;
    let sunRadius = max(u.atmosphereParams.y, 0.00001);
    let basis = diskBasis(lightDir);
    let diskRight = basis[0];
    let diskUp = basis[1];
    for (var i = 0; i < 12; i = i + 1) {
      if (i >= sampleCount) { break; }
      var d: vec2f;
      let ds = diskSample(i);
      d = normalize(ds) * sqrt(length(ds));
      let dir = normalize(lightDir + (diskRight * d.x + diskUp * d.y) * sunRadius);
      let sampleRo = pos + normal * 0.025 + dir * 0.002;
      var blocked = false;
      for (var b = 0; b < boxCount(); b = b + 1) {
        let h = intersectBox(sampleRo, dir, boxes[b]);
        if (h.t > 0.015) { blocked = true; break; }
      }
      if (!blocked) {
        for (var sIdx = 0; sIdx < sphereCount(); sIdx = sIdx + 1) {
          let s = spheres[sIdx];
          if (receiverIsGravityBody > 0.5) {
            if (directionalSphereBlock(pos, dir, s.centerRadius.xyz, s.centerRadius.w)) { blocked = true; break; }
          } else {
            let tS = intersectSphere(sampleRo, dir, s.centerRadius.xyz, s.centerRadius.w);
            if (tS > 0.0) { blocked = true; break; }
          }
        }
      }
      if (!blocked && receiverIsGravityBody < 0.5) {
        let tP = intersectGravityBody(sampleRo, dir);
        if (tP > 0.0) { blocked = true; }
      }
      if (!blocked && characterShadowBlocked(sampleRo, dir, 1.0e20)) {
        blocked = true;
      }
      if (!blocked) { visibility = visibility + 1.0; }
    }
    return visibility / f32(sampleCount);
  }
  let sunRadius = max(u.atmosphereParams.y, 0.00001);
  var visibility = 1.0;
  var boxVisibility = 0.0;
  let basis = diskBasis(lightDir);
  let diskRight = basis[0];
  let diskUp = basis[1];
  for (var sampleIdx = 0; sampleIdx < 12; sampleIdx = sampleIdx + 1) {
    let ds = diskSample(sampleIdx);
    let d = normalize(ds) * sqrt(length(ds));
    let dir = normalize(lightDir + (diskRight * d.x + diskUp * d.y) * sunRadius);
    let sampleRo = pos + normal * 0.025 + dir * 0.002;
    var blocked = false;
    for (var b = 0; b < boxCount(); b = b + 1) {
      let h = intersectBox(sampleRo, dir, boxes[b]);
      if (h.t > 0.015) { blocked = true; break; }
    }
    if (!blocked) { boxVisibility = boxVisibility + 1.0; }
  }
  visibility = visibility * (boxVisibility / 12.0);
  if (visibility <= 0.001) { return 0.0; }
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let toSphere = s.centerRadius.xyz - ro;
    let dist = length(toSphere);
    let radius = s.centerRadius.w;
    if (dist < radius * 0.85) { continue; }
    let sphereDir = toSphere / dist;
    let forward = dot(sphereDir, lightDir);
    if (forward <= 0.0) { continue; }
    let blockerRadius = radius / max(dist, radius + 0.0001);
    let separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
    let inner = abs(blockerRadius - sunRadius);
    let outer = blockerRadius + sunRadius;
    let covered = 1.0 - smoothstep(inner, outer, separation);
    visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
    if (visibility <= 0.001) { return 0.0; }
  }
  if (characterShadowBlocked(ro, lightDir, 1.0e20)) {
    return 0.0;
  }
  return clamp(visibility, 0.0, 1.0);
}


@compute @workgroup_size(8, 8)
fn directMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  var lit = vec3f(0.0);
  if (hit.t < 0.0) {
    lit = getPrimarySkyColor(rd);
  } else if (hit.isWater > 0.5) {
    lit = composeWaterColor(camPos, rd, hit).rgb;
  } else if (hit.isRing > 0.5) {
    lit = hit.color;
  } else {
    lit = shadeHit(camPos, rd, hit);
  }
  lit = attenuatePrimaryWater(camPos, hit, lit);
  textureStore(litColor, pixel, vec4f(lit, 1.0));
}
