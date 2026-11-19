(function () {
  // Nonzero status must not leave consumers on partial/stale BVH. Native encode_into
  // has no status readback: revoke publishes an inverted root AABB in-buffer (escape/
  // triangle topology untouched) so traversal misses without new consumer bindings.
  const source = /* wgsl */ `
struct ShadowRefitParams {
  model: mat4x4f,
  shape: vec4u, // vertices, triangles, nodes, output base in floats
  phase: vec4u, // reduction metadata offset/count; zw reserved
};
@group(0) @binding(0) var<uniform> params: ShadowRefitParams;
@group(0) @binding(1) var<storage, read> pose: array<f32>; // xyz then uv
@group(0) @binding(2) var<storage, read_write> transformed: array<vec4f>;
@group(0) @binding(3) var<storage, read> metadata: array<u32>;
@group(0) @binding(4) var<storage, read_write> output: array<f32>;
@group(0) @binding(5) var<storage, read_write> status: atomic<u32>;

fn shadowRefitFinite(v: f32) -> bool {
  return abs(v) <= 3.402823466e38;
}

// Invert root lo/hi only. Never rewrite escape(+3)/triangle(+7): recovery next frame
// reseeds bounds through leaves/reduce while topology stays resident.
fn shadowRefitRevokePublication() {
  let b = params.shape.w;
  output[b] = 1.0; output[b + 1u] = 1.0; output[b + 2u] = 1.0;
  output[b + 4u] = 0.0; output[b + 5u] = 0.0; output[b + 6u] = 0.0;
}

@compute @workgroup_size(1)
fn shadowRefitReset() {
  atomicStore(&status, 0u);
}

@compute @workgroup_size(128)
fn shadowRefitTransform(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= params.shape.x) { return; }
  let p = i * 3u;
  let uv = params.shape.x * 3u + i * 2u;
  let q = params.model * vec4f(pose[p], pose[p + 1u], pose[p + 2u], 1.0);
  if (!shadowRefitFinite(q.x) || !shadowRefitFinite(q.y) || !shadowRefitFinite(q.z)
      || !shadowRefitFinite(pose[uv]) || !shadowRefitFinite(pose[uv + 1u])) {
    atomicOr(&status, 1u);
    return;
  }
  transformed[i] = q;
}

fn shadowRefitBounds(node: u32, lo: vec3f, hi: vec3f) {
  let b = params.shape.w + node * 8u;
  output[b] = lo.x; output[b + 1u] = lo.y; output[b + 2u] = lo.z;
  output[b + 4u] = hi.x; output[b + 5u] = hi.y; output[b + 6u] = hi.z;
}

@compute @workgroup_size(128)
fn shadowRefitLeaves(@builtin(global_invocation_id) gid: vec3u) {
  let t = gid.x;
  if (t >= params.shape.y) { return; }
  if (atomicLoad(&status) != 0u) {
    // Only one lane publishes failure, after the transform dispatch completes.
    if (t == 0u) { shadowRefitRevokePublication(); }
    return;
  }
  let a = metadata[t * 3u];
  let b = metadata[t * 3u + 1u];
  let c = metadata[t * 3u + 2u];
  let p0 = transformed[a].xyz;
  let p1 = transformed[b].xyz;
  let p2 = transformed[c].xyz;
  let o = params.shape.w + params.shape.z * 8u + t * 16u;
  output[o] = p0.x; output[o + 1u] = p0.y; output[o + 2u] = p0.z;
  output[o + 3u] = p1.x; output[o + 4u] = p1.y; output[o + 5u] = p1.z;
  output[o + 6u] = p2.x; output[o + 7u] = p2.y; output[o + 8u] = p2.z;
  let uvBase = params.shape.x * 3u;
  output[o + 9u] = pose[uvBase + a * 2u]; output[o + 10u] = pose[uvBase + a * 2u + 1u];
  output[o + 11u] = pose[uvBase + b * 2u]; output[o + 12u] = pose[uvBase + b * 2u + 1u];
  output[o + 13u] = pose[uvBase + c * 2u]; output[o + 14u] = pose[uvBase + c * 2u + 1u];
  output[o + 15u] = 0.0;
  shadowRefitBounds(metadata[params.shape.y * 3u + t],
    min(p0, min(p1, p2)) - vec3f(1e-4), max(p0, max(p1, p2)) + vec3f(1e-4));
}

// Each depth is a separate dispatch, deepest first; no cross-workgroup spin.
@compute @workgroup_size(128)
fn shadowRefitReduce(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= params.phase.y || atomicLoad(&status) != 0u) { return; }
  let node = metadata[params.phase.x + gid.x];
  let left = params.shape.w + (node + 1u) * 8u;
  let right = params.shape.w + u32(output[left + 3u]) * 8u;
  shadowRefitBounds(node,
    min(vec3f(output[left], output[left + 1u], output[left + 2u]),
        vec3f(output[right], output[right + 1u], output[right + 2u])),
    max(vec3f(output[left + 4u], output[left + 5u], output[left + 6u]),
        vec3f(output[right + 4u], output[right + 5u], output[right + 6u])));
}
`;
  window.EngineCharacterShadowRefitShaders = Object.freeze({ source });
})();
