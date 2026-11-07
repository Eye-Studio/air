
struct Frame { inputRect: vec4u, outputRect: vec4u, lens: vec4f, }
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var nearFine: texture_2d<f32>;
@group(0) @binding(2) var farFine: texture_2d<f32>;
@group(0) @binding(3) var nearCoarse: texture_2d<f32>;
@group(0) @binding(4) var farCoarse: texture_2d<f32>;
@group(0) @binding(5) var linearSampler: sampler;
@group(0) @binding(6) var nearOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var farOut: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8,8)
fn dofReconstructMain(@builtin(global_invocation_id) gid: vec3u) {
  let size = frame.outputRect.zw;
  let coarseSize = (size + vec2u(1u)) / 2u;
  if (gid.z != 0u || any(gid.xy >= size) || any(size != textureDimensions(nearFine)) ||
      any(size != textureDimensions(farFine)) || any(size != textureDimensions(nearOut)) ||
      any(size != textureDimensions(farOut)) || any(coarseSize != textureDimensions(nearCoarse)) ||
      any(coarseSize != textureDimensions(farCoarse))) { return; }
  let pixel = vec2i(gid.xy);
  let uv = (vec2f(gid.xy) + 0.5) / (vec2f(coarseSize) * 2.0);
  textureStore(nearOut, pixel, textureLoad(nearFine, pixel, 0) + textureSampleLevel(nearCoarse, linearSampler, uv, 0.0));
  textureStore(farOut, pixel, textureLoad(farFine, pixel, 0) + textureSampleLevel(farCoarse, linearSampler, uv, 0.0));
}
