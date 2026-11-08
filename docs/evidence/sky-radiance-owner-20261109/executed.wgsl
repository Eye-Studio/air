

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













fn sphereCount() -> i32 { return i32(u.params0.w + 0.5); }
fn boxCount() -> i32 { return i32(u.lightColor.w + 0.5); }
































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












































// Upper-hemisphere local sky radiance only; no irradiance/visibility encoding.
// Requires size >= vec2u(1u, 2u), unit directions and an orthonormal frame.
// The duplicated zenith nodes must contain identical radiance.


// mu < 0 returns a domain-rejection sentinel, not sky radiance. Callers that
// accept general directions MUST use their exact atmosphere fallback there.
fn diffuseSkyFieldSample(field: texture_2d<f32>, direction: vec3f, east: vec3f, up: vec3f, north: vec3f) -> vec3f {
  let mu = dot(direction, up);
  if (mu < 0.0) { return vec3f(0.0); }
  let size = textureDimensions(field, 0);
  let e = dot(direction, east);
  let n = dot(direction, north);
  var phi = 0.0;
  // Avoid undefined atan2(0, 0) at the pole; choose its canonical x=0 node.
  if (e != 0.0 || n != 0.0) { phi = atan2(n, e); }
  let turns = phi / 6.283185307179586;
  let x = fract(turns) * f32(size.x);
  let y = sqrt(clamp(mu, 0.0, 1.0)) * f32(size.y - 1u);
  let xFloor = floor(x);
  let x0 = u32(xFloor) % size.x;
  let x1 = (x0 + 1u) % size.x;
  let y0 = min(u32(floor(y)), size.y - 1u);
  let y1 = min(y0 + 1u, size.y - 1u);
  let a = textureLoad(field, vec2i(i32(x0), i32(y0)), 0).rgb;
  let b = textureLoad(field, vec2i(i32(x1), i32(y0)), 0).rgb;
  let c = textureLoad(field, vec2i(i32(x0), i32(y1)), 0).rgb;
  let d = textureLoad(field, vec2i(i32(x1), i32(y1)), 0).rgb;
  return mix(mix(a, b, x - xFloor), mix(c, d, x - xFloor), y - f32(y0));
}

struct HouseSkyFieldConfig { origin:vec4f, east:vec4f, up:vec4f, north:vec4f }
@group(1) @binding(13) var<uniform> houseSkyFieldConfig:HouseSkyFieldConfig;
@group(1) @binding(12) var houseSkyFieldRead:texture_2d<f32>;

struct HouseSkyRay { origin:vec4f, direction:vec4f }
@group(1) @binding(10) var<storage,read> houseSkyRays:array<HouseSkyRay>;
@group(1) @binding(11) var<storage,read_write> houseSkyResults:array<vec4f>;
@compute @workgroup_size(32) fn houseSkyMain(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;
 if(i>=arrayLength(&houseSkyRays)){return;}
 let ro=houseSkyRays[i].origin.xyz;
 let rd=normalize(houseSkyRays[i].direction.xyz);
 var visible=1.0;
 for(var b=0;b<boxCount();b=b+1){
  if(intersectBox(ro,rd,boxes[b]).t>0.0){visible=0.0;break;}
 }
 for(var s=0;s<sphereCount();s=s+1){
  if(spheres[s].centerRadius.w>0.0 && intersectSphere(ro,rd,spheres[s].centerRadius.xyz,spheres[s].centerRadius.w)>0.0){visible=0.0;break;}
 }
 let sky=diffuseSkyFieldSample(houseSkyFieldRead,rd,houseSkyFieldConfig.east.xyz,houseSkyFieldConfig.up.xyz,houseSkyFieldConfig.north.xyz);
 houseSkyResults[2u*i]=vec4f(sky*visible,visible);
 houseSkyResults[2u*i+1u]=vec4f(sky,1.0);
}