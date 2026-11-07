(function () {
  const header = `
struct ApertureFrame { inputRect: vec4u, outputRect: vec4u, params: vec4u, }
@group(0) @binding(0) var<uniform> frame: ApertureFrame;
@group(0) @binding(1) var sourceHdr: texture_2d<f32>;
@group(0) @binding(2) var meanIn: texture_2d<f32>;
@group(0) @binding(3) var demand: texture_2d<u32>;
fn apertureFrameValid(gid: vec3u) -> bool {
  let size = frame.inputRect.zw;
  let dims = textureDimensions(sourceHdr);
  return gid.z == 0u && frame.params.y == 1u && frame.params.w == 0u &&
    frame.params.z > 0u && frame.params.z <= 4096u && frame.params.x < frame.params.z &&
    all(size > vec2u(0u)) && all(gid.xy < size) && all(frame.outputRect.zw == size) &&
    all(frame.inputRect.xy <= dims) && all(size <= dims - frame.inputRect.xy) &&
    all(textureDimensions(meanIn) >= size) && all(textureDimensions(demand) >= (size + 7u) / 8u);
}
fn apertureSelected(local: vec2u) -> bool {
  return (textureLoad(demand, vec2i(local / 8u), 0).r & 1u) != 0u;
}
fn apertureFiniteRadiance(rgb: vec3f) -> bool {
  // All finite f16 radiance fits this bound, including signed filter values.
  return all(abs(rgb) <= vec3f(65504.0));
}
`;
  function createRayApertureAccumulateWGSL() {
    return header + `
@group(0) @binding(4) var meanOut: texture_storage_2d<rgba32float, write>;
@compute @workgroup_size(8, 8)
fn apertureAccumulateMain(@builtin(global_invocation_id) gid: vec3u) {
  if (!apertureFrameValid(gid) || any(textureDimensions(meanOut) < frame.inputRect.zw)) { return; }
  let local = vec2i(gid.xy);
  // Inactive samples must not read poisoned HDR or inherit earlier coverage.
  if (!apertureSelected(gid.xy)) { textureStore(meanOut, local, vec4f(0.0)); return; }
  let sample = textureLoad(sourceHdr, vec2i(frame.inputRect.xy + gid.xy), 0).rgb;
  if (!apertureFiniteRadiance(sample)) { textureStore(meanOut, local, vec4f(0.0)); return; }
  let index = frame.params.x;
  if (index == 0u) {
    // Reset is explicit and ignores all previous-frame contents, even NaN poison.
    textureStore(meanOut, local, vec4f(sample, 1.0)); return;
  }
  let previous = textureLoad(meanIn, local, 0);
  if (previous.w != f32(index) || !apertureFiniteRadiance(previous.rgb)) {
    textureStore(meanOut, local, vec4f(0.0)); return;
  }
  let count = f32(index + 1u);
  let mean = previous.rgb + (sample - previous.rgb) / count;
  textureStore(meanOut, local, vec4f(mean, count));
}
`;
  }
  function createRayApertureResolveWGSL() {
    return header + `
@group(0) @binding(4) var colorOut: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8)
fn apertureResolveMain(@builtin(global_invocation_id) gid: vec3u) {
  if (!apertureFrameValid(gid)) { return; }
  let outputSize = textureDimensions(colorOut);
  if (any(frame.outputRect.xy > outputSize) || any(frame.outputRect.zw > outputSize - frame.outputRect.xy)) { return; }
  let original = textureLoad(sourceHdr, vec2i(frame.inputRect.xy + gid.xy), 0);
  var color = original.rgb;
  if (apertureSelected(gid.xy)) {
    let mean = textureLoad(meanIn, vec2i(gid.xy), 0);
    if (mean.w == f32(frame.params.z) && apertureFiniteRadiance(mean.rgb)) { color = mean.rgb; }
  }
  // The accumulator's W is a private sample count, NEVER original history alpha.
  textureStore(colorOut, vec2i(frame.outputRect.xy + gid.xy), vec4f(color, original.a));
}
`;
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayApertureAccumulateWGSL, createRayApertureResolveWGSL,
  });
})();
