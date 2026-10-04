// Zero-sized indirect work suppresses all volume passes after terminal control.
// Binding1 is the same persistent state consumed by advanceLiquidIso.
@group(0) @binding(0) var<uniform> lidCounts: vec4u; // cells, queue capacity, reserved zeros
@group(0) @binding(1) var<storage, read> lidState: array<u32>;
@group(0) @binding(2) var<storage, read_write> lidArgs: array<u32>; // five xyz triples

@compute @workgroup_size(1)
fn prepareLiquidIsoDispatch() {
  if (arrayLength(&lidArgs) != 15u) { return; }
  for (var i = 0u; i < 15u; i++) { lidArgs[i] = 0u; }
  if (arrayLength(&lidState) != 12u || lidState[4] != 0u ||
      lidCounts.x == 0u || lidCounts.x > 250047u || lidCounts.y == 0u || lidCounts.y > 65536u ||
      any(lidCounts.zw != vec2u(0u))) { return; }
  lidArgs[0] = min(lidCounts.x, 65535u);
  lidArgs[1] = (lidCounts.x + 65534u) / 65535u;
  lidArgs[2] = 1u;
  let groups = (lidCounts.x + 63u) / 64u;
  lidArgs[3] = (lidCounts.y + 63u) / 64u;
  lidArgs[4] = 1u; lidArgs[5] = 1u;
  lidArgs[6] = groups; lidArgs[7] = 1u; lidArgs[8] = 1u;
  lidArgs[9] = groups; lidArgs[10] = 1u; lidArgs[11] = 1u;
  lidArgs[12] = 1u; lidArgs[13] = 1u; lidArgs[14] = 1u;
}
