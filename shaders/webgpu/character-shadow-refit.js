(function () {
  // Candidate only: the renderer must reject a frame when status is nonzero.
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
  if (t >= params.shape.y || atomicLoad(&status) != 0u) { return; }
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

  function mustReplace(input, pattern, replacement) {
    if (!input.includes(pattern)) {
      throw new Error('character shadow refit geometry source patch missed');
    }
    return input.replace(pattern, replacement);
  }

  // Optional exact-GPU consumer: derived from CPU source; not an independent WGSL copy.
  function buildGpuGeometrySource(cpuSource) {
    // Word0 is pending/final admission; word4 is the in-flight error latch.
    let out = cpuSource.replaceAll('&status', '&status[4]');
    out = mustReplace(out, 'status: atomic<u32>;', 'status: array<atomic<u32>>;');
    out = mustReplace(
      out,
      'phase: vec4u, // reduction metadata offset/count; zw reserved',
      'phase: vec4u, // reduction metadata offset/count; z epoch, w=1 exact GPU mode',
    );
    out = mustReplace(
      out,
      '@group(0) @binding(5) var<storage, read_write> status: array<atomic<u32>>;\n',
      `@group(0) @binding(5) var<storage, read_write> status: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read> geometryAdmission: array<u32>;

fn shadowRefitGeometryValid() -> bool {
  if (arrayLength(&geometryAdmission) < 4u) { return false; }
  let epoch = params.phase.z;
  if (epoch < 1u || epoch > 0xffffffu) { return false; }
  if (params.shape.x < 1u || params.shape.x > 131072u) { return false; }
  if (params.phase.w != 1u) { return false; }
  if (geometryAdmission[0] != epoch
      || geometryAdmission[1] != 0u
      || geometryAdmission[2] != 0u
      || geometryAdmission[3] != params.shape.x) { return false; }
  return true;
}

`,
    );
    out = mustReplace(
      out,
      `fn shadowRefitReset() {
  atomicStore(&status[4], 0u);
}`,
      `fn shadowRefitReset() {
  atomicStore(&status[0], 1u);
  atomicStore(&status[1], 0u);
  atomicStore(&status[2], 0u);
  atomicStore(&status[3], 0u);
  atomicStore(&status[4], select(1u, 0u, shadowRefitGeometryValid()));
}`,
    );
    out = mustReplace(
      out,
      `fn shadowRefitTransform(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= params.shape.x) { return; }
  let p = i * 3u;`,
      `fn shadowRefitTransform(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= params.shape.x) { return; }
  if (atomicLoad(&status[4]) != 0u) { return; }
  let p = i * 3u;`,
    );
    out = mustReplace(out, '  transformed[i] = q;',
      '  transformed[i] = q;\n  atomicAdd(&status[1], 1u);');
    out = mustReplace(out, '  output[o + 15u] = 0.0;',
      '  output[o + 15u] = 0.0;\n  atomicAdd(&status[2], 1u);');
    out = mustReplace(out, '  let node = metadata[params.phase.x + gid.x];',
      '  atomicAdd(&status[3], 1u);\n  let node = metadata[params.phase.x + gid.x];');
    out += `
@compute @workgroup_size(1)
fn shadowRefitFinalize() {
  let valid = shadowRefitGeometryValid() && atomicLoad(&status[4]) == 0u
    && atomicLoad(&status[1]) == params.shape.x
    && atomicLoad(&status[2]) == params.shape.y
    && atomicLoad(&status[3]) == params.shape.z - params.shape.y;
  atomicStore(&status[0], select(1u, 0u, valid));
}
`;
    return out;
  }

  window.EngineCharacterShadowRefitShaders = Object.freeze({
    source,
    gpuGeometrySource: buildGpuGeometrySource(source),
  });
})();
