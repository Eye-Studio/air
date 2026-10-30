
struct GlassTileParams { origin: vec2u, extent: vec2u, }
@group(2) @binding(1) var<uniform> glassTile: GlassTileParams;






// Relative engine radiometry: retain the existing unit-albedo Lambertian
// reference. Irradiance E = pi * L at normal incidence; phases use E, not L.
const SOLAR_DIFFUSE_PER_UNIT: f32 = 0.06;
const SOLAR_IRRADIANCE_PER_UNIT: f32 = SOLAR_DIFFUSE_PER_UNIT * 3.141592653589793;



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
















fn uResolution() -> vec2f { return u.resolutionEyeTime.xy; }
fn uEyeOffsetX() -> f32 { return u.resolutionEyeTime.z; }

fn uCamPos() -> vec3f { return u.camPosFov.xyz; }
fn uBodyCenter() -> vec3f { return u.bodyCenterRadius.xyz; }
fn uCameraHeight() -> f32 { return u.bodyCenterRadius.w; }
fn uGravityBodyRadius() -> f32 { return u.characterParams.y; }






fn uFov() -> f32 { return u.camPosFov.w; }









fn uCamForward() -> vec3f { return normalize(u.cameraForward.xyz); }
fn uCamRight() -> vec3f { return normalize(u.cameraRight.xyz); }
fn uCamUp() -> vec3f { return normalize(u.cameraUp.xyz); }







// Shared by active Standard and Pro. Packed character weight is quantized in Pro.




struct PointHeightFrame {
  anchor: vec4f, east: vec4f, north: vec4f, up: vec4f,
  grid: vec4f, projection: vec4f, gradient: vec4f, contract: vec4f,
}
fn pointHeightCoordinate(frame: PointHeightFrame, position: vec3f) -> vec2f {
  let q = position - frame.anchor.xyz;
  let x = dot(q, frame.east.xyz);
  let y = dot(q, frame.north.xyz);
  let z = frame.anchor.w + dot(q, frame.up.xyz);
  let s = frame.projection.x;
  let c = frame.projection.y;
  let h = c * z - s * y;
  if (h <= 0.0) { return vec2f(-1e20); }
  let correction = x * x / (sqrt(h * h + x * x) + h);
  return frame.grid.xy + vec2f(atan2(x, h), atan2(y - s * correction, z + c * correction)) * frame.grid.zw;
}
fn pointHeightSample(offset: u32,
  frame: PointHeightFrame, coordinate: vec2f) -> vec2f {
  let size = vec2u(u32(frame.east.w), u32(frame.north.w));
  if (any(size < vec2u(3u)) || any(size > vec2u(1025u))) { return vec2f(0.0); }
  let count = size.x * size.y;
  let available = arrayLength(&globalRelief);
  if (offset > available || count > available - offset) { return vec2f(0.0); }
  let last = vec2f(size - vec2u(1u));
  if (any(coordinate < vec2f(0.0)) || any(coordinate > last)) { return vec2f(0.0); }
  let a = vec2u(floor(coordinate));
  let b = min(a + vec2u(1u), size - vec2u(1u));
  let f = fract(coordinate);
  let rowA = mix(globalRelief[offset + a.y * size.x + a.x], globalRelief[offset + a.y * size.x + b.x], f.x);
  let rowB = mix(globalRelief[offset + b.y * size.x + a.x], globalRelief[offset + b.y * size.x + b.x], f.x);
  let edge = min(coordinate, last - coordinate);
  let weight = smoothstep(vec2f(0.0), vec2f(frame.up.w), edge);
  return vec2f(mix(rowA, rowB, f.y), weight.x * weight.y);
}

// Header16 + global EPSG:4326 heights + optional bounded fine residency.
@group(0) @binding(18) var<storage, read> globalRelief: array<f32>;

const GLOBAL_RELIEF_HDR: i32 = 16;
const GLOBAL_RELIEF_MAX_W: f32 = 4320.0;
const GLOBAL_RELIEF_MAX_H: f32 = 2160.0;
const GLOBAL_RELIEF_MAX_STEPS: i32 = 192;
const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;

fn globalReliefIndexOk(idx: i32) -> bool {
  return idx >= 0 && u32(idx) < arrayLength(&globalRelief);
}

fn globalReliefHeaderOk() -> bool {
  if (!globalReliefIndexOk(GLOBAL_RELIEF_HDR - 1)) { return false; }
  let version = globalRelief[0];
  let enabled = globalRelief[1];
  let w = globalRelief[2];
  let h = globalRelief[3];
  let minH = globalRelief[4];
  let maxH = globalRelief[5];
  let L = globalRelief[6];
  if (version != version || enabled != enabled || w != w || h != h) { return false; }
  if (minH != minH || maxH != maxH || L != L) { return false; }
  if ((version != 1.0 && version != 2.0 && version != 3.0 && version != 4.0) || enabled <= 0.5) { return false; }
  if (w != floor(w) || h != floor(h)) { return false; }
  if (w < 2.0 || w > GLOBAL_RELIEF_MAX_W || h < 2.0 || h > GLOBAL_RELIEF_MAX_H) { return false; }
  if (!(L >= 1.0 && L <= 10000.0) || maxH < minH || minH < -12000.0 || maxH > 10000.0) { return false; }
  if (!(abs(globalRelief[7]) <= 12000.0 && abs(globalRelief[8]) <= 12000.0)) { return false; }
  let need = u32(GLOBAL_RELIEF_HDR) + u32(w) * u32(h);
  if (arrayLength(&globalRelief) < need) { return false; }
  var parentVersion = version;
  var cameraPointer = globalRelief[15];
  var parentEnd = arrayLength(&globalRelief);
  if (version == 3.0 || version == 4.0) {
    let raw = globalRelief[15];
    if (!(raw >= f32(need) && raw == floor(raw) && raw <= f32(arrayLength(&globalRelief)))) { return false; }
    let d = u32(raw);
    if (arrayLength(&globalRelief) - d < 40u) { return false; }
    parentVersion = globalRelief[d]; cameraPointer = globalRelief[d + 1u]; parentEnd = d;
    let fw = globalRelief[d + 11u]; let fh = globalRelief[d + 15u];
    if (!(fw >= 3.0 && fw <= 1025.0 && fw == floor(fw) && fh >= 3.0 && fh <= 1025.0 && fh == floor(fh))) { return false; }
    if (globalRelief[d + 2u] != f32(d + 40u) || globalRelief[d + 32u] != 1.0 || globalRelief[d + 33u] != 3855.0
      || !(globalRelief[d + 3u] >= 1.0 && globalRelief[d + 3u] <= L) || !(globalRelief[d + 36u] > 0.0)
      || arrayLength(&globalRelief) < d + 40u + u32(fw) * u32(fh)) { return false; }
    if (version == 4.0) {
      let rawCamera = globalRelief[d + 37u];
      let actorEnd = d + 40u + u32(fw) * u32(fh);
      if (rawCamera != f32(actorEnd) || arrayLength(&globalRelief) < actorEnd + 40u) { return false; }
      let c = actorEnd;
      let cw = globalRelief[c + 11u]; let ch = globalRelief[c + 15u];
      if (!(cw >= 3.0 && cw <= 1025.0 && cw == floor(cw) && ch >= 3.0 && ch <= 1025.0 && ch == floor(ch))
        || globalRelief[c + 2u] != f32(c + 40u) || globalRelief[c + 32u] != 1.0 || globalRelief[c + 33u] != 3855.0
        || globalRelief[c] != parentVersion || globalRelief[c + 1u] != cameraPointer || globalRelief[c + 3u] != globalRelief[d + 3u]
        || !(globalRelief[c + 36u] > 0.0) || arrayLength(&globalRelief) < c + 40u + u32(cw) * u32(ch)
        || globalRelief[c + 37u] != 0.0 || globalRelief[c + 38u] != 0.0 || globalRelief[c + 39u] != 0.0
        || !(globalRelief[d + 38u] >= 1.0 && globalRelief[d + 38u] <= 64.0 && globalRelief[d + 38u] == floor(globalRelief[d + 38u]))
        || !(globalRelief[d + 39u] >= globalRelief[d + 3u] && globalRelief[d + 39u] <= L)) { return false; }
    }
  }
  if (parentVersion != 1.0 && parentVersion != 2.0) { return false; }
  let fineOffset = globalRelief[9];
  if (fineOffset == 0.0) { return parentVersion == 1.0 && cameraPointer == 0.0 && (version < 3.0 || parentEnd == need); }
  let primaryOk = fineOffset == f32(need) && globalRelief[10] == 602.0
    && globalRelief[11] >= 0.0 && globalRelief[11] < 72.0 && globalRelief[11] == floor(globalRelief[11])
    && globalRelief[12] >= 1.0 && globalRelief[12] <= 33.0 && globalRelief[12] == floor(globalRelief[12])
    && globalRelief[13] == 0.5 && globalRelief[14] == 10800.0
    && arrayLength(&globalRelief) >= need + 602u * 602u;
  if (!primaryOk) { return false; }
  if (parentVersion == 1.0) { return cameraPointer == 0.0 && (version < 3.0 || parentEnd == need + 602u * 602u); }
  let descriptor = need + 602u * 602u;
  if (cameraPointer != f32(descriptor) || parentEnd < descriptor + 7u + 602u * 602u
    || (version >= 3.0 && parentEnd != descriptor + 7u + 602u * 602u)) { return false; }
  return globalRelief[descriptor] == f32(descriptor + 7u) && globalRelief[descriptor + 1u] == 602.0
    && globalRelief[descriptor + 2u] >= 0.0 && globalRelief[descriptor + 2u] < 72.0
    && globalRelief[descriptor + 2u] == floor(globalRelief[descriptor + 2u])
    && globalRelief[descriptor + 3u] >= 1.0 && globalRelief[descriptor + 3u] <= 33.0
    && globalRelief[descriptor + 3u] == floor(globalRelief[descriptor + 3u])
    && globalRelief[descriptor + 4u] == 0.5 && globalRelief[descriptor + 5u] == 10800.0
    && globalRelief[descriptor + 6u] == 0.5;
}

fn globalReliefEnabled() -> bool {
  return globalReliefHeaderOk();
}

fn globalReliefReadElev(idx: i32) -> f32 {
  if (!globalReliefIndexOk(idx)) { return 0.0; }
  return globalRelief[idx];
}

fn globalReliefWrapX(cx: i32, width: i32) -> i32 {
  // Keep remainder operands nonnegative on every backend, including at ix=-1.
  // -1-cx also stays representable when cx is the minimum signed integer.
  if (cx < 0) { return width - 1 - ((-1 - cx) % width); }
  return cx % width;
}

fn globalReliefTexel(cx: i32, cy: i32, width: i32, height: i32) -> f32 {
  let yy = clamp(cy, 0, height - 1);
  return globalReliefReadElev(GLOBAL_RELIEF_HDR + yy * width + globalReliefWrapX(cx, width));
}

fn globalReliefCoarseHeight(lat: f32, lon: f32) -> f32 {
  let w = globalRelief[2];
  let h = globalRelief[3];
  let northPole = globalRelief[7];
  let southPole = globalRelief[8];
  let width = i32(w);
  let height = i32(h);
  var lonN = lon + 180.0;
  lonN = lonN - 360.0 * floor(lonN / 360.0);
  if (lonN < 0.0) { lonN = lonN + 360.0; }
  let x = lonN / 360.0 * w - 0.5;
  let rawY = (90.0 - lat) / 180.0 * h - 0.5;
  let y = clamp(rawY, 0.0, h - 1.0);
  let ix = i32(floor(x));
  let iy = i32(floor(y));
  let fx = x - f32(ix);
  let fy = y - f32(iy);
  if (rawY < 0.0) {
    let row0 = globalReliefTexel(ix, 0, width, height) * (1.0 - fx)
      + globalReliefTexel(ix + 1, 0, width, height) * fx;
    return northPole + (row0 - northPole) * (rawY + 0.5) * 2.0;
  }
  if (rawY > h - 1.0) {
    let rowS = globalReliefTexel(ix, height - 1, width, height) * (1.0 - fx)
      + globalReliefTexel(ix + 1, height - 1, width, height) * fx;
    return southPole + (rowS - southPole) * (h - 0.5 - rawY) * 2.0;
  }
  let rowA = globalReliefTexel(ix, iy, width, height) * (1.0 - fx)
    + globalReliefTexel(ix + 1, iy, width, height) * fx;
  let rowB = globalReliefTexel(ix, min(height - 1, iy + 1), width, height) * (1.0 - fx)
    + globalReliefTexel(ix + 1, min(height - 1, iy + 1), width, height) * fx;
  return rowA * (1.0 - fy) + rowB * fy;
}

fn globalReliefFineCoordinate(lat: f32, lon: f32) -> vec2f {
  var east = lon + 180.0 - globalRelief[11] * 5.0;
  east = east - 360.0 * floor(east / 360.0);
  return vec2f(east, 90.0 - globalRelief[12] * 5.0 - lat);
}

fn globalReliefFineWeight(coordinate: vec2f) -> f32 {
  if (globalRelief[9] == 0.0 || any(coordinate <= vec2f(0.0)) || any(coordinate >= vec2f(10.0))) { return 0.0; }
  let edges = min(coordinate, vec2f(10.0) - coordinate);
  let weights = smoothstep(vec2f(0.0), vec2f(0.5), edges);
  return weights.x * weights.y;
}

fn globalReliefPrimaryHeight(lat: f32, lon: f32) -> f32 {
  let coarse = globalReliefCoarseHeight(lat, lon);
  if (globalRelief[9] == 0.0) { return coarse; }
  let coordinate = globalReliefFineCoordinate(lat, lon);
  let weight = globalReliefFineWeight(coordinate);
  if (weight <= 0.0) { return coarse; }
  let cell = coordinate * 60.0 + vec2f(0.5);
  let ij = vec2i(floor(cell));
  let f = fract(cell);
  let offset = i32(globalRelief[9]) + ij.y * 602 + ij.x;
  let rowA = mix(globalReliefReadElev(offset), globalReliefReadElev(offset + 1), f.x);
  let rowB = mix(globalReliefReadElev(offset + 602), globalReliefReadElev(offset + 603), f.x);
  return mix(coarse, mix(rowA, rowB, f.y), weight);
}

fn globalReliefCameraCoordinate(lat: f32, lon: f32) -> vec2f {
  let descriptor = globalReliefCameraDescriptor();
  var east = lon + 180.0 - globalRelief[descriptor + 2u] * 5.0;
  east = east - 360.0 * floor(east / 360.0);
  return vec2f(east, 90.0 - globalRelief[descriptor + 3u] * 5.0 - lat);
}

fn globalReliefCameraHeight(lat: f32, lon: f32, coarse: f32) -> f32 {
  let descriptor = globalReliefCameraDescriptor();
  let coordinate = globalReliefCameraCoordinate(lat, lon);
  if (any(coordinate <= vec2f(0.0)) || any(coordinate >= vec2f(10.0))) { return coarse; }
  let edges = min(coordinate, vec2f(10.0) - coordinate);
  let weights = smoothstep(vec2f(0.0), vec2f(0.5), edges);
  let cell = coordinate * 60.0 + vec2f(0.5);
  let ij = vec2i(floor(cell));
  let f = fract(cell);
  let offset = i32(globalRelief[descriptor]) + ij.y * 602 + ij.x;
  let rowA = mix(globalReliefReadElev(offset), globalReliefReadElev(offset + 1), f.x);
  let rowB = mix(globalReliefReadElev(offset + 602), globalReliefReadElev(offset + 603), f.x);
  return mix(coarse, mix(rowA, rowB, f.y), weights.x * weights.y);
}

fn globalReliefSampleHeight(lat: f32, lon: f32) -> f32 {
  if (globalReliefParentVersion() != 2.0) { return globalReliefPrimaryHeight(lat, lon); }
  let coordinate = globalReliefFineCoordinate(lat, lon);
  let outsideLon = select(min(coordinate.x - 10.0, 360.0 - coordinate.x), 0.0, coordinate.x <= 10.0);
  let outsideLat = max(max(-coordinate.y, coordinate.y - 10.0), 0.0);
  let mask = smoothstep(0.0, 0.5, length(vec2f(outsideLon, outsideLat)));
  // Camera detail is zero throughout the primary actor-owned support.
  if (mask <= 0.0) { return globalReliefPrimaryHeight(lat, lon); }
  let coarse = globalReliefCoarseHeight(lat, lon);
  return coarse + (globalReliefCameraHeight(lat, lon, coarse) - coarse) * mask;
}

fn globalReliefRadialAltitude(pos: vec3f) -> f32 {
  let R = uGravityBodyRadius();
  let up = normalize(uCamPos() - uBodyCenter());
  let d = pos - uCamPos();
  let vertical = dot(d, up);
  let tangent = d - up * vertical;
  let camH = uCameraHeight() + vertical;
  let tt = dot(tangent, tangent);
  return (camH * (2.0 * R + camH) + tt) / (sqrt((R + camH) * (R + camH) + tt) + R);
}

fn globalReliefParentVersion() -> f32 {
  if (globalRelief[0] >= 3.0) { return globalRelief[u32(globalRelief[15])]; }
  return globalRelief[0];
}
fn globalReliefCameraDescriptor() -> u32 {
  if (globalRelief[0] >= 3.0) { return u32(globalRelief[u32(globalRelief[15]) + 1u]); }
  return u32(globalRelief[15]);
}
fn globalReliefPointVector(offset: u32) -> vec4f {
  return vec4f(globalRelief[offset], globalRelief[offset + 1u], globalRelief[offset + 2u], globalRelief[offset + 3u]);
}
fn globalReliefPointFrameAt(descriptor: u32) -> PointHeightFrame {
  let f = descriptor + 4u;
  return PointHeightFrame(globalReliefPointVector(f), globalReliefPointVector(f + 4u),
    globalReliefPointVector(f + 8u), globalReliefPointVector(f + 12u), globalReliefPointVector(f + 16u),
    globalReliefPointVector(f + 20u), globalReliefPointVector(f + 24u), globalReliefPointVector(f + 28u));
}
fn globalReliefPointFrame() -> PointHeightFrame {
  return globalReliefPointFrameAt(u32(globalRelief[15]));
}
fn globalReliefPointSampleAt(descriptor: u32, pos: vec3f) -> vec2f {
  let frame = globalReliefPointFrameAt(descriptor);
  return pointHeightSample(u32(globalRelief[descriptor + 2u]), frame, pointHeightCoordinate(frame, pos));
}
fn globalReliefPointSample(pos: vec3f) -> vec2f {
  return globalReliefPointSampleAt(u32(globalRelief[15]), pos);
}
fn globalReliefPointDistanceAt(d: u32, pos: vec3f) -> f32 {
  return length(pos - globalReliefPointVector(d + 4u).xyz) - globalRelief[d + 36u];
}

fn globalReliefPointTraceDistance(d: u32, pos: vec3f) -> f32 {
  let broad = globalReliefPointDistanceAt(d, pos);
  if (broad > 1.0) { return broad; }
  let frame = globalReliefPointFrameAt(d);
  let coordinate = pointHeightCoordinate(frame, pos);
  let last = vec2f(frame.east.w, frame.north.w) - vec2f(1.0);
  let outside = max(max(-coordinate, coordinate - last), vec2f(0.0));
  if (all(outside <= vec2f(0.0))) { return -1.0; }
  let latitude = atan2(frame.projection.x, frame.projection.y) + (coordinate.y - frame.grid.y) / frame.grid.w;
  let angular = min(outside / abs(frame.grid.zw), vec2f(1.57079632679));
  // Cone/meridian distances bound entry to the angular support even inside
  // its much larger broad-phase ball. Account for frame roundoff explicitly.
  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;
  return radius * max(sin(angular.y), max(0.0, cos(latitude) - 0.00001) * sin(angular.x)) - 2.0;
}
fn globalReliefIntervalProduct(a: vec2f, b: vec2f) -> vec2f {
  let p = vec4f(a.x * b.x, a.x * b.y, a.y * b.x, a.y * b.y);
  return vec2f(min(min(p.x, p.y), min(p.z, p.w)), max(max(p.x, p.y), max(p.z, p.w)));
}
fn globalReliefPointLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32) -> vec3f {
  let frame = globalReliefPointFrameAt(d);
  let coordinate = pointHeightCoordinate(frame, pos);
  let size = vec2u(u32(frame.east.w), u32(frame.north.w));
  let last = vec2f(size - vec2u(1u));
  let lower = clamp(floor(coordinate) - vec2f(1.0), vec2f(0.0), last - vec2f(3.0));
  let upper = lower + vec2f(3.0);
  if (any(coordinate - lower <= vec2f(0.125)) || any(upper - coordinate <= vec2f(0.125))) { return vec3f(-1.0, 0.0, 0.0); }
  let first = vec2u(lower);
  if (any(first + vec2u(3u) >= size)) { return vec3f(-1.0, 0.0, 0.0); }
  let cosine = cos(abs(atan2(frame.projection.x, frame.projection.y)) + frame.grid.y / abs(frame.grid.w));
  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;
  let edge = min(coordinate - lower, upper - coordinate) / abs(frame.grid.zw);
  let reach = radius * min(sin(edge.y), cosine * sin(edge.x)) - 2.0;
  // A local domain cannot improve a step already certified beyond its edge.
  // Avoid both fine-node loads and unnecessary cell-by-cell traversal there.
  if (reach <= safeDistance) { return vec3f(-1.0, 0.0, 0.0); }
  let data = u32(globalRelief[d + 2u]);
  var dx = vec2f(1e30, -1e30); var dy = vec2f(1e30, -1e30); var previous = vec4f(0.0);
  var heights = vec2f(1e30, -1e30);
  for (var y = 0u; y < 4u; y++) {
    let row = globalReliefPointVector(data + (first.y + y) * size.x + first.x);
    heights = vec2f(min(heights.x, min(min(row.x, row.y), min(row.z, row.w))), max(heights.y, max(max(row.x, row.y), max(row.z, row.w))));
    let deltaX = row.yzw - row.xyz;
    dx = vec2f(min(dx.x, min(min(deltaX.x, deltaX.y), deltaX.z)), max(dx.y, max(max(deltaX.x, deltaX.y), deltaX.z)));
    if (y > 0u) { let delta = row - previous; dy = vec2f(min(dy.x, min(min(delta.x, delta.y), min(delta.z, delta.w))), max(dy.y, max(max(delta.x, delta.y), max(delta.z, delta.w)))); }
    previous = row;
  }
  // Bilinear derivatives lie between adjacent node differences. Bound their
  // signed contribution along this ray, including basis/radius variation in
  // the entire local rectangle, rather than charging its worst slope in every
  // direction (which stalls almost-tangent rays above otherwise empty cells).
  let span = (upper - lower) / abs(frame.grid.zw);
  let latitude = atan2(frame.projection.x, frame.projection.y) + (coordinate.y - frame.grid.y) / frame.grid.w;
  let cosMin = max(0.000001, cos(abs(latitude) + span.y) - 0.00001);
  let cosMax = min(1.0, cos(max(0.0, abs(latitude) - span.y)) + 0.00001);
  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.0001;
  let blendAxes = (lower < vec2f(frame.up.w)) | (upper > last - vec2f(frame.up.w));
  if (any(blendAxes)) {
    // The transition belt is the same radial blend, not an independent plane.
    // Bound the local point/parent difference and the smoothstep gradient.
    let parentSlope = sqrt(max(0.0, globalRelief[d + 3u] * globalRelief[d + 3u] - 1.0));
    let ll = globalReliefLatLon(globalReliefDirection(pos));
    let parentHeight = globalReliefSampleHeight(ll.x, ll.y);
    let delta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight)) + parentSlope * outer * length(span);
    let fineSlope = length(vec2f(max(abs(dx.x), abs(dx.y)) * frame.grid.z / cosMin,
      max(abs(dy.x), abs(dy.y)) * abs(frame.grid.w))) / radius;
    let blendSlope = 1.5 * delta / (frame.up.w * radius) * length(select(vec2f(0.0), abs(frame.grid.zw) / vec2f(cosMin, 1.0), blendAxes));
    let slope = max(parentSlope, fineSlope) + blendSlope;
    return vec3f(sqrt(1.0 + slope * slope) * 1.001, reach, 0.0);
  }
  let direction = globalReliefDirection(pos);
  let east = normalize(cross(vec3f(0.0, 1.0, 0.0), direction));
  let north = cross(direction, east);
  let rdLen = length(rd);
  let eastSpeed = globalReliefIntervalProduct(vec2f(dot(rd, east)) + vec2f(-1.0, 1.0) * span.x * rdLen,
    vec2f(1.0 / (outer * cosMax), 1.0 / (radius * cosMin)));
  let northSpeed = globalReliefIntervalProduct(vec2f(dot(rd, north)) + vec2f(-1.0, 1.0) * (span.x + span.y) * rdLen,
    vec2f(1.0 / outer, 1.0 / radius));
  let longitudeRate = globalReliefIntervalProduct(dx * frame.grid.z, eastSpeed);
  let latitudeRate = globalReliefIntervalProduct(dy.yx * frame.grid.w, northSpeed);
  let radialRate = vec2f(dot(rd, direction)) + vec2f(-1.0, 1.0) * (span.x + span.y) * rdLen;
  let derivative = radialRate - longitudeRate.yx - latitudeRate.yx;
  return vec3f((max(abs(derivative.x), abs(derivative.y)) * 1.001 + 0.0001 * rdLen) / rdLen, reach, 1.0);
}
fn globalReliefPointActorMask(pos: vec3f) -> f32 {
  let frame = globalReliefPointFrame();
  let coordinate = pointHeightCoordinate(frame, pos);
  let last = vec2f(frame.east.w, frame.north.w) - vec2f(1.0);
  let moat = globalRelief[u32(globalRelief[15]) + 38u];
  let outside = min(max(max(-coordinate, coordinate - last), vec2f(0.0)), vec2f(moat));
  return smoothstep(0.0, moat, length(outside));
}

fn globalReliefDirection(pos: vec3f) -> vec3f {
  let up = normalize(uCamPos() - uBodyCenter());
  let d = pos - uCamPos();
  return normalize(up * (uGravityBodyRadius() + uCameraHeight()) + d);
}

fn globalReliefLatLon(dir: vec3f) -> vec2f {
  return vec2f(degrees(asin(clamp(dir.y, -1.0, 1.0))), degrees(atan2(dir.x, dir.z)));
}

fn globalReliefField(pos: vec3f) -> f32 {
  let ll = globalReliefLatLon(globalReliefDirection(pos));
  var height = globalReliefSampleHeight(ll.x, ll.y);
  if (globalRelief[0] >= 3.0) {
    let parentHeight = height;
    let sample = globalReliefPointSample(pos);
    height = mix(height, sample.x, sample.y);
    if (globalRelief[0] == 4.0) {
      let camera = globalReliefPointSampleAt(u32(globalRelief[u32(globalRelief[15]) + 37u]), pos);
      height += (camera.x - parentHeight) * camera.y * globalReliefPointActorMask(pos);
    }
  }
  return globalReliefRadialAltitude(pos) - height;
}

// w distinguishes a ray-direction bound from a spatial Lipschitz bound.

fn parentERPDirectionalTrace(pos: vec3f, rd: vec3f, ll: vec2f,
  field: f32, parentBound: f32, tangentSpeed: f32, pointDistance: f32) -> vec2f {
  let invalid = vec2f(-1.0, 0.0);
  if (globalRelief[0] != 3.0 || globalReliefParentVersion() != 1.0
    || globalRelief[9] <= 0.0 || globalRelief[10] != 602.0) { return invalid; }
  let rdLen = length(rd);
  // Keep the positive-field guard; interior/near-band starts fall back.
  if (!(rdLen > 1e-12 && rdLen < 1e20 && field > 0.05 && field < 1e20
    && parentBound >= 1.0 && parentBound <= 10000.0 && pointDistance > 1.0)) { return invalid; }
  let direction = globalReliefDirection(pos);
  if (!(abs(direction.y) < 0.999999)) { return invalid; }
  let currentHeight = globalReliefRadialAltitude(pos);
  if (!(abs(currentHeight) < 1e20 && currentHeight >= globalRelief[4] - 4.0
    && currentHeight <= globalRelief[5] + 4.0)) { return invalid; }
  let rate = min(parentBound * rdLen,
    rdLen + sqrt(max(0.0, parentBound * parentBound - 1.0)) * tangentSpeed);
  if (!(rate > 0.0 && rate < 1e20)) { return invalid; }
  let coordinate = globalReliefFineCoordinate(ll.x, ll.y) * 60.0 + vec2f(0.5);
  if (!all(abs(coordinate) < vec2f(1e6))) { return invalid; }
  let lower = floor(coordinate) - vec2f(1.0);
  let upper = lower + vec2f(3.0);
  // Weight one throughout the full rectangle, not merely at this position.
  if (any(lower < vec2f(30.5)) || any(upper > vec2f(570.5))) { return invalid; }
  let first = vec2u(lower);
  let data = u32(globalRelief[9]);
  if (data > arrayLength(&globalRelief)
    || 602u * 602u > arrayLength(&globalRelief) - data) { return invalid; }
  let cellsPerRadian = 60.0 * 57.29577951308232;
  let span = (upper - lower) / cellsPerRadian;
  let latitude = radians(ll.x);
  let cosine = max(0.0, cos(abs(latitude) + span.y) - 0.00001);
  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.999;
  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.001;
  if (!(radius > 0.0 && outer >= radius && outer < 1e20 && cosine > 0.000001)) { return invalid; }
  let edge = min(coordinate - lower, upper - coordinate) / cellsPerRadian;
  let localReach = radius * min(sin(edge.y), cosine * sin(edge.x)) - 2.0;
  let reach = min(pointDistance, localReach);
  let safeDistance = abs(field) / rate * rdLen;
  // Reject before the sixteen fine-node reads, as in the point-local helper.
  if (!(reach > 1.0 && reach > safeDistance)) { return invalid; }
  var dx = vec2f(1e30, -1e30);
  var dy = vec2f(1e30, -1e30);
  var previous = vec4f(0.0);
  for (var y = 0u; y < 4u; y++) {
    let at = data + (first.y + y) * 602u + first.x;
    let row = globalReliefPointVector(at);
    if (!(all(row >= vec4f(-12000.0)) && all(row <= vec4f(10000.0)))) { return invalid; }
    let deltaX = row.yzw - row.xyz;
    dx = vec2f(min(dx.x, min(min(deltaX.x, deltaX.y), deltaX.z)),
      max(dx.y, max(max(deltaX.x, deltaX.y), deltaX.z)));
    if (y > 0u) {
      let delta = row - previous;
      dy = vec2f(min(dy.x, min(min(delta.x, delta.y), min(delta.z, delta.w))),
        max(dy.y, max(max(delta.x, delta.y), max(delta.z, delta.w))));
    }
    previous = row;
  }
  let east = normalize(cross(vec3f(0.0, 1.0, 0.0), direction));
  let north = cross(direction, east);
  let cosMin = max(0.000001, cos(abs(latitude) + span.y) - 0.00001);
  let cosMax = min(1.0, cos(max(0.0, abs(latitude) - span.y)) + 0.00001);
  let eastSpeed = globalReliefIntervalProduct(vec2f(dot(rd, east)) + vec2f(-1.0, 1.0) * span.x * rdLen,
    vec2f(1.0 / (outer * cosMax), 1.0 / (radius * cosMin)));
  let northSpeed = globalReliefIntervalProduct(vec2f(dot(rd, north)) + vec2f(-1.0, 1.0) * (span.x + span.y) * rdLen,
    vec2f(1.0 / outer, 1.0 / radius));
  let longitudeRate = globalReliefIntervalProduct(dx * cellsPerRadian, eastSpeed);
  // ERP Y increases south: negate AND reverse the ordered node-delta interval.
  let latitudeRate = globalReliefIntervalProduct(dy.yx * (-cellsPerRadian), northSpeed);
  let radialRate = vec2f(dot(rd, direction)) + vec2f(-1.0, 1.0) * (span.x + span.y) * rdLen;
  let derivative = radialRate - longitudeRate.yx - latitudeRate.yx;
  let bound = (max(abs(derivative.x), abs(derivative.y)) * 1.001 + 0.0001 * rdLen) / rdLen;
  if (!(bound > 0.0 && bound < 10000.0 && bound * rdLen < rate)) { return invalid; }
  return vec2f(bound, reach);
}
fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f { capturedReliefQueries++;
  if (globalRelief[0] >= 3.0) {
    let d = u32(globalRelief[15]);
    var distance = globalReliefPointTraceDistance(d, pos);
    var localDescriptor = d;
    if (globalRelief[0] == 4.0) {
      let camera = u32(globalRelief[d + 37u]);
      let cameraDistance = globalReliefPointTraceDistance(camera, pos);
      if (distance <= 1.0 && cameraDistance > 1.0) {
        let field = globalReliefField(pos);
        let bound = globalRelief[d + 39u];
        let rate = min(bound * length(rd), length(rd) + sqrt(max(0.0, bound * bound - 1.0)) * tangentSpeed);
        let local = globalReliefPointLocalTrace(d, pos, rd, min(cameraDistance, abs(field) / rate * length(rd)));
        if (local.x > 0.0 && local.y > 1.0) { return vec4f(field, min(bound, local.x), min(cameraDistance, local.y), local.z); }
        return vec4f(field, bound, cameraDistance, 0.0);
      }
      // A distant camera window has no actor moat in its entire root support.
      // Overlapping windows retain their certified combined bound.
      let actorFrame = globalReliefPointFrame();
      let moat = uGravityBodyRadius() * globalRelief[d + 38u] * (1.0 / actorFrame.grid.z + 1.0 / abs(actorFrame.grid.w)) + 8.0;
      let separate = length(globalReliefPointVector(d + 4u).xyz - globalReliefPointVector(camera + 4u).xyz)
        > globalRelief[d + 36u] + globalRelief[camera + 36u] + moat;
      localDescriptor = select(0u, camera, distance > 1.0 && cameraDistance <= 1.0 && separate);
      distance = min(distance, cameraDistance);
    }
    if (distance > 1.0) {
      let ll = globalReliefLatLon(globalReliefDirection(pos));
      let parentField = globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y);
      let parentBound = globalRelief[u32(globalRelief[15]) + 3u];
      let localERP = parentERPDirectionalTrace(pos, rd, ll, parentField, parentBound, tangentSpeed, distance);
      if (localERP.x > 0.0) {
        return vec4f(parentField, min(parentBound, localERP.x), min(distance, localERP.y), 1.0);
      }
      return vec4f(parentField, parentBound, distance, 0.0);
    }
    if (localDescriptor > 0u) {
      let field = globalReliefField(pos);
      let bound = globalRelief[6];
      let rate = min(bound * length(rd), length(rd) + sqrt(max(0.0, bound * bound - 1.0)) * tangentSpeed);
      let local = globalReliefPointLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd));
      if (local.x > 0.0 && local.y > 1.0) { return vec4f(field, min(bound, local.x), local.y, local.z); }
      return vec4f(field, bound, 1e30, 0.0);
    }
  }
  return vec4f(globalReliefField(pos), globalRelief[6], 1e30, 0.0);
}



fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  let miss = -1.0;
  if (!globalReliefEnabled()) { return miss; }
  let R = uGravityBodyRadius();
  if (R < 0.5) { return miss; }
  let maxH = globalRelief[5];
  let shell = intersectGravityBodyShellRange(ro, rd, R + maxH);
  var tEnter = max(minT, shell.x);
  let tExit = min(maxT, shell.y);
  if (tEnter < 0.0) { tEnter = 0.0; }
  if (!(tEnter <= tExit)) { return miss; }
  let rdLen = length(rd);
  if (!(rdLen > 1.0e-12)) { return miss; }
  // Ray angular momentum is constant along a straight ray. Before the first
  // surface root r >= R+minHeight, so this bounds its tangential speed without
  // applying the worst terrain slope to the radial component as well.
  var tangentSpeed = 0.0;
  if (globalRelief[0] >= 3.0) {
    let bodyRayOrigin = normalize(uCamPos() - uBodyCenter()) * (R + uCameraHeight()) + ro - uCamPos();
    tangentSpeed = min(rdLen, length(cross(bodyRayOrigin, rd)) / (R + globalRelief[4]));
  }
  let stepLimit = select(GLOBAL_RELIEF_MAX_STEPS, 1024, globalRelief[0] >= 3.0);
  var t = tEnter;
  var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);
  var f = trace.x;
  var retryConservative = false;
  if (abs(f) <= max(0.05, abs(t) * 1.0e-6)) {
    return t;
  }
  for (var i = 0; i < stepLimit; i = i + 1) {
    var rate = trace.y * rdLen;
    if (globalRelief[0] >= 3.0 && trace.w < 0.5) {
      rate = min(rate, rdLen + sqrt(max(0.0, trace.y * trace.y - 1.0)) * tangentSpeed);
    }
    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);
    let stepT = min(abs(f) / rate * factor, trace.z / rdLen);
    var tNext = min(t + stepT, tExit);
    let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);
    let fNext = nextTrace.x;
    // Equal-sign endpoint exclusion balls must overlap to certify the whole
    // enlarged segment. Otherwise retry the original safe step, not a root
    // bracket that could have jumped over an earlier terrain intersection.
    if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0
      && (f * fNext <= 0.0 || abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001)) {
      retryConservative = true;
      continue;
    }
    retryConservative = false;
    let tol = max(0.05, abs(tNext) * 1.0e-6);
    if (abs(fNext) <= tol) {
      return tNext;
    }
    if (f * fNext <= 0.0) {
      let denom = fNext - f;
      var tHit = tNext;
      if (abs(denom) > 1.0e-30) {
        tHit = t - f * (tNext - t) / denom;
      }
      tHit = clamp(tHit, tEnter, tExit);
      return tHit;
    }
    if (tNext >= tExit - 1.0e-12) { return miss; }
    t = tNext;
    f = fNext;
    trace = nextTrace;
  }
  return miss;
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






































// Exact heightfield triangles via XZ DDA. Bounded steps: 2*cells + margin (no full-mesh loop).




// Preserved v1 callables (base 0) for probe / secondary consumers.






























// Precision-aware positive floor for terrain only. Keeps sphere/self-shadow 10mm
// gates unchanged while allowing water secondary (3mm origin shift) to see
// shallow shore bottoms around 10mm instead of a combined ~13mm blind zone.


struct GravityBodyHit {
  t: f32,
  isTerrain: f32,
  normal: vec3f,
};

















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

















@group(1) @binding(0) var gbufHit0: texture_storage_2d<rgba32float, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<rgba16float, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<rgba16float, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<rgba16float, read>;
@group(1) @binding(4) var litColor: texture_storage_2d<rgba16float, read>;
@group(1) @binding(8) var fxScratch: texture_storage_2d<rgba16float, read>;
@group(1) @binding(9) var fxTemp: texture_storage_2d<rgba16float, write>;




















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





















struct SceneTraceResult {
  hit: Hit,
  bodyDistance: f32,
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









































// reflectionMixFactor is shared in ray-header.js.








struct SpecularStageBase {
  applyReflection: f32,
  reflectionFade: f32,
  mixFactor: f32,
  useShaded: f32,
  camPos: vec3f,
  rd: vec3f,
  reflOrigin: vec3f,
  reflDir: vec3f,
  primaryHit: Hit,
  baseColor: vec3f,
}
struct SpecularContinuationLeaf {
  ro: vec3f,
  rd: vec3f,
  hit: Hit,
  useShaded: f32,
  useApprox: f32,
  inWater: f32,
  waterPath: f32,
  status: f32,
  color: vec3f,
  weight: f32,
}
struct SpecularContinuationParent {
  reflected: Hit,
  waterMode: f32,
  exiting: f32,
  fresnel: f32,
  rayCount: f32,
  leaves: array<SpecularContinuationLeaf, 4>,
}
struct SpecularContinuationPixel {
  isSpecular: f32,
  usePassThrough: f32,
  atmosphereDist: f32,
  pad: f32,
  base: SpecularStageBase,
  parent: SpecularContinuationParent,
}
struct SpecularCompactPixel {
  isSpecular: f32,
  usePassThrough: f32,
  atmosphereDist: f32,
  pad: f32,
  base: SpecularStageBase,
  leaf: SpecularContinuationLeaf,
}
@group(2) @binding(0) var<storage, read_write> specularStageRecords: array<SpecularCompactPixel>;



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

fn uFocusDist() -> f32 { return u.camAnglesApertureFocus.w; }

fn uAperture() -> f32 { return u.camAnglesApertureFocus.z; }

var<private> capturedReliefQueries:u32=0u;
struct CapturedReliefRay { origin:vec4f,direction:vec4f }
@group(3) @binding(0) var<storage,read> capturedReliefRays:array<CapturedReliefRay>;
@group(3) @binding(1) var<storage,read_write> capturedReliefResults:array<vec4f>;
@compute @workgroup_size(32) fn capturedReliefMain(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&capturedReliefRays)){return;}
 capturedReliefQueries=0u;
 let pixel=vec2i(capturedReliefRays[id.x].origin.xy);
 let rd=proCameraRay(proScreenUv(pixel,vec2u(uResolution())),vec2f(0.0),0.0);
 let distance=intersectGlobalReliefDistance(uCamPos(),rd,0.01,1.0e12);
 capturedReliefResults[id.x]=vec4f(distance,f32(capturedReliefQueries),0.0,1234.0);
}