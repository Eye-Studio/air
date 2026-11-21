// Compose after liquid-glass-contact.wgsl. Local meters; no density projection.
struct LiquidMotionParameters {
  gravityDt: vec4f,
  dimensions: vec4f,
  particle: vec4f, // radius, tolerance, authored angular-path bound, floor height
  previousPosition: vec4f, // xyz + floor enabled flag (exact 0/1)
  previousQuaternion: vec4f,
  position: vec4f, // xyz + floor enabled flag (exact 0/1, must match previous)
  quaternion: vec4f,
  // particle count, contact work per particle,
  // floor-contact evidence flags (bit0=enable writes, bit1=clear bits this dispatch), reserved
  limits: vec4u,
}
@group(0) @binding(0) var<uniform> motionParameters: LiquidMotionParameters;
@group(0) @binding(1) var<storage, read> motionPositions: array<vec4f>;
@group(0) @binding(2) var<storage, read> motionVelocities: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> motionCandidates: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> velocityCandidates: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> motionStatus: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> publishedPositions: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> publishedVelocities: array<vec4f>;
/*FLOOR_CONTACT_EVIDENCE*/
@group(0) @binding(8) var<storage, read_write> floorContactBits: array<u32>;
/*FLOOR_CONTACT_EVIDENCE_END*/

fn motionFinite(v: vec3f) -> bool { return all(abs(v) <= vec3f(3.402823466e38)); }
fn motionFloorEvidenceEnabled() -> bool {
  return (motionParameters.limits.z & 1u) != 0u;
}
fn motionFloorEvidenceClear() -> bool {
  return (motionParameters.limits.z & 2u) != 0u;
}
fn motionCapacities() -> bool {
  let n = motionParameters.limits.x;
  var ok = n <= 8192u && motionParameters.limits.y > 0u && motionParameters.limits.y <= 8192u
    && arrayLength(&motionStatus) >= 4u && arrayLength(&motionPositions) >= n
    && arrayLength(&motionVelocities) >= n && arrayLength(&motionCandidates) >= n
    && arrayLength(&velocityCandidates) >= n && arrayLength(&publishedPositions) >= n
    && arrayLength(&publishedVelocities) >= n;
  /*FLOOR_CONTACT_EVIDENCE*/
  if (motionFloorEvidenceEnabled()) {
    ok = ok && arrayLength(&floorContactBits) >= n;
  }
  /*FLOOR_CONTACT_EVIDENCE_END*/
  return ok;
}
fn motionFloorValid() -> bool {
  return glassFloorPacketValid(motionParameters.particle.w,
    motionParameters.previousPosition.w, motionParameters.position.w, motionParameters.particle.x);
}
@compute @workgroup_size(64)
fn clearMotion(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < 4u && id.x < arrayLength(&motionStatus)) { atomicStore(&motionStatus[id.x], 0u); }
  if (id.x == 0u && arrayLength(&motionStatus) >= 4u && (!motionCapacities() || !motionFloorValid())) {
    atomicOr(&motionStatus[0], 1u);
  }
  /*FLOOR_CONTACT_EVIDENCE*/
  let i = id.x;
  if (motionFloorEvidenceEnabled() && motionFloorEvidenceClear()
    && motionCapacities() && i < motionParameters.limits.x) {
    floorContactBits[i] = 0u;
  }
  /*FLOOR_CONTACT_EVIDENCE_END*/
}
@compute @workgroup_size(64)
fn predictLiquid(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i == 0u && arrayLength(&motionStatus) >= 4u && !motionFloorValid()) {
    atomicOr(&motionStatus[0], 1u);
  }
  if (!motionCapacities() || i >= motionParameters.limits.x) { return; }
  if (atomicLoad(&motionStatus[0]) != 0u) { return; }
  let dt = motionParameters.gravityDt.w;
  let start = motionPositions[i].xyz;
  let originalVelocity = motionVelocities[i].xyz;
  let angularPath = motionParameters.particle.z;
  if (!(dt >= 0.0) || dt > 1.0 || !motionFinite(start) || !motionFinite(originalVelocity)
    || !motionFinite(motionParameters.gravityDt.xyz)
    || !(angularPath >= 0.0) || angularPath > GLASS_PI * 0.5) {
    atomicOr(&motionStatus[0], 1u); return;
  }
  if (dt == 0.0) {
    let pausedQ0 = glassNormalizeQuat(motionParameters.previousQuaternion);
    var pausedQ1 = glassNormalizeQuat(motionParameters.quaternion);
    if (dot(pausedQ0, pausedQ1) < 0.0) { pausedQ1 = -pausedQ1; }
    if (angularPath != 0.0 || !motionFinite(motionParameters.previousPosition.xyz)
      || !motionFinite(motionParameters.position.xyz)
      || any(motionParameters.previousPosition.xyz != motionParameters.position.xyz)
      || !(dot(pausedQ0, pausedQ0) > 0.0) || !(dot(pausedQ1, pausedQ1) > 0.0)
      || any(pausedQ0 != pausedQ1)
      || !motionFloorValid()) {
      atomicOr(&motionStatus[0], 1u); return;
    }
    motionCandidates[i] = motionPositions[i];
    velocityCandidates[i] = motionVelocities[i];
    return;
  }
  let q0 = glassNormalizeQuat(motionParameters.previousQuaternion);
  var q1 = glassNormalizeQuat(motionParameters.quaternion);
  if (dot(q0, q1) < 0.0) { q1 = -q1; }
  if (glassChordAngle(q0, q1) > angularPath + 1.0e-5) {
    atomicOr(&motionStatus[0], 1u); return;
  }
  let velocity = originalVelocity + motionParameters.gravityDt.xyz * dt;
  if (!motionFinite(velocity)) { atomicOr(&motionStatus[0], 1u); return; }
  let glass = GlassMotion(motionParameters.previousPosition.xyz,
    motionParameters.previousQuaternion, motionParameters.position.xyz,
    motionParameters.quaternion, motionParameters.dimensions);
  let floor = vec2f(motionParameters.particle.w, motionParameters.previousPosition.w);
  let result = resolveLiquidWorldContact(start, velocity, dt, motionParameters.particle.x,
    glass, motionParameters.particle.y, motionParameters.limits.y, floor);
  atomicAdd(&motionStatus[1], result.work);
  if (result.ok == 0u || !motionFinite(result.position) || !motionFinite(result.velocity)) {
    atomicOr(&motionStatus[0], 1u); atomicAdd(&motionStatus[2], 1u); return;
  }
  motionCandidates[i] = vec4f(result.position, motionPositions[i].w);
  velocityCandidates[i] = vec4f(result.velocity, motionVelocities[i].w);
  /*FLOOR_CONTACT_EVIDENCE*/
  // OR true successful floor apply across initial + static CCD predicts.
  if (motionFloorEvidenceEnabled() && result.floorContact != 0u) {
    floorContactBits[i] = 1u;
  }
  /*FLOOR_CONTACT_EVIDENCE_END*/
}
@compute @workgroup_size(64)
fn commitMotion(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= motionParameters.limits.x || i >= arrayLength(&motionPositions)
    || i >= arrayLength(&motionVelocities) || i >= arrayLength(&publishedPositions)
    || i >= arrayLength(&publishedVelocities)) { return; }
  if (!motionCapacities() || atomicLoad(&motionStatus[0]) != 0u) {
    publishedPositions[i] = motionPositions[i];
    publishedVelocities[i] = motionVelocities[i];
    /*FLOOR_CONTACT_EVIDENCE*/
    // Motion rollback: clear any candidate floor bits for this particle.
    if (motionFloorEvidenceEnabled() && i < arrayLength(&floorContactBits)) {
      floorContactBits[i] = 0u;
    }
    /*FLOOR_CONTACT_EVIDENCE_END*/
    return;
  }
  publishedPositions[i] = motionCandidates[i];
  publishedVelocities[i] = velocityCandidates[i];
}
