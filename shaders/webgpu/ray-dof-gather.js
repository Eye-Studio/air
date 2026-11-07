(function () {
  function createRayDofGatherWGSL() {
    return `
struct GatherFrame { sizeModeSeed: vec4u, }
@group(0) @binding(0) var<uniform> frame: GatherFrame;
@group(0) @binding(1) var nearIn: texture_2d<f32>;
@group(0) @binding(2) var farIn: texture_2d<f32>;
@group(0) @binding(3) var radiusIn: texture_2d<f32>;
@group(0) @binding(4) var layerSampler: sampler;
@group(0) @binding(5) var nearOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var farOut: texture_storage_2d<rgba16float, write>;

fn dofRadiusSupport(radius: f32) -> f32 {
  // One conservative allowance for the producer's f32 -> binary16 conversion.
  return min(32.0, max(0.0, radius) * 1.0009765625);
}

fn dofNearSupport(uv: vec2f, level: u32) -> f32 {
  let size = textureDimensions(radiusIn, level);
  let first = vec2i(floor(uv * vec2f(size) - vec2f(0.5)));
  var radius = 0.0;
  for (var y = 0; y < 2; y = y + 1) {
    for (var x = 0; x < 2; x = x + 1) {
      let cell = clamp(first + vec2i(x, y), vec2i(0), vec2i(size) - vec2i(1));
      radius = max(radius, textureLoad(radiusIn, cell, i32(level)).x);
    }
  }
  return dofRadiusSupport(radius);
}

fn dofReceiverNearSupport(uv: vec2f, size: vec2u) -> f32 {
  let level = min(5u, textureNumLevels(radiusIn) - 1u);
  let coarseSize = textureDimensions(radiusIn, level);
  // Include source-disc support and its filtered footprint; full CoC is <=32px.
  let first = vec2i(floor((uv - vec2f(32.0) / vec2f(size)) * vec2f(coarseSize)));
  let last = vec2i(floor((uv + vec2f(32.0) / vec2f(size)) * vec2f(coarseSize)));
  var radius = 0.0;
  for (var y = 0; y < 3; y = y + 1) {
    for (var x = 0; x < 3; x = x + 1) {
      let cell = first + vec2i(x, y);
      if (any(cell > last)) { continue; }
      let p = clamp(cell, vec2i(0), vec2i(coarseSize) - vec2i(1));
      radius = max(radius, textureLoad(radiusIn, p, i32(level)).x);
    }
  }
  return dofRadiusSupport(radius);
}

fn dofGatherHash(value: u32) -> f32 {
  var bits = value;
  bits = (bits ^ (bits >> 16u)) * 0x7feb352du;
  bits = (bits ^ (bits >> 15u)) * 0x846ca68bu;
  bits = bits ^ (bits >> 16u);
  return f32(bits >> 8u) * (1.0 / 16777216.0);
}

fn dofGatherCount(radius: f32, mode: u32) -> u32 {
  var cap = 16u;
  if (mode == 2u) { cap = 8u; }
  if (mode == 3u) { cap = 32u; }
  return clamp(u32(ceil(radius)), 4u, cap);
}

fn dofGatherLod(radius: f32, count: u32, levels: u32) -> f32 {
  // The half-resolution footprint covers the area between aperture samples.
  return clamp(log2(max(radius / sqrt(f32(count)), 1.0)), 0.0, f32(levels - 1u));
}

@compute @workgroup_size(8, 8)
fn dofGatherMain(@builtin(global_invocation_id) gid: vec3u) {
  let size = frame.sizeModeSeed.xy;
  let mode = frame.sizeModeSeed.z;
  if (gid.z != 0u || any(gid.xy >= size) || mode < 1u || mode > 3u) { return; }
  let requiredLevels = min(6u, 1u + u32(floor(log2(f32(max(size.x, size.y))))));
  if (any(textureDimensions(nearIn) != size) || any(textureDimensions(farIn) != size) ||
      any(textureDimensions(radiusIn) != size) || any(textureDimensions(nearOut) != size) ||
      any(textureDimensions(farOut) != size) || textureNumLevels(radiusIn) != textureNumLevels(nearIn) ||
      textureNumLevels(farIn) != textureNumLevels(nearIn) || textureNumLevels(radiusIn) < requiredLevels) { return; }
  let uv = (vec2f(gid.xy) + vec2f(0.5)) / vec2f(size);
  let pixel = vec2i(gid.xy);
  let nearRadius = dofReceiverNearSupport(uv, size);
  let farRadius = dofRadiusSupport(textureLoad(radiusIn, pixel, 0).y);
  let levels = textureNumLevels(nearIn);
  var rotation = 0.0;
  if (mode == 2u) {
    rotation = dofGatherHash(gid.x + gid.y * size.x + frame.sizeModeSeed.w * 0x9e3779b9u) * 6.283185307;
  }
  var nearLayer = vec4f(0.0);
  var farLayer = vec4f(0.0);
  let nearCount = dofGatherCount(nearRadius, mode);
  let farCount = dofGatherCount(farRadius, mode);
  let nearLod = dofGatherLod(nearRadius, nearCount, levels);
  let farLod = dofGatherLod(farRadius, farCount, levels);
  for (var i = 0u; i < 32u; i = i + 1u) {
    let angle = f32(i) * 2.39996323 + rotation;
    let direction = vec2f(cos(angle), sin(angle));
    if (i < nearCount && nearRadius > 0.5) {
      let distance = sqrt((f32(i) + 0.5) / f32(nearCount)) * nearRadius;
      let sampleUv = uv + direction * (distance * 0.5) / vec2f(size);
      let sourceRadius = dofNearSupport(sampleUv, u32(ceil(nearLod)));
      if (sourceRadius > 0.5 && distance <= sourceRadius) {
        let value = textureSampleLevel(nearIn, layerSampler, sampleUv, nearLod);
        let areaWeight = (nearRadius * nearRadius) / (sourceRadius * sourceRadius);
        nearLayer = nearLayer + value * (areaWeight / f32(nearCount));
      }
    }
    if (i < farCount && farRadius > 0.5) {
      let distance = sqrt((f32(i) + 0.5) / f32(farCount)) * farRadius;
      let sampleUv = uv + direction * (distance * 0.5) / vec2f(size);
      farLayer = farLayer + textureSampleLevel(farIn, layerSampler, sampleUv, farLod) / f32(farCount);
    }
  }
  // A noisy coverage estimate must not create excess premultiplied HDR energy.
  nearLayer = nearLayer / max(nearLayer.a, 1.0);
  textureStore(nearOut, pixel, nearLayer);
  textureStore(farOut, pixel, farLayer);
}
`;
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayDofGatherWGSL });
})();
