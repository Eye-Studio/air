struct QaLineRay { origin:vec4f,direction:vec4f }
@group(3) @binding(0) var<storage,read> qaRays:array<QaLineRay>;
var<private> qaOrigin:vec3f; var<private> qaDirection:vec3f;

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
fn uLineLightDrawGeometry() -> f32 { return u.labMaterialParams.y; }







fn sphereCount() -> i32 { return i32(u.params0.w + 0.5); }
fn boxCount() -> i32 { return i32(u.lightColor.w + 0.5); }
fn lineLightCount() -> i32 { return i32(u.characterParams.z + 0.5); }
fn uResolution() -> vec2f { return u.resolutionEyeTime.xy; }
fn uEyeOffsetX() -> f32 { return u.resolutionEyeTime.z; }
fn uTime() -> f32 { return u.resolutionEyeTime.w; }
fn uCamPos() -> vec3f {return qaOrigin;}
fn uBodyCenter() -> vec3f { return u.bodyCenterRadius.xyz; }

fn uGravityBodyRadius() -> f32 { return 0.0; }



fn uRenderOrigin() -> vec3f { return u.renderOriginPad.xyz; }


fn uFov() -> f32 { return u.camPosFov.w; }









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









fn orbitalRingMajorRadius() -> f32 {
  return uGravityBodyRadius() + 200000.0;
}

fn orbitalRingTubeRadius() -> f32 {
  return 125.0;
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





























































fn intersectOrbitalTorus(ro: vec3f, rd: vec3f) -> f32 {
  let o = orbitalLocalPoint(ro);
  let d = orbitalLocalDirection(rd);
  let r = orbitalRingTubeRadius();
  var limits = vec2f(0.05, ORBITAL_TUBE_MAX_RANGE);
  if (abs(d.y) < 1e-8) {
    if (abs(o.y) > r) { return -1.0; }
  } else {
    let slab = vec2f((-r - o.y) / d.y, (r - o.y) / d.y);
    limits = vec2f(max(limits.x, min(slab.x, slab.y)), min(limits.y, max(slab.x, slab.y)));
  }
  let outer = orbitalCylinderRange(o, d, r);
  limits = vec2f(max(limits.x, outer.x), min(limits.y, outer.y));
  if (limits.x > limits.y) { return -1.0; }
  // Remove the empty centre of the annulus before solving the tube surface.
  let inner = orbitalCylinderRange(o, d, -r);
  if (inner.x <= inner.y && inner.y > limits.x && inner.x < limits.y) {
    let nearHit = orbitalIntervalHit(o, d, limits.x, min(limits.y, inner.x));
    if (nearHit > 0.0) { return nearHit; }
    return orbitalIntervalHit(o, d, max(limits.x, inner.y), limits.y);
  }
  return orbitalIntervalHit(o, d, limits.x, limits.y);
}

fn orbitalLocalDirection(v: vec3f) -> vec3f {
  let radial = normalize(u.orbitalFrame.xy);
  return vec3f(dot(v.xz, radial), v.y, dot(v.xz, vec2f(-radial.y, radial.x)));
}

fn orbitalLocalPoint(p: vec3f) -> vec3f {
  return orbitalLocalDirection(p - uCamPos()) + vec3f(u.orbitalFrame.z, u.orbitalFrame.w, 0.0);
}

fn orbitalProfile(p: vec3f) -> vec2f {
  let R = orbitalRingMajorRadius();
  let rho = length(vec2f(R + p.x, p.z));
  let radialDelta = fma(p.x, 2.0 * R + p.x, p.z * p.z) / max(rho + R, 1.0);
  return vec2f(radialDelta, p.y);
}

fn orbitalCylinderRange(o: vec3f, d: vec3f, offset: f32) -> vec2f {
  let R = orbitalRingMajorRadius();
  let a = dot(d.xz, d.xz);
  let h = o.x - offset;
  let c = fma(h, 2.0 * (R + offset) + h, o.z * o.z);
  if (a < 1e-12) {
    return select(vec2f(1.0, -1.0), vec2f(-1e20, 1e20), c <= 0.0);
  }
  let b = (R + o.x) * d.x + o.z * d.z;
  let disc = fma(-a, c, b * b);
  if (disc < 0.0) { return vec2f(1.0, -1.0); }
  let q = -b - select(-sqrt(disc), sqrt(disc), b >= 0.0);
  if (abs(q) < 1e-12) { return vec2f(0.0); }
  let t = vec2f(q / a, c / q);
  // Conservative bound: final acceptance uses the actual torus, not this cylinder.
  let pad = max(0.002, max(abs(t.x), abs(t.y)) * 2e-7) * select(1.0, -1.0, offset < 0.0);
  return vec2f(min(t.x, t.y) - pad, max(t.x, t.y) + pad);
}

fn orbitalIntervalHit(o: vec3f, d: vec3f, start: f32, end: f32) -> f32 {
  if (start > end) { return -1.0; }
  let r = orbitalRingTubeRadius();
  let iterations = i32(clamp(u.orbitalDetail.y, 1.0, 24.0));
  var lo = start;
  var hi = end;
  let atStart = length(orbitalProfile(fma(d, vec3f(start), o))) - r;
  if (abs(atStart) < 0.001) { return start; }
  if (atStart > 0.0) {
    // Find the closest point in this bounded annulus interval, then bracket entry.
    for (var i = 0; i < iterations; i++) {
      let mid = (lo + hi) * 0.5;
      let p = fma(d, vec3f(mid), o);
      let cross = orbitalProfile(p);
      let rho = length(vec2f(orbitalRingMajorRadius() + p.x, p.z));
      let slope = cross.x * dot(vec2f(orbitalRingMajorRadius() + p.x, p.z), d.xz) / max(rho, 1.0) + p.y * d.y;
      if (slope < 0.0) { lo = mid; } else { hi = mid; }
    }
    hi = (lo + hi) * 0.5;
    if (length(orbitalProfile(fma(d, vec3f(hi), o))) > r + 0.001) { return -1.0; }
    lo = start;
  }
  for (var i = 0; i < iterations; i++) {
    let mid = (lo + hi) * 0.5;
    let outside = length(orbitalProfile(fma(d, vec3f(mid), o))) > r;
    if (outside == (atStart > 0.0)) { lo = mid; } else { hi = mid; }
    if (hi - lo < max(0.001, mid * 1e-7)) { break; }
  }
  return (lo + hi) * 0.5;
}



fn orbitalTubeNormalAt(hitWorld: vec3f, rd: vec3f) -> vec3f {
  let p = orbitalLocalPoint(hitWorld);
  let profile = orbitalProfile(p);
  let localRadial = normalize(vec2f(orbitalRingMajorRadius() + p.x, p.z));
  let radial = normalize(u.orbitalFrame.xy);
  let worldRadial = radial * localRadial.x + vec2f(-radial.y, radial.x) * localRadial.y;
  var nor = normalize(vec3f(worldRadial.x * profile.x, profile.y, worldRadial.y * profile.x));
  if (dot(nor, rd) > 0.0) {
    nor = -nor;
  }
  return nor;
}

fn intersectOrbitalHoops(ro: vec3f, rd: vec3f) -> f32 {
  let o = orbitalLocalPoint(ro);
  let d = orbitalLocalDirection(rd);
  if (abs(length(orbitalProfile(o)) - orbitalRingTubeRadius()) > 300.0) {
    return -1.0;
  }
  let R = orbitalRingMajorRadius();
  var best = 1e20;
  let ribCount = i32(clamp(u.orbitalDetail.z, 0.0, 3.0));
  for (var offset = -ribCount; offset <= ribCount; offset = offset + 1) {
    let arc = f32(offset) * ORBITAL_HOOP_SPACING - u.orbitalDetail.x;
    let phi = arc / R;
    let c = cos(phi);
    let s = sin(phi);
    let halfSin = sin(phi * 0.5);
    let center = vec3f(-2.0 * R * halfSin * halfSin, 0.0, R * s);
    let delta = o - center;
    let localO = vec3f(delta.x * c + delta.z * s, delta.y, -delta.x * s + delta.z * c);
    let localD = vec3f(d.x * c + d.z * s, d.y, -d.x * s + d.z * c);
    let t = intersectOrbitalRib(localO, localD);
    if (t > 0.05 && t < best) {
      best = t;
    }
  }
  return select(best, -1.0, best > 1e19);
}

fn orbitalHoopNormalAt(hitWorld: vec3f, rd: vec3f) -> vec3f {
  let p = orbitalLocalPoint(hitWorld);
  let R = orbitalRingMajorRadius();
  let arc = u.orbitalDetail.x + atan2(p.z, R + p.x) * R;
  let phi = (floor(arc / ORBITAL_HOOP_SPACING + 0.5) * ORBITAL_HOOP_SPACING - u.orbitalDetail.x) / R;
  let axial = -(R + p.x) * sin(phi) + p.z * cos(phi);
  let basis = normalize(u.orbitalFrame.xy);
  let radial = basis * cos(phi) + vec2f(-basis.y, basis.x) * sin(phi);
  var nor = vec3f(-radial.y, 0.0, radial.x);
  if (abs(axial) < 0.149) {
    let cross = orbitalProfile(p);
    nor = normalize(vec3f(radial.x * cross.x, p.y, radial.y * cross.x));
  }
  if (dot(nor, rd) > 0.0) {
    nor = -nor;
  }
  return nor;
}

fn intersectOrbitalRib(o: vec3f, d: vec3f) -> f32 {
  // A solid annular beam: 0.30 m axial thickness, attached to the tube wall.
  let inner = orbitalRingTubeRadius() - ORBITAL_RIB_DEPTH;
  let outer = orbitalRingTubeRadius();
  var limits = vec2f(0.05001, 1e20);
  if (abs(d.z) < 1e-7) {
    if (abs(o.z) > 0.15) { return -1.0; }
  } else {
    let slab = vec2f((-0.15 - o.z) / d.z, (0.15 - o.z) / d.z);
    limits = vec2f(max(limits.x, min(slab.x, slab.y)), max(slab.x, slab.y));
  }
  let wall = orbitalRibDiskRange(o.xy, d.xy, outer);
  limits = vec2f(max(limits.x, wall.x), min(limits.y, wall.y));
  if (limits.x > limits.y) { return -1.0; }
  let hole = orbitalRibDiskRange(o.xy, d.xy, inner);
  if (hole.x <= limits.x && hole.y >= limits.x) { limits.x = hole.y; }
  if (limits.x > limits.y || limits.x >= 1e19) { return -1.0; }
  if (length(o.xy) > inner && length(o.xy) < outer && abs(o.z) < 0.15) {
    return min(limits.y, select(1e20, hole.x, hole.x > 0.05));
  }
  return limits.x;
}

fn orbitalRibDiskRange(o: vec2f, d: vec2f, r: f32) -> vec2f {
  let a = dot(d, d);
  let c = dot(o, o) - r * r;
  if (a < 1e-10) { return select(vec2f(1.0, -1.0), vec2f(-1e20, 1e20), c <= 0.0); }
  let b = dot(o, d);
  let disc = b * b - a * c;
  if (disc < 0.0) { return vec2f(1.0, -1.0); }
  let q = -b - select(-sqrt(disc), sqrt(disc), b >= 0.0);
  if (abs(q) < 1e-12) { return vec2f(0.0); }
  return vec2f(min(q / a, c / q), max(q / a, c / q));
}

fn intersectOrbitalTube(ro: vec3f, rd: vec3f) -> f32 {
  return intersectOrbitalTorus(ro, rd);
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

  if (skipRing < 0.5 && uGravityBodyRadius() > 0.5) {
    let tHoop = intersectOrbitalHoops(ro, rd);
    if (tHoop > 0.0 && (hit.t < 0.0 || tHoop < hit.t)) {
      hit.t = tHoop;
      hit.normal = orbitalHoopNormalAt(ro + rd * tHoop, rd);
      hit.color = vec3f(0.34, 0.46, 0.58);
      hit.reflectivity = 0.22;
      hit.roughness = 0.16;
      hit.emission = 0.035;
      hit.isGravityBody = 0.0;
      hit.isCharacter = 0.0;
      hit.isRing = 0.0;
      hit.uv = vec2f(0.0);
      hit.sphereId = -1.0;
    }
    let tRing = intersectOrbitalTube(ro, rd);
    if (tRing > 0.0 && (hit.t < 0.0 || tRing < hit.t)) {
      hit.t = tRing;
      hit.normal = orbitalTubeNormalAt(ro + rd * tRing, rd);
      hit.color = vec3f(0.96, 0.985, 1.0);
      hit.reflectivity = 0.08;
      hit.roughness = 0.008;
      hit.emission = 0.0;
      hit.isGravityBody = 0.0;
      hit.isCharacter = 0.0;
      hit.isRing = 1.0;
      hit.uv = vec2f(0.0);
      hit.sphereId = -1.0;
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
struct GlossyContinuationSample {
  hit: Hit,
  sampleDir: vec3f,
  useApprox: f32,
  baseWeight: f32,
  waterMode: f32,
  exiting: f32,
  fresnel: f32,
  rayCount: f32,
  leaves: array<GlossyContinuationLeaf, 4>,
}
struct GlossyContinuationPixel {
  isGlossy: f32,
  usePassThrough: f32,
  atmosphereDist: f32,
  pad: f32,
  rayCount: f32,
  centerHitDist: f32,
  centerIsEmissive: f32,
  blurAmount: f32,
  base: GlossyStageBase,
  samples: array<GlossyContinuationSample, 6>,
}
@group(2) @binding(0) var<storage, read_write> glossyStageRecords: array<GlossyContinuationPixel>;
fn glossyPackWaterLeaf(geo: WaterSecondaryLeaf, useApprox: f32) -> GlossyContinuationLeaf {
  var leaf: GlossyContinuationLeaf;
  leaf.ro = geo.ro;
  leaf.rd = geo.rd;
  leaf.hit = geo.hit;
  leaf.useShaded = u.flags1.z;
  leaf.useApprox = useApprox;
  leaf.inWater = 0.0;
  leaf.waterPath = geo.waterPath;
  leaf.status = f32(geo.status);
  leaf.weight = geo.weight;
  return leaf;
}
fn glossyExpandSample(origin: vec3f, sampleDir: vec3f, useApprox: f32, baseWeight: f32, h: Hit) -> GlossyContinuationSample {
  var sample: GlossyContinuationSample;
  sample.sampleDir = sampleDir;
  sample.useApprox = useApprox;
  sample.baseWeight = baseWeight;
  sample.waterMode = 0.0;
  sample.exiting = 0.0;
  sample.fresnel = 0.0;
  sample.rayCount = 1.0;
  sample.hit = h;
  if (h.isWater > 0.5) {
    sample.waterMode = 1.0;
    let ro = origin;
    let rd = sampleDir;
    let hit = h;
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

    sample.exiting = select(0.0, 1.0, exiting);
    sample.fresnel = fresnel;
    sample.rayCount = f32(rayCount);
  for (var rayIndex = 0u; rayIndex < rayCount; rayIndex++) {
    let transmitted = rayIndex == 1u;
    let direction = select(reflectedDirection, transmittedDirection, transmitted);
    let inWater = select(exiting, !exiting, transmitted);
    let weight = select(fresnel, 1.0 - fresnel, transmitted);

      let expansion = traceWaterSecondaryGeometry(pos, direction, inWater);
      sample.leaves[rayIndex * 2u + 0u] = glossyPackWaterLeaf(expansion.leaves[0], useApprox);
      sample.leaves[rayIndex * 2u + 1u] = glossyPackWaterLeaf(expansion.leaves[1], useApprox);
    }
  } else {
    var leaf: GlossyContinuationLeaf;
    leaf.ro = origin;
    leaf.rd = sampleDir;
    leaf.hit = h;
    leaf.useShaded = u.flags1.z;
    leaf.useApprox = useApprox;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;
    sample.leaves[0] = leaf;
  }
  return sample;
}@compute @workgroup_size(8, 8)
fn glossyMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let qaRay = qaRays[u32(pixel.y)*32u+u32(pixel.x)];
  qaOrigin=qaRay.origin.xyz; qaDirection=qaRay.direction.xyz;  let recordIndex = glassTileRecordIndex(gid);
  if (recordIndex >= arrayLength(&glossyStageRecords)) { return; }  if (glossyStageRecords[recordIndex].isGlossy < 0.5 || glossyStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  if (gid.z >= 6u || gid.z >= u32(glossyStageRecords[recordIndex].rayCount)) { return; }
  let sample = glossyStageRecords[recordIndex].samples[gid.z];
  let origin = glossyStageRecords[recordIndex].base.reflOrigin;
  glossyStageRecords[recordIndex].samples[gid.z] = glossyExpandSample(origin, sample.sampleDir, sample.useApprox, sample.baseWeight, sample.hit);
}
