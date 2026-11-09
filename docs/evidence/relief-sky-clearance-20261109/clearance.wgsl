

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















// Terrain heightfield packet (EngineTerrainGpuPacket): header + Y grid. Disabled header => no behavior change.

// Water-surface packet (EngineWaterGpuPacket): fixed 32-float header. Disabled => no water behavior.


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



















fn uCamPos() -> vec3f { return u.camPosFov.xyz; }
fn uBodyCenter() -> vec3f { return u.bodyCenterRadius.xyz; }
fn uCameraHeight() -> f32 { return u.bodyCenterRadius.w; }
fn uGravityBodyRadius() -> f32 { return u.characterParams.y; }


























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





fn globalReliefReadElev(idx: i32) -> f32 {
  if (!globalReliefIndexOk(idx)) { return 0.0; }
  return globalRelief[idx];
}

fn globalReliefWrapX(cx: i32, width: i32) -> i32 {
  // Most filtered neighbors are already in range or cross one longitude seam.
  if (width > 0) {
    if (cx >= 0) {
      if (cx < width) { return cx; }
      let next = cx - width;
      if (next < width) { return next; }
    } else if (cx >= -width) {
      return cx + width;
    }
  }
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











































@group(1) @binding(10) var<storage,read> clearancePositions:array<vec4f>;
@group(1) @binding(11) var<storage,read_write> clearanceOutput:array<vec4f>;
@compute @workgroup_size(32) fn reliefSkyClearanceMain(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&clearancePositions)||id.x>=arrayLength(&clearanceOutput)){return;}
  let pos=clearancePositions[id.x].xyz;
  let field=globalReliefField(pos);
  let radial=globalReliefRadialAltitude(pos);
  clearanceOutput[id.x]=vec4f(field,radial,radial-field,1.0);
}
