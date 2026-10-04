// Compose after liquid-glass-contact.wgsl. Private solver-local samples only.
// First bodyCount records are rigid glass-local; the rest are stationary floor.
// sample.w is opaque padding, NEVER mass or fluid/solid phase.
// pose16: count, bodyCount, capacity, reserved0.
struct BoundaryPoseParams {
  count: u32,
  bodyCount: u32,
  capacity: u32,
  reserved0: u32,
}
@group(0) @binding(0) var<uniform> poseParams: BoundaryPoseParams;
@group(0) @binding(1) var<storage, read> localSamples: array<vec4f>;
@group(0) @binding(2) var<storage, read> frozenVessel: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> posedSamples: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> frameStatus: array<atomic<u32>>;
fn poseReject() {
  if (arrayLength(&frameStatus) >= 4u) { atomicOr(&frameStatus[0], 1u); }
}
fn poseLocal(v: vec3f) -> bool {
  return glassFiniteVec3(v) && all(abs(v) <= vec3f(4096.0));
}
fn poseMetadataOk() -> bool {
  if (poseParams.reserved0 != 0u) { return false; }
  if (poseParams.capacity < 1u || poseParams.capacity > 65536u) { return false; }
  if (poseParams.count > 65536u || poseParams.bodyCount > 65536u) { return false; }
  if (poseParams.count > poseParams.capacity || poseParams.bodyCount > poseParams.count) { return false; }
  if (arrayLength(&frameStatus) < 4u) { return false; }
  if (arrayLength(&frozenVessel) < 3u) { return false; }
  if (arrayLength(&posedSamples) < poseParams.capacity) { return false; }
  if (poseParams.count > 0u && arrayLength(&localSamples) < poseParams.count) { return false; }
  let position = frozenVessel[0];
  let quaternion = frozenVessel[1];
  let clock = frozenVessel[2];
  if (!glassFiniteVec4(position) || !glassFiniteVec4(quaternion) || !glassFiniteVec4(clock)) {
    return false;
  }
  if (!poseLocal(position.xyz)) { return false; }
  if (!(length(quaternion) > 0.0) || !glassFiniteF32(length(quaternion))) { return false; }
  if (abs(length(quaternion) - 1.0) > 1.0e-5) { return false; }
  let oriented = glassNormalizeQuat(quaternion);
  if (!(length(oriented) > 0.0) || !glassFiniteVec4(oriented)) { return false; }
  return true;
}
@compute @workgroup_size(64)
fn poseBoundarySamples(@builtin(global_invocation_id) id: vec3u) {
  if (!poseMetadataOk()) { poseReject(); return; }
  let i = id.x;
  if (i >= poseParams.count) { return; }
  if (i >= arrayLength(&localSamples) || i >= arrayLength(&posedSamples)) { poseReject(); return; }
  let sample = localSamples[i];
  if (!glassFiniteVec4(sample) || !poseLocal(sample.xyz)) { poseReject(); return; }
  if (i >= poseParams.bodyCount) {
    posedSamples[i] = sample;
    return;
  }
  let oriented = glassNormalizeQuat(frozenVessel[1]);
  if (!(length(oriented) > 0.0) || !glassFiniteVec4(oriented)) { poseReject(); return; }
  let world = frozenVessel[0].xyz + glassRotateByQuat(oriented, sample.xyz);
  if (!poseLocal(world)) { poseReject(); return; }
  posedSamples[i] = vec4f(world, sample.w);
}
