(function () {
  function createRayDofCompositeWGSL() {
    const ray = window.EngineShaderChunks?.webgpuRay;
    if (typeof ray?.createThinLensCocWGSL !== 'function') throw Error('Shared thin lens CoC factory missing');
    return ray.createThinLensCocWGSL() + `
struct Frame { inputRect: vec4u, outputRect: vec4u, lens: vec4f, }
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var sourceDepth: texture_storage_2d<rgba32float, read>;
@group(0) @binding(2) var sourceColor: texture_2d<f32>;
@group(0) @binding(3) var nearBlur: texture_2d<f32>;
@group(0) @binding(4) var farBlur: texture_2d<f32>;
@group(0) @binding(5) var backgroundIn: texture_2d<f32>;
@group(0) @binding(6) var layerSampler: sampler;
@group(0) @binding(7) var colorOut: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn dofCompositeMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.z != 0u || any(gid.xy >= frame.inputRect.zw) || any(frame.outputRect.xy != vec2u(0u))) { return; }
  let pixel = frame.inputRect.xy + gid.xy;
  let inputEnd = frame.inputRect.xy + frame.inputRect.zw;
  if (any(inputEnd > textureDimensions(sourceColor)) || any(inputEnd > textureDimensions(sourceDepth)) ||
      any(inputEnd > textureDimensions(colorOut)) || any(textureDimensions(nearBlur) != frame.outputRect.zw) ||
      any(textureDimensions(farBlur) != frame.outputRect.zw) || any(textureDimensions(backgroundIn) != frame.outputRect.zw)) { return; }
  let original = textureLoad(sourceColor, vec2i(pixel), 0);
  let rawDepth = textureLoad(sourceDepth, vec2i(pixel)).w;
  let depth = select(1.0e6, rawDepth, rawDepth > 0.0);
  let cameraUv = (vec2f(gid.xy) + vec2f(0.5) - vec2f(frame.inputRect.zw) * 0.5) / frame.lens.w;
  let rayCosine = inverseSqrt(1.0 + dot(cameraUv, cameraUv) * frame.lens.z * frame.lens.z);
  let radius = thinLensCocRadius(depth, frame.lens.y, frame.lens.x, frame.lens.w / frame.lens.z, rayCosine);
  let coverage = smoothstep(0.5, 1.5, radius);
  // Half-res pixel centers remain aligned with the original 2x2 prefilter cells.
  let uv = (vec2f(gid.xy) + vec2f(0.5)) / (vec2f(frame.outputRect.zw) * 2.0);
  var color = original.rgb;
  if (coverage > 0.0) {
    if (depth >= frame.lens.y) {
      let farLayer = textureSampleLevel(farBlur, layerSampler, uv, 0.0);
      if (farLayer.a > 0.00001) { color = mix(color, farLayer.rgb / farLayer.a, coverage); }
    } else {
      // Post-DOF cannot reveal hidden geometry: fill from visible background only.
      let lod = clamp(log2(max(radius, 1.0)), 0.0, f32(textureNumLevels(backgroundIn) - 1u));
      let background = textureSampleLevel(backgroundIn, layerSampler, uv, lod);
      if (background.a > 0.00001) { color = mix(color, background.rgb / background.a, coverage); }
    }
  }
  let nearLayer = textureSampleLevel(nearBlur, layerSampler, uv, 0.0);
  let nearCoverage = clamp(nearLayer.a, 0.0, 1.0);
  color = color * (1.0 - nearCoverage) + nearLayer.rgb / max(nearLayer.a, 1.0);
  // Layer coverage must never replace the original history/path metadata alpha.
  textureStore(colorOut, vec2i(pixel), vec4f(color, original.a));
}
`;
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayDofCompositeWGSL });
})();
