// Compose with liquid-glass-contact.wgsl. Private stage state until final commit.
// QA witness: LIQUID_FLOOR_WALL_DRAG_PER_S is boundary tangential dissipation on
// admissible floor contact after liquidWorldProjectFinalVelocity; not cohesion.
const LIQUID_FLOOR_WALL_DRAG_PER_S: f32 = 0.0;

fn liquidFrameFloorDragSegmentVelocity(floorVelocity: vec3f, normalPart: vec3f,
  tangential: vec3f, dragT: f32, damp: f32) -> vec3f {
  return floorVelocity + normalPart + tangential * (1.0 - dragT * damp);
}

fn liquidFrameFloorDragAdmissible(candidate: vec3f, floorVelocity: vec3f, floorN: vec3f,
  wallActive: bool, bottomActive: bool, wall: GlassBoundaryHit, bottom: GlassBoundaryHit,
  wallVelocity: vec3f, bottomVelocity: vec3f, velocityTolerance: f32) -> bool {
  if (!glassFiniteVec3(candidate)
    || dot(candidate - floorVelocity, floorN) < -velocityTolerance) {
    return false;
  }
  if (wallActive && dot(candidate - wallVelocity, wall.normal) < -velocityTolerance) {
    return false;
  }
  if (bottomActive && dot(candidate - bottomVelocity, bottom.normal) < -velocityTolerance) {
    return false;
  }
  return true;
}

fn liquidFrameApplyAdmissibleFloorWallDrag(position: vec3f, velocity: vec3f,
  derived: GlassMotionDerived, dims: GlassDims, radius: f32, tolerance: f32,
  floor: vec2f, dt: f32) -> GlassContactResult {
  if (dt <= 0.0 || LIQUID_FLOOR_WALL_DRAG_PER_S <= 0.0 || floor.y != 1.0) {
    return glassOk(position, velocity, 0u);
  }
  if (!glassFloorPacketValid(floor.x, floor.y, floor.y, radius)) {
    return glassFail(position, velocity, 0u);
  }
  let floorClear = glassFloorClearance(position, floor.x, radius);
  if (!glassFiniteF32(floorClear) || abs(floorClear) > tolerance * 8.0) {
    return glassOk(position, velocity, 0u);
  }
  let finalPose = glassPoseAt(derived, 1.0);
  let wall = glassQueryFeature(finalPose, dims, position, 1u);
  let bottom = glassQueryFeature(finalPose, dims, position, 2u);
  if (!wall.valid || !bottom.valid) {
    return glassFail(position, velocity, 0u);
  }
  let wallActive = abs(wall.distance - radius) <= tolerance * 8.0;
  let bottomActive = abs(bottom.distance - radius) <= tolerance * 8.0;
  let wallVelocity = glassBoundaryVelocityAt(finalPose.position,
    derived.linearVelocity, derived.angularVelocity, wall.surfacePoint);
  let bottomVelocity = glassBoundaryVelocityAt(finalPose.position,
    derived.linearVelocity, derived.angularVelocity, bottom.surfacePoint);
  let floorN = glassFloorNormal();
  let floorVelocity = vec3f(0.0);
  let damp = min(1.0, LIQUID_FLOOR_WALL_DRAG_PER_S * dt);
  let relative = velocity - floorVelocity;
  let normalPart = floorN * dot(relative, floorN);
  let tangential = relative - normalPart;
  let fullyDamped = liquidFrameFloorDragSegmentVelocity(floorVelocity, normalPart, tangential, 1.0, damp);
  let velocityTolerance = GLASS_EPS * 8.0
    * max(1.0, max(length(velocity), max(length(fullyDamped),
      max(length(wallVelocity), max(length(bottomVelocity), length(floorVelocity))))));
  var dragT = 0.0;
  if (liquidFrameFloorDragAdmissible(fullyDamped, floorVelocity, floorN, wallActive, bottomActive,
    wall, bottom, wallVelocity, bottomVelocity, velocityTolerance)) {
    dragT = 1.0;
  } else if (damp > 0.0) {
    var lo = 0.0;
    var hi = 1.0;
    for (var iter = 0; iter < 12; iter++) {
      let mid = (lo + hi) * 0.5;
      let candidate = liquidFrameFloorDragSegmentVelocity(floorVelocity, normalPart, tangential, mid, damp);
      if (liquidFrameFloorDragAdmissible(candidate, floorVelocity, floorN, wallActive, bottomActive,
        wall, bottom, wallVelocity, bottomVelocity, velocityTolerance)) {
        dragT = mid;
        lo = mid;
      } else {
        hi = mid;
      }
    }
  }
  let finalVelocity = liquidFrameFloorDragSegmentVelocity(floorVelocity, normalPart, tangential, dragT, damp);
  if (!liquidFrameFloorDragAdmissible(finalVelocity, floorVelocity, floorN, wallActive, bottomActive,
    wall, bottom, wallVelocity, bottomVelocity, velocityTolerance)) {
    return glassOk(position, velocity, 0u);
  }
  return glassOk(position, finalVelocity, 0u);
}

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
fn frameFloorValid() -> bool {
  return glassFloorPacketValid(frameParameters.particle.w,
    frameParameters.previousPosition.w, frameParameters.position.w, frameParameters.particle.x);
}
fn frameFailure() { atomicOr(&frameStatus[0], 1u); }
fn frameAddCounter(index: u32, value: u32) {
  // Only the fold invocation writes aggregate counters between phase barriers.
  let previous = atomicLoad(&frameStatus[index]);
  if (value > 0xffffffffu - previous) {
    atomicStore(&frameStatus[index], 0xffffffffu);
    frameFailure();
  } else { atomicAdd(&frameStatus[index], value); }
}
@compute @workgroup_size(64)
fn clearFrame(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < 4u && id.x < arrayLength(&frameStatus)) { atomicStore(&frameStatus[id.x], 0u); }
  if (id.x == 0u && arrayLength(&frameStatus) > 0u && (!frameCapacityValid() || !frameFloorValid())) {
    frameFailure();
  }
}
@compute @workgroup_size(64)
fn foldMotion(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u || arrayLength(&frameStatus) < 132u) { return; }
  atomicOr(&frameStatus[0], atomicLoad(&frameStatus[128]));
  frameAddCounter(1u, atomicLoad(&frameStatus[129]));
  frameAddCounter(2u, atomicLoad(&frameStatus[130]));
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
  if (!derived.valid || !glassFiniteVec3(velocity) || !frameFloorValid()) { frameFailure(); return; }
  let floor = vec2f(frameParameters.particle.w, frameParameters.previousPosition.w);
  let result = liquidWorldProjectFinalVelocity(trialPositions[i].xyz, velocity, derived,
    glassParseDims(frameParameters.dimensions), frameParameters.particle.x,
    frameParameters.particle.y, 0u, floor);
  if (result.ok == 0u || !glassFiniteVec3(result.velocity)) { frameFailure(); return; }
  let dragged = liquidFrameApplyAdmissibleFloorWallDrag(trialPositions[i].xyz, result.velocity,
    derived, glassParseDims(frameParameters.dimensions), frameParameters.particle.x,
    frameParameters.particle.y, floor, dt);
  if (dragged.ok == 0u || !glassFiniteVec3(dragged.velocity)) { frameFailure(); return; }
  trialVelocities[i] = vec4f(dragged.velocity, frameVelocities[i].w);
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

// Vessel state reuses the bridge ABI in separate bind groups: three vec4f
// (local position, quaternion, compensated time high/low + reserved words).
// Prepare BEFORE particle publication so invalid metadata rolls back everything.
@compute @workgroup_size(64)
fn prepareVesselFrame(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u || arrayLength(&frameStatus) == 0u) { return; }
  if (arrayLength(&frameStatus) < 132u || arrayLength(&framePositions) < 3u || arrayLength(&outputPositions) < 3u
    || arrayLength(&outputVelocities) < 3u) { frameFailure(); return; }
  if (atomicLoad(&frameStatus[0]) != 0u) { return; }
  let dt = frameParameters.gravityDt.w;
  let oldPosition = framePositions[0];
  let oldQuaternion = framePositions[1];
  let oldClock = framePositions[2];
  let previousQ = glassNormalizeQuat(frameParameters.previousQuaternion);
  var stateQ = glassNormalizeQuat(oldQuaternion);
  if (dot(previousQ, stateQ) < 0.0) { stateQ = -stateQ; }
  let currentQ = glassNormalizeQuat(frameParameters.quaternion);
  if (!glassFiniteVec4(oldPosition) || !glassFiniteVec4(oldClock)
    || !glassFiniteVec4(frameParameters.position) || !glassFiniteVec4(frameParameters.quaternion)
    || !(length(previousQ) > 0.0) || !(length(stateQ) > 0.0) || !(length(currentQ) > 0.0)
    || abs(length(frameParameters.previousQuaternion) - 1.0) > 1.0e-5
    || abs(length(frameParameters.quaternion) - 1.0) > 1.0e-5
    || any(oldPosition.xyz != frameParameters.previousPosition.xyz)
    || glassChordAngle(previousQ, stateQ) > 1.0e-5
    || !(dt >= 0.0) || dt > 1.0 || !glassDimsValid(glassParseDims(frameParameters.dimensions))
    || !(frameParameters.particle.x > frameParameters.particle.y) || !(frameParameters.particle.y > 0.0)
    || !(frameParameters.particle.z >= 0.0) || frameParameters.particle.z > GLASS_ANGLE_LIMIT
    || oldClock.x + oldClock.y < 0.0 || !frameFloorValid()) { frameFailure(); return; }
  var alignedCurrentQ = currentQ;
  if (dot(previousQ, alignedCurrentQ) < 0.0) { alignedCurrentQ = -alignedCurrentQ; }
  if (glassChordAngle(previousQ, alignedCurrentQ) > frameParameters.particle.z + 1.0e-5) {
    frameFailure(); return;
  }
  if (dt == 0.0) {
    if (frameParameters.particle.z != 0.0 || any(previousQ != alignedCurrentQ)
      || any(frameParameters.previousPosition.xyz != frameParameters.position.xyz)) { frameFailure(); return; }
    for (var i = 0u; i < 3u; i++) { outputPositions[i] = framePositions[i]; }
    return;
  }
  // WGSL permits reassociation. Atomic bit round-trips in unused status padding
  // force f32 rounding; otherwise a driver can optimize the residual to zero.
  atomicStore(&frameStatus[60], bitcast<u32>(oldClock.y + dt));
  let delta = bitcast<f32>(atomicLoad(&frameStatus[60]));
  atomicStore(&frameStatus[61], bitcast<u32>(delta - oldClock.y));
  let virtualDt = bitcast<f32>(atomicLoad(&frameStatus[61]));
  atomicStore(&frameStatus[62], bitcast<u32>(delta - virtualDt));
  let recoveredLow = bitcast<f32>(atomicLoad(&frameStatus[62]));
  atomicStore(&frameStatus[63], bitcast<u32>((oldClock.y - recoveredLow) + (dt - virtualDt)));
  let deltaError = bitcast<f32>(atomicLoad(&frameStatus[63]));
  atomicStore(&frameStatus[56], bitcast<u32>(oldClock.x + delta));
  let high = bitcast<f32>(atomicLoad(&frameStatus[56]));
  atomicStore(&frameStatus[57], bitcast<u32>(high - oldClock.x));
  let virtualDelta = bitcast<f32>(atomicLoad(&frameStatus[57]));
  atomicStore(&frameStatus[58], bitcast<u32>(high - virtualDelta));
  let recoveredHigh = bitcast<f32>(atomicLoad(&frameStatus[58]));
  atomicStore(&frameStatus[59], bitcast<u32>((oldClock.x - recoveredHigh) + (delta - virtualDelta)));
  let low = bitcast<f32>(atomicLoad(&frameStatus[59])) + deltaError;
  if (!glassFiniteF32(high) || !glassFiniteF32(low)
    || (high == oldClock.x && low == oldClock.y)) { frameFailure(); return; }
  outputPositions[0] = vec4f(frameParameters.position.xyz, oldPosition.w);
  outputPositions[1] = frameParameters.quaternion;
  outputPositions[2] = vec4f(high, low, oldClock.zw);
}
@compute @workgroup_size(64)
fn commitVesselFrame(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u || arrayLength(&frameStatus) == 0u
    || arrayLength(&framePositions) < 3u || arrayLength(&frameVelocities) < 3u
    || arrayLength(&outputPositions) < 3u) { return; }
  let rollback = atomicLoad(&frameStatus[0]) != 0u || frameParameters.gravityDt.w == 0.0;
  for (var i = 0u; i < 3u; i++) {
    if (rollback) { outputPositions[i] = framePositions[i]; }
    else { outputPositions[i] = frameVelocities[i]; }
  }
}
@compute @workgroup_size(64)
fn validateVesselCommit(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u || arrayLength(&frameStatus) == 0u) { return; }
  if (arrayLength(&frameStatus) < 132u || arrayLength(&framePositions) < 3u
    || arrayLength(&frameVelocities) < 3u || arrayLength(&outputPositions) < 3u) { frameFailure(); }
}
