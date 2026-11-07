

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


fn uResolution() -> vec2f { return u.resolutionEyeTime.xy; }
fn uEyeOffsetX() -> f32 { return u.resolutionEyeTime.z; }

fn uCamPos() -> vec3f { return u.camPosFov.xyz; }









fn uFov() -> f32 { return u.camPosFov.w; }


fn uAperture() -> f32 { return u.camAnglesApertureFocus.z; }
fn uFocusDist() -> f32 { return u.camAnglesApertureFocus.w; }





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








@group(1) @binding(0) var gbufHit0: texture_storage_2d<rgba32float, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<rgba16float, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<rgba16float, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<rgba16float, read>;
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


fn thinLensCocRadius(depth: f32, focusDistance: f32, apertureDiameter: f32, focalPixels: f32, rayCosine: f32) -> f32 {
  if (!(apertureDiameter > 0.0001) || !(focusDistance > 0.0) || !(focalPixels > 0.0) || !(rayCosine > 0.0)) {
    return 0.0;
  }
  let objectDistance = select(1.0e6, depth, depth > 0.0);
  let inverseDelta = abs(1.0 / max(objectDistance, 0.1) - 1.0 / max(focusDistance, 0.1));
  return clamp(0.5 * apertureDiameter * focalPixels * inverseDelta / max(rayCosine, 0.001), 0.0, 32.0);
}

fn proCocPixels(depth: f32, pixel: vec2i) -> f32 {
  let fovScale = max(tan(radians(uFov()) * 0.5), 0.001);
  let uv = proScreenUv(pixel, textureDimensions(gbufHit0));
  // Depth/focus are ray distances, as in proCameraRay's spherical focus model.
  let rayCosine = inverseSqrt(1.0 + dot(uv, uv) * fovScale * fovScale);
  return thinLensCocRadius(depth, uFocusDist(), uAperture(), uResolution().y / fovScale, rayCosine);
}

fn proStoreFocus(pixel: vec2i, hit: Hit, radius: f32) {
  let depth = select(1.0e6, hit.t, hit.t > 0.0);
  let motionDepth = select(0.0, depth, hit.t > 0.0);
  let characterMotion = textureLoad(gbufHit2, pixel).xy;
  let rigid = proRasterRigidFlag(textureLoad(gbufHit2, pixel).b);
  let velocity = surfaceMotionPixels(pixel, motionDepth, characterMotion, hit.isCharacter > 0.5 || rigid, hit.sphereId);
  textureStore(focusOut, pixel, vec4f(radius, log2(min(depth, 1.0e12) + 1.0), velocity));
}


@compute @workgroup_size(8, 8)
fn focusMetadataMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let hit = loadPrimaryHit(pixel);
  let depth = select(1.0e6, hit.t, hit.t > 0.0);
  var radius = 0.0;
  if (u.flags1.w > 2.5 && uAperture() > 0.0001) {
    radius = proCocPixels(depth, pixel);
  }
  proStoreFocus(pixel, hit, radius);
}
