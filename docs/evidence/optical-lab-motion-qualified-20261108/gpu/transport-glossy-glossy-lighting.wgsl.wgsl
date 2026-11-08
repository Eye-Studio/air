
// Noisy physical aperture estimator building block, not denoising/FPS or
// temporal-policy acceptance. Hashes/trig/F32 are finite approximations.


fn aperturePixelSequenceValid(sequence: vec4u) -> bool {
  return sequence.w == 1u && sequence.y >= 4u && sequence.y <= 4096u &&
    sequence.y % 4u == 0u && sequence.x < sequence.y;
}


@group(3) @binding(0) var<uniform> apertureStateSequence: vec4u;
@group(3) @binding(1) var apertureStateDemand: texture_2d<u32>;
var<private> apertureStateLens: vec2f;
fn apertureStateOpticalOn() -> f32 { return select(0.0, 1.0, any(apertureStateLens != vec2f(0.0))); }
fn apertureStateOrigin(baseUv: vec2f, lensDisk: vec2f, dofOn: f32) -> vec3f {
  let right = uCamRight();
  let up = uCamUp();
  var camPos = uCamPos();
  if (dofOn > 0.5 && uAperture() > 0.0001) {
    let lensRadius = uAperture() * 0.5;
    let lensOffset = (right * lensDisk.x + up * lensDisk.y) * lensRadius;
    camPos = uCamPos() + lensOffset;
  }
  return camPos;
}
fn apertureStateCameraPos() -> vec3f {
  return apertureStateOrigin(vec2f(0.0), apertureStateLens, apertureStateOpticalOn());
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




fn uUseLabMaterials() -> f32 { return u.labMaterialParams.x; }

fn characterCapsuleCount() -> i32 { return i32(u.labMaterialParams.z + 0.5); }
fn characterCapsuleBase() -> i32 { return i32(u.labMaterialParams.w + 0.5); }

fn characterTriCount() -> i32 { return i32(u.characterParams.x + 0.5); }



fn sphereCount() -> i32 { return i32(u.params0.w + 0.5); }
fn boxCount() -> i32 { return i32(u.lightColor.w + 0.5); }
fn lineLightCount() -> i32 { return i32(u.characterParams.z + 0.5); }
fn uResolution() -> vec2f { return u.resolutionEyeTime.xy; }
fn uEyeOffsetX() -> f32 { return u.resolutionEyeTime.z; }

fn uCamPos() -> vec3f { return u.camPosFov.xyz; }
fn uBodyCenter() -> vec3f { return u.bodyCenterRadius.xyz; }
fn uCameraHeight() -> f32 { return u.bodyCenterRadius.w; }
fn uGravityBodyRadius() -> f32 { return 0.0; }
fn uPlayerLightDir() -> vec3f { return normalize(u.playerLightBeam.xyz); }
fn uPlayerLightCosOuter() -> f32 { return u.playerLightBeam.w; }
fn uHeadlampRadius() -> f32 { return u.characterParams.w; }
fn uRenderOrigin() -> vec3f { return u.renderOriginPad.xyz; }


fn uFov() -> f32 { return u.camPosFov.w; }


fn uAperture() -> f32 { return u.camAnglesApertureFocus.z; }


fn uGlowStrength() -> f32 { return u.params0.z; }


fn uSkyRotation() -> f32 { return u.playerLightColor.w; }
fn uCamForward() -> vec3f { return normalize(u.cameraForward.xyz); }
fn uCamRight() -> vec3f { return normalize(u.cameraRight.xyz); }
fn uCamUp() -> vec3f { return normalize(u.cameraUp.xyz); }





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

fn intersectGravityBodyHit(ro: vec3f, rd: vec3f) -> GravityBodyHit {
  var out: GravityBodyHit;
  out.t = -1.0;
  out.isTerrain = 0.0;
  out.normal = vec3f(0.0, 1.0, 0.0);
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
  return pos.y;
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










@group(1) @binding(0) var gbufHit0: texture_storage_2d<rgba32float, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<rgba16float, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<rgba16float, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<rgba16float, read>;
@group(1) @binding(8) var fxScratch: texture_storage_2d<rgba16float, write>;
@group(1) @binding(9) var fxTemp: texture_storage_2d<rgba16float, read>;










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
  hit.normal = normalize(ax * nLocal.x + ay * nLocal.y + az * nLocal.z);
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








const LAB_MAT_FLOOR = 1.0;
const LAB_MAT_WALL = 2.0;
const LAB_MAT_CEILING = 3.0;
const LAB_MAT_MIRROR = 4.0;
// Eight 20cm boards per 1.6m texture tile; shared by browser and native.
const LAB_FLOOR_TILE = 0.625;
const LAB_WALL_TILE = 0.55;
const LAB_CEILING_TILE = 0.35;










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
  let localUp = normalize(apertureStateCameraPos() - uBodyCenter());
  let atmosphereThickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let atmosphereRadius = uGravityBodyRadius() + atmosphereThickness;
  let scaleHeight = BODY_ATMOSPHERE_SCALE_HEIGHT;
  let range = intersectGravityBodyShellRange(apertureStateCameraPos(), rd, atmosphereRadius);
  let pathStart = max(range.x, 0.0);
  var pathEnd = range.y;
  if (maxDist > 0.0) {
    pathEnd = min(pathEnd, maxDist);
  }
  if (pathEnd <= pathStart) { return vec4f(0.0); }
  if (traceBody) {
    let bodyHit = intersectGravityBody(apertureStateCameraPos() + localUp * SURFACE_RAY_BIAS, rd);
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
    let samplePos = apertureStateCameraPos() + rd * (pathStart + path * fi);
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
  let toBodyCenter = uBodyCenter() - apertureStateCameraPos();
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
    if (intersectBoxDistance(apertureStateCameraPos(), sunDir, boxes[i]) > 0.0) {
      return 0.0;
    }
  }
  let sunRadius = max(u.atmosphereParams.y, 0.0005);
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let toSphere = s.centerRadius.xyz - apertureStateCameraPos();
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
  let localUp = normalize(apertureStateCameraPos() - uBodyCenter());
  let bodyBlockRay = intersectGravityBody(apertureStateCameraPos() + localUp * SURFACE_RAY_BIAS, rd);
  let skyVisible = select(1.0, 0.0, bodyBlockRay > 0.0);
  let sunMuSigned = dot(rd, sunDir);
  let sunVisible = sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir) * skyVisible;
  let cameraSunFade = 1.0 - sunVisible * 0.55;
  let stars = getStarField(rotateY(rd, uSkyRotation())) * skyVisible * cameraSunFade;
  let atmosphereThicknessForGlow = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let camHeight = max(heightAboveGravityBody(apertureStateCameraPos()), 0.0);
  var cameraInAtmosphere = 0.0;
  if (u.atmosphereParams.z > 0.5) {
    cameraInAtmosphere = 1.0 - smoothstep(atmosphereThicknessForGlow * 0.85, atmosphereThicknessForGlow * 1.25, camHeight);
  }
  let atmosphereRadiusForSun = uGravityBodyRadius() + atmosphereThicknessForGlow;
  let scaleHeightForSun = BODY_ATMOSPHERE_SCALE_HEIGHT;
  var sunViewTransmittance = vec3f(1.0);
  if (u.atmosphereParams.z > 0.5) {
    let sunViewOd = opticalDepthToSun(apertureStateCameraPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);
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
    return stars + rawSunDisk + orbitalRingSkyGlow(rd, apertureStateCameraPos());
  }

  // Reuse the identical body query above; positive roots clip the same segment.
  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);
  let sunDisk = sunViewTransmittance * (disk * 12.0 + sunGlare) * u.sunDirIntensity.w;
  var sky = stars * (1.0 - atmosphere.a) + atmosphere.rgb + sunDisk;
  if (allowClouds > 0.5) {
    let clouds = integrateClouds(rd, -1.0);
    sky = sky * (1.0 - clouds.a) + clouds.rgb;
  }
  sky = sky + orbitalRingSkyGlow(rd, apertureStateCameraPos());
  return sky;
}

fn getSkyColor(rd: vec3f) -> vec3f {
  return getSkyColorInternal(rd, 0.0);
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


fn closestPointOnLineSegment(p: vec3f, a: vec3f, b: vec3f) -> vec3f {
  let ab = b - a;
  let denom = dot(ab, ab);
  if (denom < 1.0e-8) { return a; }
  let t = clamp(dot(p - a, ab) / denom, 0.0, 1.0);
  return a + ab * t;
}

fn characterBlocksLineLight(pos: vec3f, normal: vec3f, lightPos: vec3f) -> f32 {
  let toLight = lightPos - pos;
  let distToLight = length(toLight);
  if (distToLight <= 0.04) { return 1.0; }
  let dir = toLight / distToLight;
  let ro = shadowRayOrigin(pos, normal, dir);
  if (characterShadowBlocked(ro, dir, distToLight - 0.02)) { return 0.0; }
  return 1.0;
}

fn characterLineLightVisibilityAnalytic(pos: vec3f, normal: vec3f, a: vec3f, b: vec3f) -> f32 {
  let ba = b - a;
  let t0 = 0.05;
  let t1 = 0.25;
  let t2 = 0.50;
  let t3 = 0.75;
  let t4 = 0.95;
  let p0 = a + ba * t0;
  let p1 = a + ba * t1;
  let p2 = a + ba * t2;
  let p3 = a + ba * t3;
  let p4 = a + ba * t4;
  return (
    characterBlocksLineLight(pos, normal, p0) +
    characterBlocksLineLight(pos, normal, p1) +
    characterBlocksLineLight(pos, normal, p2) +
    characterBlocksLineLight(pos, normal, p3) +
    characterBlocksLineLight(pos, normal, p4)
  ) / 5.0;
}

fn lineLightSampleVisibility(pos: vec3f, normal: vec3f, lightPos: vec3f) -> f32 {
  if (u.flags0.y < 0.5) { return 1.0; }

  let toLight = lightPos - pos;
  let distToLight = length(toLight);
  if (distToLight <= 0.04) { return 1.0; }
  let dir = toLight / distToLight;
  let ro = shadowRayOrigin(pos, normal, dir);

  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let tS = intersectSphere(ro, dir, s.centerRadius.xyz, s.centerRadius.w);
    if (tS > 0.015 && tS < distToLight - 0.02) { return 0.0; }
  }
  for (var b = 0; b < boxCount(); b = b + 1) {
    if (boxes[b].axisZReflectivity.w < 0.0) { continue; }
    let h = intersectBox(ro, dir, boxes[b]);
    if (h.t > 0.015 && h.t < distToLight - 0.02) { return 0.0; }
  }
  let tP = intersectGravityBody(ro, dir);
  if (tP > 0.015 && tP < distToLight - 0.02) { return 0.0; }
  return characterBlocksLineLight(pos, normal, lightPos);
}

fn sphereLineLightVisibilityAnalytic(pos: vec3f, a: vec3f, b: vec3f) -> f32 {
  let ba = b - a;
  let segLen2 = max(dot(ba, ba), 1.0e-8);
  var visibility = 1.0;
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let rel = s.centerRadius.xyz - pos;
    let t = clamp(dot(rel - (a - pos), ba) / segLen2, 0.0, 1.0);
    let lp = a + ba * t;
    let toLight = lp - pos;
    let toSphere = s.centerRadius.xyz - pos;
    let lightDist = length(toLight);
    let sphereDist = length(toSphere);
    if (sphereDist <= s.centerRadius.w * 1.01 || sphereDist >= lightDist) { continue; }
    let sep = length(cross(normalize(toLight), normalize(toSphere)));
    let angularRadius = s.centerRadius.w / max(sphereDist, s.centerRadius.w + 0.0001);
    let covered = 1.0 - smoothstep(angularRadius * 0.65, angularRadius * 1.35, sep);
    visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
  }
  return visibility;
}

fn rayLineSegmentParam(ro: vec3f, rd: vec3f, a: vec3f, b: vec3f) -> f32 {
  let ab = b - a;
  let w = ro - a;
  let aa = max(dot(rd, rd), 1.0e-8);
  let bb = dot(rd, ab);
  let cc = max(dot(ab, ab), 1.0e-8);
  let dd = dot(rd, w);
  let ee = dot(ab, w);
  let denom = aa * cc - bb * bb;
  if (abs(denom) < 1.0e-7) {
    return clamp(dot(ro + rd - a, ab) / cc, 0.0, 1.0);
  }
  return clamp((aa * ee - bb * dd) / denom, 0.0, 1.0);
}

fn boxCornerParam(pos: vec3f, a: vec3f, b: vec3f, corner: vec3f) -> f32 {
  let dir = normalize(corner - pos);
  return rayLineSegmentParam(pos, dir, a, b);
}

fn boxLineLightVisibilityAnalytic(pos: vec3f, normal: vec3f, a: vec3f, b: vec3f, physicalRadius: f32) -> f32 {
  let ba = b - a;
  let segLen = max(length(ba), 1.0e-5);
  let closest = closestPointOnLineSegment(pos, a, b);
  let toClosest = closest - pos;
  let closestDist = length(toClosest);
  if (closestDist < 0.04) { return 1.0; }
  var visibility = 1.0;

  for (var i = 0; i < boxCount(); i = i + 1) {
    let boxPrim = boxes[i];
    if (boxPrim.axisZReflectivity.w < 0.0) { continue; }
    let dirCenter = toClosest / closestDist;
    let ro = shadowRayOrigin(pos, normal, dirCenter);
    let boxHit = intersectBox(ro, dirCenter, boxPrim);
    if (boxHit.t <= 0.015 || boxHit.t >= closestDist - 0.02) { continue; }

    let c = boxPrim.centerHalfX.xyz;
    let ax = normalize(boxPrim.axisXHalfY.xyz) * boxPrim.centerHalfX.w;
    let ay = normalize(boxPrim.axisYHalfZ.xyz) * boxPrim.axisXHalfY.w;
    let az = normalize(boxPrim.axisZReflectivity.xyz) * boxPrim.axisYHalfZ.w;
    var tMin = 1.0;
    var tMax = 0.0;

    let c000 = c - ax - ay - az;
    let c001 = c - ax - ay + az;
    let c010 = c - ax + ay - az;
    let c011 = c - ax + ay + az;
    let c100 = c + ax - ay - az;
    let c101 = c + ax - ay + az;
    let c110 = c + ax + ay - az;
    let c111 = c + ax + ay + az;
    let t000 = boxCornerParam(pos, a, b, c000);
    let t001 = boxCornerParam(pos, a, b, c001);
    let t010 = boxCornerParam(pos, a, b, c010);
    let t011 = boxCornerParam(pos, a, b, c011);
    let t100 = boxCornerParam(pos, a, b, c100);
    let t101 = boxCornerParam(pos, a, b, c101);
    let t110 = boxCornerParam(pos, a, b, c110);
    let t111 = boxCornerParam(pos, a, b, c111);
    tMin = min(min(min(t000, t001), min(t010, t011)), min(min(t100, t101), min(t110, t111)));
    tMax = max(max(max(t000, t001), max(t010, t011)), max(max(t100, t101), max(t110, t111)));

    let pad = clamp(physicalRadius / segLen * 1.5, 0.0, 0.18);
    let covered = clamp((tMax + pad) - (tMin - pad), 0.0, 1.0);
    visibility = visibility * (1.0 - covered);
  }
  return visibility;
}

fn lineLightIrradiance(pos: vec3f, normal: vec3f, a: vec3f, b: vec3f, lampCol: vec3f, physicalRadius: f32, allowShadows: f32) -> vec3f {
  let ba = b - a;
  let segLen = length(ba);
  if (segLen < 0.0001) { return vec3f(0.0); }

  let axis = ba / segLen;
  let ap = a - pos;
  let x0 = dot(ap, axis);
  let x1 = x0 + segLen;
  let perp = ap - axis * x0;
  let d = sqrt(max(dot(perp, perp), physicalRadius * physicalRadius));
  let integral = (atan(x1 / d) - atan(x0 / d)) / d;
  let closest = closestPointOnLineSegment(pos, a, b);
  let toClosest = closest - pos;
  let dist = length(toClosest);
  if (dist < 0.04) { return vec3f(0.0); }
  let ndotl = max(dot(normal, toClosest / dist), 0.0);
  if (ndotl <= 0.0) { return vec3f(0.0); }

  var visibility = 1.0;
    if (allowShadows > 0.5 && u.flags0.y >= 0.5) {
      if (u.flags0.z > 2.5) {
        visibility = sphereLineLightVisibilityAnalytic(pos, a, b);
        if (visibility > 0.0) {
          visibility = visibility * boxLineLightVisibilityAnalytic(pos, normal, a, b, physicalRadius);
        }
        if (visibility > 0.0) {
          visibility = visibility * characterLineLightVisibilityAnalytic(pos, normal, a, b);
        }
      } else if (u.flags0.z > 1.5) {
      let q0 = a + ba * 0.18;
      let q1 = a + ba * 0.50;
      let q2 = a + ba * 0.82;
      visibility = (lineLightSampleVisibility(pos, normal, q0) +
        lineLightSampleVisibility(pos, normal, q1) +
        lineLightSampleVisibility(pos, normal, q2)) / 3.0;
    } else {
      visibility = lineLightSampleVisibility(pos, normal, closest);
    }
  }

  // Projected emitter width and Lambert's 1/pi convert radiance to diffuse
  // outgoing radiance. The line approximation cannot subtend more than a hemisphere.
  let viewFactor = min(2.0 * physicalRadius * ndotl * integral / 3.14159265359, 1.0);
  return lampCol * viewFactor * visibility;
}

fn shadeLineLights(pos: vec3f, normal: vec3f, surfColor: vec3f, allowShadows: f32) -> vec3f {
  var sum = vec3f(0.0);
  for (var i = 0; i < lineLightCount(); i = i + 1) {
    let light = lineLights[i];
    let a = light.p0Radius.xyz;
    let b = light.p1Emission.xyz;
    let physicalRadius = light.p0Radius.w;
    let emission = light.p1Emission.w;
    let lampCol = light.colorPad.xyz;
    let irr = lineLightIrradiance(pos, normal, a, b, lampCol, physicalRadius, allowShadows);
    // Keep the continuous tail: a pre-emission cutoff becomes a visible contour.
    let energy = emission;
    sum = sum + surfColor * irr * energy;
  }
  return sum;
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
@group(2) @binding(0) var<storage, read_write> glossyStageRecords: array<GlossyDryPixel>;
fn glossyLightLeaf(leaf: GlossyContinuationLeaf, waterMode: bool) -> vec3f {
  var mainShadows = 1.0;
  var reflectionShadows = 1.0;
  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
    if (!(leaf.status == f32(WATER_SEC_OPAQUE))) { return vec3f(0.0); }
  } else {
    if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }
    if (!(leaf.useShaded > 0.5)) { return leaf.hit.color; }
    mainShadows = select(u.flags1.z, 0.0, leaf.hit.isGravityBody > 0.5 || leaf.useApprox > 0.5);
    reflectionShadows = u.flags1.z;
  }
  var color = shadeInternal(leaf.ro, leaf.rd, leaf.hit, mainShadows, reflectionShadows);
  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }
  return color;
}@compute @workgroup_size(8, 8)
fn glossyMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  if (!aperturePixelSequenceValid(apertureStateSequence) || gid.z >= 6u) { return; }
  let opticalLocalPixel = glassTile.origin + gid.xy;
  let opticalViewSize = vec2u(uResolution());
  if (any(opticalLocalPixel >= opticalViewSize) || any(textureDimensions(apertureStateDemand) != (opticalViewSize + 7u) / 8u)) { return; }
  if ((textureLoad(apertureStateDemand, vec2i(opticalLocalPixel / 8u), 0).r & 1u) == 0u) { return; }
  if (any(vec2u(pixel) >= textureDimensions(gbufHit3))) { return; }
  let opticalStoredLens = textureLoad(gbufHit3, pixel).zw;
  if (!all(opticalStoredLens >= vec2f(-1.0)) || !all(opticalStoredLens <= vec2f(1.0)) || dot(opticalStoredLens, opticalStoredLens) > 1.0) { return; }
  apertureStateLens = opticalStoredLens;
  let recordIndex = glassTileRecordIndex(gid);
  if (recordIndex >= arrayLength(&glossyStageRecords)) { return; }  if (gid.z >= 6u) { return; }
  if (glossyStageRecords[recordIndex].isGlossy < 0.5 || glossyStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  if (gid.z >= u32(glossyStageRecords[recordIndex].rayCount)) { return; }
  let sample = glossyStageRecords[recordIndex].samples[gid.z];
  let origin = glossyStageRecords[recordIndex].base.reflOrigin;
  var leaf: GlossyContinuationLeaf;
  leaf.ro = origin;
  leaf.rd = sample.sampleDir;
  leaf.hit = sample.hit;
  leaf.useShaded = u.flags1.z;
  leaf.useApprox = sample.useApprox;
  leaf.inWater = 0.0;
  leaf.waterPath = 0.0;
  leaf.status = f32(WATER_SEC_OPAQUE);
  leaf.weight = 1.0;
  glossyStageRecords[recordIndex].samples[gid.z].color = glossyLightLeaf(leaf, false);
}

