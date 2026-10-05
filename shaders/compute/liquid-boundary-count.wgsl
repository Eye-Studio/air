// Immutable per-encode count snapshot, after adaptive floor publication.
struct BoundaryCountParams { control: vec4u } // countF, staticB, producerCapacity, boundaryCapacity
@group(0) @binding(0) var<uniform> cp: BoundaryCountParams;
@group(0) @binding(1) var<storage, read> producer: array<u32>;
@group(0) @binding(2) var<storage, read_write> snapshot: array<u32>;

@compute @workgroup_size(1)
fn resolveBoundaryCount() {
  if (arrayLength(&snapshot) != 4u) { return; }
  snapshot[0] = 0xffffffffu; snapshot[1] = 0xffffffffu;
  snapshot[2] = 1u; snapshot[3] = 0u;
  if (arrayLength(&producer) != 4u) { return; }
  if (producer[0] != 0u) { return; }
  if (cp.control.x > 65536u || cp.control.y > cp.control.w || cp.control.w > 65536u) { return; }
  if (producer[2] > cp.control.z || producer[2] > cp.control.w - cp.control.y) { return; }
  let countB = producer[2] + cp.control.y;
  if (cp.control.x > 65536u - countB) { return; }
  snapshot[0] = cp.control.x + countB; snapshot[1] = countB;
  snapshot[2] = 0u;
}
