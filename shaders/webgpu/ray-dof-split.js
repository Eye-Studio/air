(function () {
  function createRayDofSplitGatherWGSL({ coarseOnly = false } = {}) {
    if (typeof coarseOnly !== 'boolean') throw TypeError('Split coarse mode must be boolean');
    const base = window.EngineShaderChunks.webgpuRay.createRayDofCoherentGatherWGSL();
    const marker = '@compute @workgroup_size(8,8)';
    if (base.split(marker).length !== 2) throw Error('Coherent gather entry seam changed');
    const header = base.slice(0, base.indexOf(marker));
    return header + `
@group(0) @binding(5) var nearCoarseOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var farCoarseOut: texture_storage_2d<rgba16float, write>;
struct SplitLayers { nearLayer: vec4f, farLayer: vec4f, }
fn splitGather(center: vec2f, maximum: f32, coarse: bool) -> SplitLayers {
  var result = SplitLayers(vec4f(0.0), vec4f(0.0));
  if (maximum < 0.5 || (coarse && maximum <= 4.0)) { return result; }
  let size = frame.outputRect.zw;
  let limit = select(min(maximum, 8.0), maximum, coarse);
  let reach = i32(ceil(limit * 0.5 + select(0.75, 1.25, coarse)));
  let baseCell = vec2i(floor(center));
  for (var y = -reach; y <= reach; y++) {
    for (var x = -reach; x <= reach; x++) {
      let virtualCell = baseCell + vec2i(x,y);
      let cell = clamp(virtualCell, vec2i(0), vec2i(size) - 1);
      let radii = textureLoad(radiusIn, cell, 0);
      let cellRadius = min(maximumRadius(radii), limit);
      let delta = vec2f(virtualCell) - center;
      let closest = max(abs(delta) - select(0.75, 1.25, coarse), vec2f(0.0));
      if (cellRadius < 0.5 || dot(closest, closest) >= cellRadius * cellRadius * 0.25) { continue; }
      for (var i = 0u; i < 4u; i++) {
        let radius = min(abs(radii[i]), 32.0);
        if (radius < 0.5) { continue; }
        // Partition source energy, not the receiver's depth classification.
        let split = smoothstep(4.0, 8.0, radius);
        let band = select(1.0 - split, split, coarse);
        if (band <= 0.0) { continue; }
        let subpixel = vec2u(i & 1u, i >> 1u);
        let offset = delta + vec2f(subpixel) * 0.5 - 0.25;
        let scale = select(1.0, 0.5, coarse);
        let weight = areaDiscWeight(offset * scale, radius * scale);
        if (weight <= 0.0) { continue; }
        let local = min(vec2u(cell) * 2u + subpixel, frame.inputRect.zw - 1u);
        let color = textureLoad(sourceColor, vec2i(frame.inputRect.xy + local), 0).rgb;
        let coverage = smoothstep(0.5, 1.5, radius);
        let density = select(0.25, 0.0625, coarse);
        let contribution = vec4f(color * coverage, coverage) * (density * band * weight);
        if (radii[i] < 0.0) { result.nearLayer += contribution; } else { result.farLayer += contribution; }
      }
    }
  }
  return result;
}
@compute @workgroup_size(8,8)
fn ${coarseOnly ? 'dofCoarseGatherMain' : 'dofGatherMain'}(@builtin(global_invocation_id) gid: vec3u) {
  let size = frame.outputRect.zw;
  let coarseSize = (size + vec2u(1u)) / 2u;
  if (gid.z != 0u || any(gid.xy >= ${coarseOnly ? 'coarseSize' : 'size'}) || any(size != (frame.inputRect.zw + 1u) / 2u) ||
      any(frame.outputRect.xy != vec2u(0u)) || any(size != textureDimensions(radiusIn)) ||
      any(size != textureDimensions(nearOut)) || any(size != textureDimensions(farOut)) ||
      any(coarseSize != textureDimensions(nearCoarseOut)) || any(coarseSize != textureDimensions(farCoarseOut)) ||
      any(frame.inputRect.xy + frame.inputRect.zw > textureDimensions(sourceColor))) { return; }
${coarseOnly ? `  let sourcePixel = gid.xy * 2u;
  let maximum = localMaximum(sourcePixel, size);
  let coarse = splitGather(vec2f(sourcePixel) + 0.5, maximum, true);
  textureStore(nearCoarseOut, vec2i(gid.xy), coarse.nearLayer);
  textureStore(farCoarseOut, vec2i(gid.xy), coarse.farLayer);` : `  let maximum = localMaximum(gid.xy, size);
  let fine = splitGather(vec2f(gid.xy), maximum, false);
  textureStore(nearOut, vec2i(gid.xy), fine.nearLayer);
  textureStore(farOut, vec2i(gid.xy), fine.farLayer);`}
}
`;
  }
  function createRayDofSplitReconstructWGSL() {
    return `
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
`;
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayDofSplitGatherWGSL, createRayDofSplitReconstructWGSL,
    createRayDofSplitCoarseGatherWGSL: () => createRayDofSplitGatherWGSL({ coarseOnly: true }),
  });
})();
