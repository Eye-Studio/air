// Compose with liquid-glass-contact.wgsl. Private stage state until final commit.
struct LiquidFrameParameters {
  gravityDt: vec4f,
  dimensions: vec4f,
  particle: vec4f,
  previousPosition: vec4f,
  previousQuaternion: vec4f,
  position: vec4f,
  quaternion: vec4f,
  limits: vec4u,
}
@group(0) @binding(0) var<uniform> frameParameters: LiquidFrameParameters;
@group(0) @binding(1) var<storage, read> framePositions: array<vec4f>;
@group(0) @binding(2) var<storage, read> frameVelocities: array<vec4f>;
@group(0) @binding(3) var<storage, read> trialPositions: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> trialVelocities: array<vec4f>;
// Stage status ranges begin at256/512bytes, respecting storage offset alignment.
@group(0) @binding(5) var<storage, read_write> frameStatus: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> outputPositions: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> outputVelocities: array<vec4f>;

fn frameCapacityValid() -> bool {
  let n = frameParameters.limits.x;
  return n <= 8192u && arrayLength(&frameStatus) >= 132u
    && arrayLength(&framePositions) >= n && arrayLength(&frameVelocities) >= n
    && arrayLength(&trialPositions) >= n && arrayLength(&trialVelocities) >= n
    && arrayLength(&outputPositions) >= n && arrayLength(&outputVelocities) >= n;
}
fn frameFailure() { atomicOr(&frameStatus[0], 1u); }
@compute @workgroup_size(64)
fn clearFrame(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < 4u && id.x < arrayLength(&frameStatus)) { atomicStore(&frameStatus[id.x], 0u); }
  if (id.x == 0u && arrayLength(&frameStatus) > 0u && !frameCapacityValid()) { frameFailure(); }
}
@compute @workgroup_size(64)
fn foldMotion(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u || arrayLength(&frameStatus) < 132u) { return; }
  atomicOr(&frameStatus[0], atomicLoad(&frameStatus[128]));
  atomicAdd(&frameStatus[1], atomicLoad(&frameStatus[129]));
  atomicAdd(&frameStatus[2], atomicLoad(&frameStatus[130]));
}
@compute @workgroup_size(64)
fn foldDensity(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u || arrayLength(&frameStatus) < 132u) { return; }
  atomicOr(&frameStatus[0], atomicLoad(&frameStatus[64]));
}
@compute @workgroup_size(64)
fn prepareCorrection(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (!frameCapacityValid() || i >= frameParameters.limits.x) { return; }
  // Static current-pose correction CCD uses dt=1, not the physical frame dt.
  let displacement = outputPositions[i].xyz - trialPositions[i].xyz;
  if (!glassFiniteVec3(displacement)) { frameFailure(); return; }
  trialVelocities[i] = vec4f(displacement, frameVelocities[i].w);
}
@compute @workgroup_size(64)
fn reconstructVelocity(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (!frameCapacityValid() || i >= frameParameters.limits.x) { return; }
  if (atomicLoad(&frameStatus[0]) != 0u) { return; }
  let dt = frameParameters.gravityDt.w;
  if (dt == 0.0) {
    // The motion pass already checked paused endpoint equivalence.
    trialVelocities[i] = frameVelocities[i]; return;
  }
  if (!(dt > 0.0) || !glassFiniteF32(dt)) { frameFailure(); return; }
  let velocity = (trialPositions[i].xyz - framePositions[i].xyz) / dt;
  let motion = GlassMotion(frameParameters.previousPosition.xyz,
    frameParameters.previousQuaternion, frameParameters.position.xyz,
    frameParameters.quaternion, frameParameters.dimensions);
  let derived = glassDeriveMotion(motion, dt, frameParameters.particle.y);
  if (!derived.valid || !glassFiniteVec3(velocity)) { frameFailure(); return; }
  let result = glassProjectFinalVelocity(trialPositions[i].xyz, velocity, derived,
    glassParseDims(frameParameters.dimensions), frameParameters.particle.x,
    frameParameters.particle.y, 0u);
  if (result.ok == 0u || !glassFiniteVec3(result.velocity)) { frameFailure(); return; }
  trialVelocities[i] = vec4f(result.velocity, frameVelocities[i].w);
}
@compute @workgroup_size(64)
fn commitFrame(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= frameParameters.limits.x || i >= arrayLength(&framePositions)
    || i >= arrayLength(&frameVelocities) || i >= arrayLength(&outputPositions)
    || i >= arrayLength(&outputVelocities)) { return; }
  if (!frameCapacityValid() || atomicLoad(&frameStatus[0]) != 0u) {
    outputPositions[i] = framePositions[i]; outputVelocities[i] = frameVelocities[i]; return;
  }
  if (frameParameters.gravityDt.w == 0.0) {
    outputPositions[i] = framePositions[i]; outputVelocities[i] = frameVelocities[i]; return;
  }
  outputPositions[i] = trialPositions[i]; outputVelocities[i] = trialVelocities[i];
}
