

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

fn uGravityBodyRadius() -> f32 { return u.characterParams.y; }


fn uHeadlampRadius() -> f32 { return u.characterParams.w; }


fn uPlayerLensIntensity() -> f32 { return u.cameraForward.w; }
fn uFov() -> f32 { return u.camPosFov.w; }


fn uAperture() -> f32 { return u.camAnglesApertureFocus.z; }


fn uGlowStrength() -> f32 { return u.params0.z; }
fn uEnableLensGhosts() -> f32 { return u.renderParams.z; }
fn uEnableLensStreak() -> f32 { return u.renderParams.w; }

fn uCamForward() -> vec3f { return normalize(u.cameraForward.xyz); }
fn uCamRight() -> vec3f { return normalize(u.cameraRight.xyz); }
fn uCamUp() -> vec3f { return normalize(u.cameraUp.xyz); }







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
fn attenuateLateRasterCharacter(ro: vec3f, distance: f32, isCharacter: f32, color: vec3f) -> vec3f {
  if (isCharacter > 0.5 && distance > 0.0 && waterContains(ro)) {
    return color * waterAttenuation(distance);
  }
  return color;
}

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

fn proOpticsSampleUv(baseUv: vec2f, sampleIndex: i32, sampleCount: i32) -> vec2f {
  // A single sample owns the pixel center, not the first corner of the AA set.
  if (sampleCount == 1) { return baseUv; }
  let offsets = array<vec2f, 4>(
    vec2f(-0.25, -0.25), vec2f(0.25, -0.25), vec2f(-0.25, 0.25), vec2f(0.25, 0.25)
  );
  return baseUv + offsets[sampleIndex] / uResolution().y;
}






@group(1) @binding(0) var gbufHit0: texture_storage_2d<rgba32float, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<rgba16float, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<rgba16float, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<rgba16float, read>;
@group(1) @binding(5) var fxColor: texture_storage_2d<rgba16float, read>;
@group(1) @binding(6) var sceneOut: texture_storage_2d<rgba16float, write>;
@group(1) @binding(7) var focusOut: texture_storage_2d<rgba16float, write>;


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




fn lensFlare(uv: vec2f, forward: vec3f, right: vec3f, up: vec3f, fovScale: f32) -> vec3f {
  if (uGlowStrength() <= 0.001 || (uEnableLensGhosts() < 0.5 && uEnableLensStreak() < 0.5)) {
    return vec3f(0.0);
  }
  let aspectHalf = 0.5 * uResolution().x / max(uResolution().y, 1.0);
  let apertureGlow = clamp(0.35 + uAperture() * 1.80, 0.35, 1.05);
  let exposureGlow = clamp(u.flags2.y, 0.0, 4.0);
  let edgeFade = 1.0 - smoothstep(1.15, 2.20, length(uv));
  var col = vec3f(0.0);

  if (u.atmosphereParams.x >= 0.5) {
    let sunDir = normalize(u.sunDirIntensity.xyz);
    let sunForward = dot(sunDir, forward);
    if (sunForward > 0.02) {
      let sunVisible = sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir);
      if (sunVisible > 0.001) {
        let sunUv = vec2f(dot(sunDir, right), dot(sunDir, up)) / max(sunForward * fovScale, 0.001);
        let diskPad = max(u.atmosphereParams.y / max(fovScale, 0.001), 0.002);
        let inFrameX = 1.0 - smoothstep(aspectHalf + diskPad, aspectHalf + diskPad * 3.0, abs(sunUv.x));
        let inFrameY = 1.0 - smoothstep(0.5 + diskPad, 0.5 + diskPad * 3.0, abs(sunUv.y));
        let inFrame = inFrameX * inFrameY;
        let base = u.sunDirIntensity.w * uGlowStrength() * sunVisible * inFrame * apertureGlow * exposureGlow * max(edgeFade, 0.25);
        let axis = -sunUv;
        let axisLen = length(axis);
        let axisDir = select(vec2f(1.0, 0.0), axis / axisLen, axisLen > 0.001);
        let axisPerp = vec2f(-axisDir.y, axisDir.x);
        let d0 = length(uv - sunUv);
        let lensTint = vec3f(1.0, 0.93, 0.78);
        col = col + lensTint * exp(-pow(d0 / 0.075, 2.0)) * base * 0.040 * uEnableLensGhosts();
        let streakCore = exp(-pow(abs(dot(uv - sunUv, axisPerp)) / 0.018, 2.0)) * exp(-abs(dot(uv - sunUv, axisDir)) / 1.15);
        let streakVeil = exp(-pow(abs(dot(uv - sunUv, axisPerp)) / 0.055, 2.0)) * exp(-abs(dot(uv - sunUv, axisDir)) / 1.85);
        col = col + vec3f(0.96, 0.97, 1.0) * (streakCore * 0.85 + streakVeil * 0.20) * base * 0.055 * uEnableLensStreak();

        let p1 = sunUv + axis * 0.42;
        let p2 = sunUv + axis * 0.78;
        let p3 = sunUv + axis * 1.18;
        let p4 = sunUv + axis * 1.62;
        let q1 = vec2f(dot(uv - p1, axisDir) / 0.055, dot(uv - p1, axisPerp) / 0.035);
        let q2 = vec2f(dot(uv - p2, axisDir) / 0.082, dot(uv - p2, axisPerp) / 0.050);
        let q3 = vec2f(dot(uv - p3, axisDir) / 0.118, dot(uv - p3, axisPerp) / 0.074);
        let q4 = vec2f(dot(uv - p4, axisDir) / 0.155, dot(uv - p4, axisPerp) / 0.096);
        let g1 = exp(-dot(q1, q1));
        let g2 = exp(-dot(q2, q2));
        let g3 = exp(-dot(q3, q3));
        let g4 = exp(-dot(q4, q4));
        let r1 = exp(-pow((length(q1) - 1.0) / 0.20, 2.0));
        let r2 = exp(-pow((length(q2) - 1.0) / 0.18, 2.0));
        let r3 = exp(-pow((length(q3) - 1.0) / 0.17, 2.0));
        let r4 = exp(-pow((length(q4) - 1.0) / 0.16, 2.0));
        col = col + lensTint * (g1 * 0.34 + r1) * base * 0.082 * uEnableLensGhosts();
        col = col + lensTint * (g2 * 0.32 + r2) * base * 0.070 * uEnableLensGhosts();
        col = col + lensTint * (g3 * 0.30 + r3) * base * 0.058 * uEnableLensGhosts();
        col = col + lensTint * (g4 * 0.28 + r4) * base * 0.048 * uEnableLensGhosts();
      }
    }
  }

  if (uPlayerLensIntensity() > 0.001) {
    let toSource = u.playerLightPosIntensity.xyz - uCamPos();
    let sourceDist = max(length(toSource), 0.001);
    let sourceDir = toSource / sourceDist;
    let sourceForward = dot(sourceDir, forward);
    if (sourceForward > 0.02) {
      let sourceUv = vec2f(dot(sourceDir, right), dot(sourceDir, up)) / max(sourceForward * fovScale, 0.001);
      let pad = max((uHeadlampRadius() * 2.0 / sourceDist) / max(fovScale, 0.001), 0.012);
      let inFrameX = 1.0 - smoothstep(aspectHalf + pad, aspectHalf + pad * 2.2, abs(sourceUv.x));
      let inFrameY = 1.0 - smoothstep(0.5 + pad, 0.5 + pad * 2.2, abs(sourceUv.y));
      let inFrame = inFrameX * inFrameY;
      if (inFrame > 0.001) {
        let apparent = clamp(1.45 / max(sourceDist * sourceDist * 0.08, 0.35), 0.08, 1.8);
        let base = uPlayerLensIntensity() * uGlowStrength() * inFrame * apertureGlow * exposureGlow * max(edgeFade, 0.25) * apparent;
        let axis = -sourceUv;
        let axisLen = length(axis);
        let axisDir = select(vec2f(1.0, 0.0), axis / axisLen, axisLen > 0.001);
        let axisPerp = vec2f(-axisDir.y, axisDir.x);
        let warmTint = u.playerLightColor.xyz;
        let d0 = length(uv - sourceUv);
        col = col + warmTint * exp(-pow(d0 / 0.090, 2.0)) * base * 0.18 * uEnableLensGhosts();
        let streakCore = exp(-pow(abs(dot(uv - sourceUv, axisPerp)) / 0.020, 2.0)) * exp(-abs(dot(uv - sourceUv, axisDir)) / 1.05);
        let streakVeil = exp(-pow(abs(dot(uv - sourceUv, axisPerp)) / 0.060, 2.0)) * exp(-abs(dot(uv - sourceUv, axisDir)) / 1.70);
        col = col + warmTint * (streakCore * 0.75 + streakVeil * 0.18) * base * 0.085 * uEnableLensStreak();
        let rings = smoothstep(0.45, 1.10, base) * uEnableLensGhosts();
        let ringCenter = sourceUv + axis * 0.72;
        let q = vec2f(dot(uv - ringCenter, axisDir) / 0.115, dot(uv - ringCenter, axisPerp) / 0.082);
        let ring = exp(-pow((length(q) - 1.0) / 0.16, 2.0));
        col = col + warmTint * ring * base * 0.075 * rings;
      }
    }
  }
  return col;
}

fn emissiveMinPixelGlow(uv: vec2f, forward: vec3f, right: vec3f, up: vec3f, fovScale: f32, primaryHit: Hit) -> vec3f {
  let MIN_DIAMETER_PX = 2.0;
  let minRadiusUv = (MIN_DIAMETER_PX * 0.5) / max(uResolution().y, 1.0);
  let fovSafe = max(fovScale, 0.001);
  var col = vec3f(0.0);

  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let emission = s.roughnessEmission.y;
    if (emission < 0.001) { continue; }

    let center = s.centerRadius.xyz;
    let toSource = center - uCamPos();
    let sourceDist = max(length(toSource), 0.001);
    let sourceDir = toSource / sourceDist;
    let sourceForward = dot(sourceDir, forward);
    if (sourceForward < 0.02) { continue; }
    if (primaryHit.t > 0.0 && primaryHit.emission < 0.001 && primaryHit.t < sourceDist - 0.05) { continue; }

    let diameter = s.centerRadius.w * 2.0;
    let apparentPx = diameter / (sourceDist * fovSafe) * uResolution().y;
    if (apparentPx >= MIN_DIAMETER_PX) { continue; }

    let sourceUv = vec2f(dot(sourceDir, right), dot(sourceDir, up)) / max(sourceForward * fovSafe, 0.001);
    let d = length(uv - sourceUv);
    let disc = exp(-pow(d / minRadiusUv, 2.0));
    let boost = MIN_DIAMETER_PX / max(apparentPx, 0.05);
    let tint = select(s.colorReflectivity.xyz, vec3f(1.0, 0.64, 0.32), emission > 0.001);
    col = col + tint * emission * disc * boost * 0.20;
  }

  if (u.playerLightPosIntensity.w > 0.001) {
    let center = u.playerLightPosIntensity.xyz;
    let toSource = center - uCamPos();
    let sourceDist = max(length(toSource), 0.001);
    let sourceDir = toSource / sourceDist;
    let sourceForward = dot(sourceDir, forward);
    if (sourceForward >= 0.02 && !(primaryHit.t > 0.0 && primaryHit.emission < 0.001 && primaryHit.t < sourceDist - 0.05)) {
      let thickness = uHeadlampRadius() * 2.0;
      let apparentPx = thickness / (sourceDist * fovSafe) * uResolution().y;
      if (apparentPx < MIN_DIAMETER_PX) {
        let sourceUv = vec2f(dot(sourceDir, right), dot(sourceDir, up)) / max(sourceForward * fovSafe, 0.001);
        let d = length(uv - sourceUv);
        let disc = exp(-pow(d / minRadiusUv, 2.0));
        let boost = MIN_DIAMETER_PX / max(apparentPx, 0.05);
        col = col + u.playerLightColor.xyz * u.playerLightPosIntensity.w * disc * boost * 0.16;
      }
    }
  }

  return col;
}


fn motionPrevCamPos() -> vec3f { return u.prevCamPosFov.xyz; }
fn motionPrevFov() -> f32 {
  let fov = u.prevCamPosFov.w;
  return select(uFov(), fov, fov > 0.0);
}
fn motionPrevForward() -> vec3f { return normalize(u.prevCamForward.xyz); }
fn motionPrevRight() -> vec3f { return normalize(u.prevCamRight.xyz); }
fn motionPrevUp() -> vec3f { return normalize(u.prevCamUp.xyz); }
fn motionCorrespondenceValid() -> bool { return u.prevCamForward.w > 0.5; }
fn motionRayYSign() -> f32 { return u.prevCamRight.w; }

fn motionUvFromPixel(pixel: vec2i) -> vec2f {
  // Reconstruct the ray that produced this sample's depth, not the center ray.
  // Both projections use this physical position; jitter is not object velocity.
  let coverage = coverageSampleFramebufferOffset(u.orbitalDetail.w);
  let localPixel = vec2f(pixel) + vec2f(0.5) + coverage - vec2f(uEyeOffsetX(), 0.0);
  return localPixel / uResolution();
}

fn motionProjectToUv(world: vec3f, camPos: vec3f, forward: vec3f, right: vec3f, up: vec3f, fovDeg: f32) -> vec2f {
  let rel = world - camPos;
  let vz = dot(rel, forward);
  if (vz <= 0.01) {
    return vec2f(-10.0);
  }
  let scale = tan(radians(fovDeg) * 0.5);
  let vx = dot(rel, right);
  let vy = dot(rel, up);
  return vec2f(vx / (vz * scale), vy / (vz * scale))
    * vec2f(uResolution().y / uResolution().x, motionRayYSign()) + vec2f(0.5);
}

fn motionPixelToRay(uv: vec2f, forward: vec3f, right: vec3f, up: vec3f, fovDeg: f32) -> vec3f {
  let screen = (uv - vec2f(0.5)) * vec2f(uResolution().x / uResolution().y, motionRayYSign());
  let scale = tan(radians(fovDeg) * 0.5);
  return normalize(forward + screen.x * scale * right + screen.y * scale * up);
}

fn spherePrevCenterOffset(sphereId: f32) -> vec3f {
  let id = i32(sphereId);
  if (id < 0 || id >= sphereCount()) {
    return vec3f(0.0);
  }
  let s = spheres[id];
  return s.prevCenterPad.xyz - s.centerRadius.xyz;
}

fn surfaceMotionPixels(pixel: vec2i, depth: f32, characterMotion: vec2f, isCharacter: bool, sphereId: f32) -> vec2f {
  if (!motionCorrespondenceValid()) {
    return vec2f(0.0);
  }
  if (isCharacter) {
    // Raster character already emitted total screen velocity into gbufHit2.rg.
    return characterMotion;
  }
  let uv = motionUvFromPixel(pixel);
  var prevUv: vec2f;
  if (depth > 0.0) {
    let ray = motionPixelToRay(uv, uCamForward(), uCamRight(), uCamUp(), uFov());
    let hitPos = uCamPos() + ray * depth;
    let prevWorld = hitPos + spherePrevCenterOffset(sphereId);
    prevUv = motionProjectToUv(
      prevWorld,
      motionPrevCamPos(),
      motionPrevForward(),
      motionPrevRight(),
      motionPrevUp(),
      motionPrevFov()
    );
  } else {
    let ray = motionPixelToRay(uv, uCamForward(), uCamRight(), uCamUp(), uFov());
    prevUv = motionProjectToUv(
      ray,
      vec3f(0.0),
      motionPrevForward(),
      motionPrevRight(),
      motionPrevUp(),
      motionPrevFov()
    );
  }
  if (prevUv.x < -5.0) {
    return vec2f(0.0);
  }
  return (uv - prevUv) * uResolution();
}


fn proLateRasterFlag(flags: f32) -> f32 {
  return f32(i32(flags + 0.01) / 16) % 2.0;
}
fn proHistoryEligibility(pixel: vec2i, hit: Hit) -> f32 {
  return select(1.0 - hit.isCharacter, 0.0, proRasterRigidFlag(textureLoad(gbufHit2, pixel).b));
}
fn proOutputRadiance(pixel: vec2i) -> vec3f {
  let color = textureLoad(fxColor, pixel).rgb;
  let hit = loadPrimaryHit(pixel);
  let flags = textureLoad(gbufHit2, pixel).b;
  let lateRaster = proLateRasterFlag(flags);
  return attenuateLateRasterCharacter(uCamPos(), hit.t, lateRaster, color);
}

// Optics stay linear. Exposure may be applied here (per-view) so blur/history
// see exposure-scaled radiance; Reinhard+gamma happen once in displayTransfer.
fn finishOptics(color: vec3f, uv: vec2f, forward: vec3f, right: vec3f, up: vec3f, fovScale: f32, hit1: Hit) -> vec3f {
  var outCol = color;
  outCol = outCol + lensFlare(uv, forward, right, up, fovScale);
  outCol = outCol + emissiveMinPixelGlow(uv, forward, right, up, fovScale, hit1);
  outCol = outCol * max(u.flags2.y, 0.01);
  if (!(outCol.x == outCol.x)) { outCol.x = 0.0; }
  if (!(outCol.y == outCol.y)) { outCol.y = 0.0; }
  if (!(outCol.z == outCol.z)) { outCol.z = 0.0; }
  return max(outCol, vec3f(0.0));
}

// Final display transfer — call once after linear MB + temporal history.


// Compat alias for ray-pro-sample and older call sites: optics only, not display.







fn proStoreFocus(pixel: vec2i, hit: Hit, radius: f32) {
  let depth = select(1.0e6, hit.t, hit.t > 0.0);
  let motionDepth = select(0.0, depth, hit.t > 0.0);
  let characterMotion = textureLoad(gbufHit2, pixel).xy;
  let rigid = proRasterRigidFlag(textureLoad(gbufHit2, pixel).b);
  let velocity = surfaceMotionPixels(pixel, motionDepth, characterMotion, hit.isCharacter > 0.5 || rigid, hit.sphereId);
  textureStore(focusOut, pixel, vec4f(radius, log2(min(depth, 1.0e12) + 1.0), velocity));
}


@compute @workgroup_size(8, 8)
fn outputMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }

  let baseUv = proScreenUv(pixel, dims);

  var aaSamples = 1;
  if (u.flags2.z > 0.5 && u.flags1.w < 0.5) { aaSamples = 4; }

  let hit = loadPrimaryHit(pixel);
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let fovScale = tan(radians(uFov()) * 0.5);
  var col = vec3f(0.0);

  for (var i = 0; i < 4; i = i + 1) {
    if (i >= aaSamples) { break; }
    let uv = proOpticsSampleUv(baseUv, i, aaSamples);
    let fx = proOutputRadiance(pixel);
    col = col + finishOptics(fx, uv, forward, right, up, fovScale, hit);
  }
  col = col / f32(aaSamples);

  var focusRadiusPx = 0.0;
  var focusDepth = 1.0e6;
  if (hit.t > 0.0) {
    focusDepth = hit.t;
  }
  // Crosshair is a display overlay — applied after linear MB in blit, not here.

  textureStore(sceneOut, pixel, vec4f(col, proHistoryEligibility(pixel, hit)));
  proStoreFocus(pixel, hit, focusRadiusPx);
}
