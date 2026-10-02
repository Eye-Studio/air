// Root transaction publication. All substeps operate on private working state.
struct LiquidRootParameters {
  count: u32,
  reserved0: u32,
  reserved1: u32,
  reserved2: u32,
}
@group(0) @binding(0) var<uniform> rootParameters: LiquidRootParameters;
@group(0) @binding(1) var<storage, read_write> rootStatus: array<atomic<u32>>;
@group(0) @binding(2) var<storage, read> workingPositions: array<vec4f>;
@group(0) @binding(3) var<storage, read> workingVelocities: array<vec4f>;
@group(0) @binding(4) var<storage, read> workingVessel: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> committedPositions: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> committedVelocities: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> committedVessel: array<vec4f>;

fn rootCapacityValid() -> bool {
  let n = rootParameters.count;
  return n <= 8192u && arrayLength(&rootStatus) >= 132u
    && arrayLength(&workingPositions) >= n && arrayLength(&workingVelocities) >= n
    && arrayLength(&committedPositions) >= n && arrayLength(&committedVelocities) >= n
    && arrayLength(&workingVessel) >= 3u && arrayLength(&committedVessel) >= 3u;
}

// This separate dispatch completes before publication can write any buffer.
@compute @workgroup_size(64)
fn validateRootPublication(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u || arrayLength(&rootStatus) == 0u) { return; }
  if (!rootCapacityValid()) { atomicOr(&rootStatus[0], 1u); }
}

@compute @workgroup_size(64)
fn publishRoot(@builtin(global_invocation_id) id: vec3u) {
  // Do not introduce a failure here: other workgroups may already be publishing.
  if (!rootCapacityValid() || atomicLoad(&rootStatus[0]) != 0u) { return; }
  if (id.x < rootParameters.count) {
    committedPositions[id.x] = workingPositions[id.x];
    committedVelocities[id.x] = workingVelocities[id.x];
  }
  // A paused last substep must not undo earlier steps; no dt test belongs here.
  if (id.x == 0u) {
    for (var i = 0u; i < 3u; i++) { committedVessel[i] = workingVessel[i]; }
  }
}
