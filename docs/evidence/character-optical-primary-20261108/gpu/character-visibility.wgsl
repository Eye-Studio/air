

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















































fn makeHit() -> Hit {
  return Hit(-1.0, vec3f(0.0), vec3f(0.0), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, vec2f(0.0), -1.0);
}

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

















@group(1) @binding(0) var gbufHit0: texture_storage_2d<rgba32float, write>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<rgba16float, write>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<rgba16float, write>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<rgba16float, write>;



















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
  let nodeValue = -u.labMaterialParams.z;
  let baseValue = u.labMaterialParams.w;
  if (!(nodeValue >= 1.0) || !(nodeValue <= 16777216.0) || floor(nodeValue) != nodeValue ||
      !(baseValue >= 0.0) || !(baseValue <= 2147483520.0) || floor(baseValue) != baseValue ||
      !all(abs(ro) <= vec3f(1e30)) || !all(abs(rd) <= vec3f(1e30)) || all(rd == vec3f(0.0))) { return hit; }
  let fullBase = i32(baseValue);
  let triHit = qaCharacterNearest(ro, rd, 1e30, i32(nodeValue), fullBase);
  if (!(triHit.x > 0.0)) { return hit; }
  let i = i32(triHit.w);
  let v0 = qaCharacterTriPos(i, 0, fullBase);
  let v1 = qaCharacterTriPos(i, 1, fullBase);
  let v2 = qaCharacterTriPos(i, 2, fullBase);
      let w = 1.0 - triHit.y - triHit.z;
      let uv0 = qaCharacterTriUv(i, 0, fullBase);
      let uv1 = qaCharacterTriUv(i, 1, fullBase);
      let uv2 = qaCharacterTriUv(i, 2, fullBase);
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

  return hit;
}

fn qaCharacterNearest(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32) -> vec4f {
  let size = arrayLength(&characterTris);
  if (size > 2147483647u || nodes <= 0 || nodes > 16777216 || triBase < nodes * 8 ||
      u32(triBase) > size || size - u32(triBase) < 16u) { return vec4f(-1.0, 0.0, 0.0, -1.0); }
  var node = 0;
  var best = maxDist;
  var nearest = vec4f(-1.0, 0.0, 0.0, -1.0);
  loop {
    if (node >= nodes) { break; }
    let b = triBase - nodes * 8 + node * 8;
    let lo = vec3f(characterTris[b], characterTris[b + 1], characterTris[b + 2]);
    let hi = vec3f(characterTris[b + 4], characterTris[b + 5], characterTris[b + 6]);
    let escapeValue = characterTris[b + 3];
    if (!(escapeValue > f32(node)) || !(escapeValue <= f32(nodes)) || floor(escapeValue) != escapeValue ||
        !all(abs(lo) <= vec3f(1e30)) || !all(abs(hi) <= vec3f(1e30)) || any(lo > hi)) {
      return vec4f(-1.0, 0.0, 0.0, -1.0);
    }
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
    let triValue = characterTris[b + 7];
    if (!(triValue >= -1.0) || !(triValue <= 16777215.0) || floor(triValue) != triValue) {
      return vec4f(-1.0, 0.0, 0.0, -1.0);
    }
    let tri = i32(triValue);
    if (tri >= 0) {
      if (u32(tri) > (size - u32(triBase) - 16u) / 16u) {
        return vec4f(-1.0, 0.0, 0.0, -1.0);
      }
      let t = triBase + tri * 16;
      let a = vec3f(characterTris[t], characterTris[t+1], characterTris[t+2]);
      let c = vec3f(characterTris[t+3], characterTris[t+4], characterTris[t+5]);
      let d = vec3f(characterTris[t+6], characterTris[t+7], characterTris[t+8]);
      let hit = intersectTriangle(ro, rd, a, c, d);
      if (hit.x > 0.0 && (hit.x < best || (hit.x == best && (nearest.w < 0.0 || f32(tri) < nearest.w)))) {
        best = hit.x;
        nearest = vec4f(hit.xyz, f32(tri));
      }
    }
    node = node + 1;
  }
  return nearest;
}
fn qaCharacterTriPos(tri: i32, slot: i32, fullBase: i32) -> vec3f {
  let b = fullBase + tri * 16 + slot * 3;
  return vec3f(characterTris[b + 0], characterTris[b + 1], characterTris[b + 2]);
}
fn qaCharacterTriUv(tri: i32, slot: i32, fullBase: i32) -> vec2f {
  let b = fullBase + tri * 16 + 9 + slot * 2;
  return vec2f(characterTris[b + 0], characterTris[b + 1]);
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














struct QaCharacterRay { origin: vec4f, direction: vec4f }
struct QaCharacterHit { tuv:vec4f, normalReflect:vec4f, colorRough:vec4f }
@group(1) @binding(0) var<storage,read> qaCharacterRays:array<QaCharacterRay>;
@group(1) @binding(1) var<storage,read_write> qaCharacterHits:array<QaCharacterHit>;
@compute @workgroup_size(64)
fn characterVisibilityMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x>=arrayLength(&qaCharacterRays)||gid.x>=arrayLength(&qaCharacterHits)){return;}
  let ray=qaCharacterRays[gid.x];
  let hit=traceCharacter(ray.origin.xyz,ray.direction.xyz);
  qaCharacterHits[gid.x].tuv=vec4f(hit.t,hit.uv,hit.isCharacter);
  qaCharacterHits[gid.x].normalReflect=vec4f(hit.normal,hit.reflectivity);
  qaCharacterHits[gid.x].colorRough=vec4f(hit.color,hit.roughness);
}
