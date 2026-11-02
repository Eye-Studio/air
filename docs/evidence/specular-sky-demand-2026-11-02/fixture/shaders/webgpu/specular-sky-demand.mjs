// Potential Specular consumers, NOT secondary sky misses. Host must enforce dry,
// clear topology, reset all 16 counter bytes, and encode classify -> finalize ->
// indirect producer/consumers in separate passes with one immutable view snapshot.
// Output must not alias counters/config. Indirect arguments start at byte 16.
// Supply a dependency-pruned canonical header (uResolution, uEyeOffsetX, uCamPos,
// uBodyCenter, uCameraHeight, uGravityBodyRadius). The shared module selector can
// prune the header before assembly, but does not yet recognize atomic builtins.
export function createSpecularSkyDemandWGSL(header) {
  if (typeof header !== 'string' || !header.trim()) throw TypeError('Canonical frame header required');
  const common = header + `
struct SpecularSkyDemandCounters {
  eligible: atomic<u32>, processed: atomic<u32>,
  reserved0: atomic<u32>, reserved1: atomic<u32>,
}
struct SpecularSkyDemandConfig {
  width: u32, height: u32, minEligible: u32, generation: u32,
}
@group(2) @binding(0) var<storage, read_write> skyDemandCounters: SpecularSkyDemandCounters;
@group(2) @binding(1) var<uniform> skyDemandConfig: SpecularSkyDemandConfig;
fn skyDemandFinite(value: f32) -> bool {
  return (bitcast<u32>(value) & 0x7f800000u) != 0x7f800000u;
}
fn skyDemandViewValid() -> bool {
  let res = uResolution();
  let offset = uEyeOffsetX();
  if (!skyDemandFinite(res.x) || !skyDemandFinite(res.y) || !skyDemandFinite(offset)) { return false; }
  return all(res >= vec2f(1.0)) && all(res <= vec2f(16384.0))
    && all(res == floor(res)) && offset >= 0.0 && offset <= 16384.0 && offset == floor(offset)
    && skyDemandConfig.width == u32(res.x) && skyDemandConfig.height == u32(res.y);
}
fn skyDemandPhysicalValid() -> bool {
  let radius = uGravityBodyRadius();
  let height = uCameraHeight();
  let thickness = BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x;
  let cam = uCamPos();
  let center = uBodyCenter();
  let radial = cam - center;
  let radial2 = dot(radial, radial);
  return skyDemandFinite(radius) && radius > 1.0
    && skyDemandFinite(height) && skyDemandFinite(thickness) && thickness > 0.0
    && height >= 0.0 && height <= 0.85 * thickness
    && skyDemandFinite(u.atmosphereParams.z) && u.atmosphereParams.z > 0.5
    && skyDemandFinite(cam.x) && skyDemandFinite(cam.y) && skyDemandFinite(cam.z)
    && skyDemandFinite(center.x) && skyDemandFinite(center.y) && skyDemandFinite(center.z)
    && skyDemandFinite(radial2) && radial2 > 0.0;
}
`;
  const classify = common + `
@group(1) @binding(0) var skyDemandHit0: texture_storage_2d<rgba32float, read>;
@group(1) @binding(1) var skyDemandHit1: texture_storage_2d<rgba16float, read>;
@group(1) @binding(2) var skyDemandHit2: texture_storage_2d<rgba16float, read>;
var<workgroup> skyDemandGroupEligible: atomic<u32>;
var<workgroup> skyDemandGroupProcessed: atomic<u32>;
fn skyDemandEligible(depth: f32, reflectivity: f32, roughness: f32) -> bool {
  if (depth < 0.0) { return false; }
  if (reflectivity < 0.01 || u.flags0.w < 0.5) { return false; }
  if (u.flags1.y > 0.5 && roughness > 0.02 && roughness < 0.5) { return false; }
  let maxDist = max(u.params0.x, 0.001);
  let reflectionFade = 1.0 - smoothstep(maxDist * 0.65, maxDist, depth);
  if (reflectionFade < 0.001) { return false; }
  return true;
}
fn skyDemandMaterialEligible(h0: vec4f, h1: vec4f, h2: vec4f) -> bool {
  if (!skyDemandFinite(h0.w) || !skyDemandFinite(h1.w)
    || !skyDemandFinite(h2.x) || !skyDemandFinite(h2.z) || !skyDemandFinite(h2.w)) { return false; }
  // Same integer flag decoding and material overrides as loadPrimaryHit.
  let packed = h2.z;
  if (packed < 0.0 || packed > 95.0 || packed != floor(packed)) { return false; }
  let flags = u32(packed + 0.01);
  if ((flags & ~95u) != 0u || (flags & 12u) != 0u) { return false; }
  let rigid = (flags & 64u) != 0u;
  let reflectivity = select(h1.w, 0.04, rigid);
  let roughness = select(select(h2.x, 1.0, (flags & 2u) != 0u), clamp(-h2.w - 2.0, 0.04, 1.0), rigid);
  return skyDemandEligible(h0.w, reflectivity, roughness);
}
@compute @workgroup_size(8, 8)
fn specularSkyDemandClassifyMain(@builtin(global_invocation_id) gid: vec3u,
  @builtin(local_invocation_index) lane: u32) {
  if (lane == 0u) {
    atomicStore(&skyDemandGroupEligible, 0u);
    atomicStore(&skyDemandGroupProcessed, 0u);
  }
  workgroupBarrier();
  // No invocation may return before the second barrier, including partial groups.
  if (skyDemandViewValid()) {
    let dims = textureDimensions(skyDemandHit0);
    let extent = vec2u(skyDemandConfig.width, skyDemandConfig.height);
    let offset = u32(uEyeOffsetX());
    if (all(textureDimensions(skyDemandHit1) == dims) && all(textureDimensions(skyDemandHit2) == dims)
      && offset <= dims.x && extent.x <= dims.x - offset && extent.y <= dims.y && all(gid.xy < extent)) {
      let pixel = vec2i(gid.xy) + vec2i(i32(uEyeOffsetX()), 0);
      let h0 = textureLoad(skyDemandHit0, pixel);
      let h1 = textureLoad(skyDemandHit1, pixel);
      let h2 = textureLoad(skyDemandHit2, pixel);
      atomicAdd(&skyDemandGroupProcessed, 1u);
      if (skyDemandMaterialEligible(h0, h1, h2)) { atomicAdd(&skyDemandGroupEligible, 1u); }
    }
  }
  workgroupBarrier();
  if (lane == 0u) {
    atomicAdd(&skyDemandCounters.eligible, atomicLoad(&skyDemandGroupEligible));
    atomicAdd(&skyDemandCounters.processed, atomicLoad(&skyDemandGroupProcessed));
  }
}
`;
  const finalize = common + `
struct SpecularSkyDemandOutput {
  eligible: u32, admitted: u32, generation: u32, completion: u32,
  x: u32, y: u32, z: u32, pad: u32,
}
@group(2) @binding(2) var<storage, read_write> skyDemandOutput: SpecularSkyDemandOutput;
@compute @workgroup_size(1)
fn specularSkyDemandFinalizeMain(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid != vec3u(0u))) { return; }
  let eligible = atomicLoad(&skyDemandCounters.eligible);
  let processed = atomicLoad(&skyDemandCounters.processed);
  let valid = skyDemandViewValid() && processed == skyDemandConfig.width * skyDemandConfig.height
    && eligible <= processed;
  let admitted = valid && skyDemandPhysicalValid()
    && skyDemandConfig.minEligible > 0u && eligible >= skyDemandConfig.minEligible;
  skyDemandOutput.eligible = eligible;
  skyDemandOutput.admitted = select(0u, 1u, admitted);
  skyDemandOutput.generation = skyDemandConfig.generation;
  skyDemandOutput.completion = select(0u, 0x534b5931u, valid);
  skyDemandOutput.x = select(0u, 32u, admitted);
  skyDemandOutput.y = select(0u, 16u, admitted);
  skyDemandOutput.z = select(0u, 1u, admitted);
  skyDemandOutput.pad = 0u;
}
`;
  return Object.freeze({ classify, finalize });
}
