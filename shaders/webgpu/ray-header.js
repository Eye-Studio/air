(function () {
  function createSolarUnitsWGSL() {
    return `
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
`;
  }
  function createRayHeaderWGSL(maxSpheres, worldGeometry = true) {
    if (typeof worldGeometry !== 'boolean') {
      throw new TypeError('worldGeometry must be boolean');
    }
    return `
${createSolarUnitsWGSL()}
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
  // left, right, down, up eye tangents (presentation EyeProjection order); all zero => legacy symmetric uFov().
  eyeProjectionTangents: vec4f,
  // Native opt-in cross-level BMNG: x=weight + 10×primaryPhysical (0|1); y/z/w unused (zero); secondary layer = 1 − primaryPhysical; all-zero weight => single physical layer 0.
  bmngTerrainBlend: vec4f,
  // Exact secondary window [latMax, lonMin, lonMax, latMin] when standby is GPU-ready; all-zero => no secondary sampling.
  bmngTerrainSecondaryBounds: vec4f,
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
@group(0) @binding(1) var<storage, read> spheres: array<Sphere, ${maxSpheres}>;
@group(0) @binding(2) var groundSampler: sampler;
@group(0) @binding(3) var groundTexture: texture_2d<f32>;
@group(0) @binding(4) var nightTexture: texture_2d<f32>;
@group(0) @binding(5) var terrainTexture: texture_2d_array<f32>;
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

${createCoverageSamplePatternWGSL()}
fn uUseLabMaterials() -> f32 { return u.labMaterialParams.x; }
fn uLineLightDrawGeometry() -> f32 { return u.labMaterialParams.y; }
fn characterCapsuleCount() -> i32 { return i32(u.labMaterialParams.z + 0.5); }
fn characterCapsuleBase() -> i32 { return i32(u.labMaterialParams.w + 0.5); }

fn characterTriCount() -> i32 { return i32(u.characterParams.x + 0.5); }

@vertex
fn vsMain(@builtin(vertex_index) vertexIndex: u32) -> @builtin(position) vec4f {
  var pos = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0)
  );
  return vec4f(pos[vertexIndex], 0.0, 1.0);
}

fn sphereCount() -> i32 { return i32(u.params0.w + 0.5); }
fn boxCount() -> i32 { return i32(u.lightColor.w + 0.5); }
fn lineLightCount() -> i32 { return i32(u.characterParams.z + 0.5); }
fn uResolution() -> vec2f { return u.resolutionEyeTime.xy; }
fn uEyeOffsetX() -> f32 { return u.resolutionEyeTime.z; }
fn uTime() -> f32 { return u.resolutionEyeTime.w; }
fn uCamPos() -> vec3f { return u.camPosFov.xyz; }
fn uBodyCenter() -> vec3f { return u.bodyCenterRadius.xyz; }
fn uCameraHeight() -> f32 { return u.bodyCenterRadius.w; }
fn uGravityBodyRadius() -> f32 { ${worldGeometry ? 'return u.characterParams.y;' : 'return 0.0;'} }
fn uPlayerLightDir() -> vec3f { return normalize(u.playerLightBeam.xyz); }
fn uPlayerLightCosOuter() -> f32 { return u.playerLightBeam.w; }
fn uHeadlampRadius() -> f32 { return u.characterParams.w; }
fn uRenderOrigin() -> vec3f { return u.renderOriginPad.xyz; }
fn uRenderSolverMode() -> f32 { return u.renderOriginPad.w; }
fn uPlayerLensIntensity() -> f32 { return u.cameraForward.w; }
fn uFov() -> f32 { return u.camPosFov.w; }
fn uCamYaw() -> f32 { return u.camAnglesApertureFocus.x; }
fn uCamPitch() -> f32 { return u.camAnglesApertureFocus.y; }
fn uAperture() -> f32 { return u.camAnglesApertureFocus.z; }
fn uFocusDist() -> f32 { return u.camAnglesApertureFocus.w; }
fn uCamRoll() -> f32 { return u.renderParams.y; }
fn uGlowStrength() -> f32 { return u.params0.z; }
fn uEnableLensGhosts() -> f32 { return u.renderParams.z; }
fn uEnableLensStreak() -> f32 { return u.renderParams.w; }
fn uSkyRotation() -> f32 { return u.playerLightColor.w; }
fn uCamForward() -> vec3f { return normalize(u.cameraForward.xyz); }
fn uCamRight() -> vec3f { return normalize(u.cameraRight.xyz); }
fn uCamUp() -> vec3f { return normalize(u.cameraUp.xyz); }
fn uEyeProjectionTangents() -> vec4f { return u.eyeProjectionTangents; }
fn uCharacterPrimaryVisible() -> f32 { return u.cameraUp.w; }
fn uDofNoiseResample() -> f32 { return u.cameraRight.w; }

fn dofNoiseSeed(uv: vec2f, salt: vec2f) -> vec2f {
  let pixelSeed = uv * uResolution().y;
  let frameIndex = floor(uTime() * 60.0);
  let animated = vec2f(
    hash(vec2f(frameIndex, 13.37)),
    hash(vec2f(frameIndex, 91.71))
  ) * uDofNoiseResample();
  return pixelSeed + salt + animated * vec2f(97.13, 53.71);
}

fn makeHit() -> Hit {
  return Hit(-1.0, vec3f(0.0), vec3f(0.0), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, vec2f(0.0), -1.0);
}

// Shared by active Standard and Pro. Packed character weight is quantized in Pro.
fn reflectionMixFactor(hit: Hit, rd: vec3f) -> f32 {
  let cosTheta = clamp(dot(-rd, hit.normal), 0.0, 1.0);
  let reflectivity = clamp(hit.reflectivity, 0.0, 1.0);
  if (hit.isCharacter > 0.5) {
    let visorW = clamp((reflectivity - 0.03) / 0.01, 0.0, 1.0);
    if (u.flags1.x > 0.5) {
      let fresnel = 0.04 + (1.0 - 0.04) * pow(1.0 - cosTheta, 5.0);
      return mix(0.02, fresnel, visorW);
    }
    return mix(0.02, reflectivity, visorW);
  }
  if (u.flags1.x > 0.5) {
    let f0 = mix(0.04, 1.0, reflectivity);
    return f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);
  }
  return reflectivity;
}
`;
  }

  function createCoverageSamplePatternWGSL() {
    return `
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
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayHeaderWGSL,
    createSolarUnitsWGSL,
    createCoverageSamplePatternWGSL,
  });
})();
