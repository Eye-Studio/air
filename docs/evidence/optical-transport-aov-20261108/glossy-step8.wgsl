
// Noisy physical aperture estimator building block, not denoising/FPS or
// temporal-policy acceptance. Hashes/trig/F32 are finite approximations.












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

fn uTime() -> f32 { return u.resolutionEyeTime.w; }






























// Shared by active Standard and Pro. Packed character weight is quantized in Pro.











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
























































































fn waterEnabled() -> bool { return waterSurface[0] == 1.0 && waterSurface[1] > 0.5; }
fn waterOrigin() -> vec3f { return vec3f(waterSurface[8], waterSurface[9], waterSurface[10]); }
fn waterEast() -> vec3f { return vec3f(waterSurface[12], waterSurface[13], waterSurface[14]); }
fn waterUp() -> vec3f { return vec3f(waterSurface[16], waterSurface[17], waterSurface[18]); }
fn waterSouth() -> vec3f { return vec3f(waterSurface[20], waterSurface[21], waterSurface[22]); }
fn waterLocal(p: vec3f) -> vec3f {
  let d = p - waterOrigin();
  return vec3f(dot(d, waterEast()), dot(d, waterUp()), dot(d, waterSouth()));
}

fn waterWaveEnergy() -> f32 {
  return (0.2 + 1.8 * waterSurface[7]) * min(waterSurface[30] / 4.0, 3.0);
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










fn attenuatePrimaryWater(ro: vec3f, hit: Hit, color: vec3f) -> vec3f {
  if (hit.t > 0.0 && hit.isWater < 0.5 && waterContains(ro)) {
    return color * waterAttenuation(hit.t);
  }
  return color;
}
















































// reflectionMixFactor is shared in ray-header.js.








struct GlossyStageBase {
  applyReflection: f32,
  reflectionFade: f32,
  mixFactor: f32,
  useShaded: f32,
  initialSamples: f32,
  initialBlur: f32,
  camPos: vec3f,
  rd: vec3f,
  uv: vec2f,
  reflOrigin: vec3f,
  reflDir: vec3f,
  primaryHit: Hit,
  baseColor: vec3f,
}
struct GlossyContinuationLeaf {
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
struct GlossyDrySample {
  hit: Hit,
  sampleDir: vec3f,
  useApprox: f32,
  baseWeight: f32,
  color: vec3f,
}
struct GlossyDryPixel {
  isGlossy: f32,
  usePassThrough: f32,
  atmosphereDist: f32,
  pad: f32,
  rayCount: f32,
  centerHitDist: f32,
  centerIsEmissive: f32,
  blurAmount: f32,
  base: GlossyStageBase,
  samples: array<GlossyDrySample, 6>,
}
@group(2) @binding(0) var<storage, read> glossyStageRecords: array<GlossyDryPixel>;
fn glossySampleReflectionColor(origin: vec3f, sample: GlossyDrySample) -> vec3f {
  var color = sample.color;
  color = attenuatePrimaryWater(origin, sample.hit, color);
  return color;
}
fn glossyStageBlurColor(pixel: GlossyDryPixel) -> vec3f {
  let base = pixel.base;
  let maxReflDist = max(u.params0.x, 0.001);
  var acc = vec3f(0.0);
  var wsum = 0.0;
  for (var i = 0; i < i32(pixel.rayCount); i = i + 1) {
    let sample = pixel.samples[i];
    var col = glossySampleReflectionColor(base.reflOrigin, sample);
    var w = sample.baseWeight;
    if (i > 0) {
      if (sample.hit.t > 0.0) {
        let reflFade = 1.0 - smoothstep(maxReflDist * 0.70, maxReflDist * 1.15, sample.hit.t);
        col = col * reflFade;
      }
      let sampleIsEmissive = sample.hit.emission > 0.001;
      if (pixel.centerHitDist > 0.0 && sample.hit.t > 0.0 && !(pixel.centerIsEmissive > 0.5) && !sampleIsEmissive) {
        let dd = abs(sample.hit.t - pixel.centerHitDist);
        let bilateral = 1.0 - smoothstep(pixel.centerHitDist * 0.18, pixel.centerHitDist * 1.20, dd);
        w = w * max(0.22, bilateral);
      }
    }
    opticalAovColors[u32(i)] = col;
    opticalAovWeights[u32(i)] = w;
    acc = acc + col * w;
    wsum = wsum + w;
  }
  return acc / max(wsum, 0.001);
}
fn glossyStageMix(pixel: GlossyDryPixel) -> vec3f {
  let base = pixel.base;
  if (base.applyReflection < 0.5) { return base.baseColor; }
  let reflColor = attenuatePrimaryWater(base.camPos, base.primaryHit, glossyStageBlurColor(pixel));
  opticalAovReflection = reflColor;
  opticalAovMixWeight = base.mixFactor * 0.9 * base.reflectionFade;
  return mix(base.baseColor, reflColor, base.mixFactor * 0.9 * base.reflectionFade);
}

fn packHitFlags(hit: Hit) -> f32 {
  return hit.isGravityBody + hit.isCharacter * 2.0 + hit.isRing * 4.0 + hit.isWater * 8.0;
}

@group(1) @binding(15) var<storage,read_write> opticalAovOutput:array<vec4f>;
var<private> opticalAovReflection:vec3f;
var<private> opticalAovMixWeight:f32;
var<private> opticalAovColors:array<vec3f,6>;
var<private> opticalAovWeights:array<f32,6>;
@compute @workgroup_size(8,8)
fn opticalTransportAovMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.z!=0u||any(glassTile.extent==vec2u(0u))||any(glassTile.extent>vec2u(128u))){return;}
  let probeDims=(glassTile.extent+7u)/8u;
  if(any(gid.xy>=probeDims)){return;}
  let outputIndex=(gid.y*probeDims.x+gid.x)*32u;
  let outputLength=arrayLength(&opticalAovOutput);
  if(outputIndex>outputLength||outputLength-outputIndex<32u){return;}
  for(var row=0u;row<32u;row++){opticalAovOutput[outputIndex+row]=vec4f(0.0);}
  let resolution=uResolution();
  if(!all(resolution>=vec2f(1.0))||!all(resolution<=vec2f(16384.0))||any(floor(resolution)!=resolution)){return;}
  let size=vec2u(resolution);
  if(any(glassTile.origin>size)||any(glassTile.extent>size-glassTile.origin)){return;}
  let localPixel=gid.xy*8u+vec2u(4u);
  if(any(localPixel>=glassTile.extent)||any(localPixel>=size-glassTile.origin)){return;}
  let recordIndex=localPixel.y*glassTile.extent.x+localPixel.x;
  if(recordIndex>=arrayLength(&glossyStageRecords)){return;}
  let status=glossyStageRecords[recordIndex].isGlossy;
  let passThrough=glossyStageRecords[recordIndex].usePassThrough;
  opticalAovOutput[outputIndex]=vec4f(status,passThrough,0.0,0.0);
  if(status!=1.0){return;}
  let pixelRecord=glossyStageRecords[recordIndex]; let base=pixelRecord.base;
  if(base.applyReflection!=0.0&&base.applyReflection!=1.0){return;}
  opticalAovReflection=vec3f(0.0);opticalAovMixWeight=0.0;
  for(var i=0u;i<6u;i++){opticalAovColors[i]=vec3f(0.0);opticalAovWeights[i]=0.0;}
  let applied=base.applyReflection>0.5;
  var rayCount=0.0;
  if(applied){rayCount=pixelRecord.rayCount;}
  if(!(rayCount>=0.0)||!(rayCount<=6.0)||floor(rayCount)!=rayCount){return;}
  let mixed=glossyStageMix(pixelRecord);
  opticalAovOutput[outputIndex]=vec4f(status,passThrough,base.applyReflection,rayCount);
  opticalAovOutput[outputIndex+1u]=vec4f(base.primaryHit.normal,base.primaryHit.t);
  opticalAovOutput[outputIndex+2u]=vec4f(base.camPos,base.primaryHit.roughness);
  opticalAovOutput[outputIndex+3u]=vec4f(base.rd,opticalAovMixWeight);
  opticalAovOutput[outputIndex+4u]=vec4f(base.baseColor,base.reflectionFade);
  opticalAovOutput[outputIndex+5u]=vec4f(mixed,packHitFlags(base.primaryHit));
  opticalAovOutput[outputIndex+6u]=vec4f(base.reflOrigin,base.primaryHit.sphereId);
  opticalAovOutput[outputIndex+7u]=vec4f(base.reflDir,pixelRecord.blurAmount);
  if(applied){
    for(var i=0u;i<u32(rayCount);i++){
      let path=pixelRecord.samples[i]; let row=outputIndex+8u+4u*i;
      opticalAovOutput[row]=vec4f(opticalAovColors[i],opticalAovWeights[i]);
      opticalAovOutput[row+1u]=vec4f(path.hit.normal,path.hit.t);
      opticalAovOutput[row+2u]=vec4f(path.sampleDir,path.hit.emission);
      opticalAovOutput[row+3u]=vec4f(path.hit.color,packHitFlags(path.hit));
    }
  }
}
