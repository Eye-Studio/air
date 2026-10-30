export const COMPLETE_OPTICAL_DEPTH_QUERY_ENTRY = `
@group(0) @binding(2) var<storage,read> odQueries: array<vec2f>;
@group(0) @binding(3) var<storage,read_write> odResults: array<vec4f>;
@compute @workgroup_size(64)
fn opticalDepthQuery(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&odQueries)) { return; }
  let q = odQueries[id.x];
  let depth = odCompleteDepth(odModel, q.x, q.y);
  odResults[id.x] = vec4f(depth, exp(-depth * vec3f(10.802e-6, 18.558e-6, 38.100e-6)));
}
`;
