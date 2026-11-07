(function () {
  function createRayDofReduceWGSL() {
    return `
@group(0) @binding(0) var nearIn: texture_2d<f32>;
@group(0) @binding(1) var farIn: texture_2d<f32>;
@group(0) @binding(2) var backgroundIn: texture_2d<f32>;
@group(0) @binding(3) var radiusIn: texture_2d<f32>;
@group(0) @binding(4) var nearOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var farOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var backgroundOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var radiusOut: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn dofReduceMain(@builtin(global_invocation_id) gid: vec3u) {
  let sourceSize = textureDimensions(nearIn);
  let targetSize = textureDimensions(nearOut);
  if (gid.z != 0u || any(gid.xy >= targetSize)) { return; }
  if (any(sourceSize > vec2u(65535u)) ||
      any(targetSize != max(sourceSize / 2u, vec2u(1u))) ||
      any(textureDimensions(farIn) != sourceSize) ||
      any(textureDimensions(backgroundIn) != sourceSize) ||
      any(textureDimensions(radiusIn) != sourceSize) ||
      any(textureDimensions(farOut) != targetSize) ||
      any(textureDimensions(backgroundOut) != targetSize) ||
      any(textureDimensions(radiusOut) != targetSize)) { return; }

  // Standard odd-sized mip levels must include the last row/column, not drop it.
  // Integer numerators keep exact cell ownership at odd-size mip boundaries.
  // The size guard above keeps these products within u32.
  let begin = gid.xy * sourceSize;
  let end = (gid.xy + vec2u(1u)) * sourceSize;
  let first = begin / targetSize;
  var nearLayer = vec4f(0.0);
  var farLayer = vec4f(0.0);
  var background = vec4f(0.0);
  var radii = vec2f(0.0);
  var area = 0.0;
  for (var y = 0u; y < 3u; y = y + 1u) {
    for (var x = 0u; x < 3u; x = x + 1u) {
      let cell = first + vec2u(x, y);
      if (any(cell >= sourceSize)) { continue; }
      let lower = max(cell * targetSize, begin);
      let upper = min((cell + vec2u(1u)) * targetSize, end);
      if (any(upper <= lower)) { continue; }
      let overlap = vec2f(upper - lower);
      let weight = overlap.x * overlap.y;
      let p = vec2i(cell);
      nearLayer = nearLayer + textureLoad(nearIn, p, 0) * weight;
      farLayer = farLayer + textureLoad(farIn, p, 0) * weight;
      background = background + textureLoad(backgroundIn, p, 0) * weight;
      radii = max(radii, textureLoad(radiusIn, p, 0).xy);
      area = area + weight;
    }
  }
  let pixel = vec2i(gid.xy);
  textureStore(nearOut, pixel, nearLayer / area);
  textureStore(farOut, pixel, farLayer / area);
  textureStore(backgroundOut, pixel, background / area);
  // CoC is still measured in full-resolution pixels at every mip level.
  textureStore(radiusOut, pixel, vec4f(radii, 0.0, 0.0));
}
`;
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayDofReduceWGSL });
})();
