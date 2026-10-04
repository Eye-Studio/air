// Candidate and controller belong to the same frozen query chain.
// Separate output retains the last publication on every non-accepted result.
@group(0) @binding(0) var<uniform> lipDimensions: vec4<u32>;
@group(0) @binding(1) var<storage, read> lipState: array<u32>;
@group(0) @binding(2) var<storage, read> lipCandidate: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> lipPublished: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> lipReduction: array<u32>;

fn lipAccepted() -> bool {
  if (arrayLength(&lipState) != 12u || arrayLength(&lipReduction) != 8u || arrayLength(&lipCandidate) < 8u
      || arrayLength(&lipCandidate) != arrayLength(&lipPublished)) { return false; }
  if (lipState[4] != 1u || lipState[6] != 0u || lipState[3] != lipState[2]
      || lipState[5] == 0u || lipState[5] > 32u || lipState[7] > 2u
      || any(vec4<u32>(lipState[8], lipState[9], lipState[10], lipState[11]) != vec4<u32>(0u))) { return false; }
  let isoBits = lipState[3] & 0x7fffffffu;
  if (isoBits != 0u && (isoBits < 0x00800000u || isoBits >= 0x7f800000u)) { return false; }
  let d = lipDimensions.xyz;
  if (any(d < vec3<u32>(2u)) || any(d > vec3<u32>(64u))
      || d.x*d.y*d.z != lipDimensions.w
      || 8u+lipDimensions.w > arrayLength(&lipCandidate)) { return false; }
  // This query's endpoint is cleared before later terminal slots: commit once.
  let cells = (d.x-1u)*(d.y-1u)*(d.z-1u);
  if (lipReduction[0] != 0u || lipReduction[1] != cells
      || lipReduction[2] != 1u || lipReduction[3] != 0u) { return false; }
  let a = lipCandidate[0];
  let b = lipCandidate[1];
  return all(a == vec4<f32>(2.0, 1.0, f32(d.x), f32(d.y)))
      && b.x == f32(d.z) && b.z == 1.0 && b.w == 0.0
      && all(lipCandidate[7] == vec4<f32>(0.0));
}

@compute @workgroup_size(64)
fn publishLiquidIso(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (!lipAccepted()) { return; }
  let i = gid.x;
  if (i >= arrayLength(&lipPublished)) { return; }
  var value = lipCandidate[i];
  if (i == 1u) { value.y = bitcast<f32>(lipState[3]); }
  lipPublished[i] = value;
}
