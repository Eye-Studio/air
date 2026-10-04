// Reused query scratch; persistent controller state and field are untouched.
@group(0) @binding(0) var<uniform> lirCounts: vec4<u32>;
@group(0) @binding(1) var<storage, read_write> lirHeads: array<atomic<u32>>;
@group(0) @binding(2) var<storage, read_write> lirLeaves: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> lirCells: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> lirPartials: array<vec4<u32>>;
@group(0) @binding(5) var<storage, read> lirState: array<u32>;

@compute @workgroup_size(64)
fn resetLiquidIsoScratch(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (lirState[4] != 0u) { return; }
  let i = gid.x;
  if (i < lirCounts.x) {
    atomicStore(&lirHeads[i], 0xffffffffu);
    lirCells[i] = vec4<f32>(-123.0);
  }
  if (i < lirCounts.y) { lirLeaves[i] = vec4<f32>(-123.0); }
  if (i < lirCounts.z) { lirPartials[i] = vec4<u32>(0xffffffffu); }
}
