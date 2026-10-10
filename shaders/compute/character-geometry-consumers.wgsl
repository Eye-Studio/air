// Run after characterGeometryFinalize and before drawIndexedIndirect.
// Uniform words: indexCount, vertexCount (full source), currentEpoch, reserved0.
@group(0) @binding(0) var<uniform> drawGateParams: vec4u;
// Admission words: epoch, status, invalid, processed.
@group(0) @binding(1) var<storage, read> admission: array<u32>;
@group(0) @binding(2) var<storage, read_write> drawIndexedIndirect: array<u32>;

@compute @workgroup_size(64)
fn characterGeometryDrawGate(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid != vec3u(0u))) { return; }
  if (arrayLength(&drawIndexedIndirect) < 5u) { return; }

  // Reused arguments must fail closed even for absent or poisoned admission.
  drawIndexedIndirect[0] = 0u;
  drawIndexedIndirect[1] = 0u;
  drawIndexedIndirect[2] = 0u;
  drawIndexedIndirect[3] = 0u;
  drawIndexedIndirect[4] = 0u;

  if (arrayLength(&admission) < 4u) { return; }
  let indexCount = drawGateParams.x;
  let vertexCount = drawGateParams.y;
  let currentEpoch = drawGateParams.z;
  if (drawGateParams.w != 0u) { return; }
  if (currentEpoch < 1u || currentEpoch > 0xffffffu) { return; }
  if (vertexCount < 1u || vertexCount > 131072u) { return; }
  if (indexCount == 0u || indexCount % 3u != 0u) { return; }
  if (admission[0] != currentEpoch || admission[1] != 0u ||
      admission[2] != 0u || admission[3] != vertexCount) { return; }

  drawIndexedIndirect[0] = indexCount;
  drawIndexedIndirect[1] = 1u;
}
