(function () {
  function createRayDofBinnedGatherWGSL() {
    return `
struct GatherFrame { sizeModeSeed: vec4u, }
@group(0) @binding(0) var<uniform> frame: GatherFrame;
@group(0) @binding(1) var nearIn: texture_2d<f32>;
@group(0) @binding(2) var farIn: texture_2d<f32>;
@group(0) @binding(3) var radiusIn: texture_2d<f32>;
@group(0) @binding(4) var layerSampler: sampler;
@group(0) @binding(5) var nearOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var farOut: texture_storage_2d<rgba16float, write>;

fn binnedSupport(radius: f32) -> f32 {
  return min(32.0, max(radius, 0.0) * 1.0009765625);
}

fn binnedNearMaximum(uv: vec2f, size: vec2u) -> f32 {
  let level = min(5u, textureNumLevels(radiusIn) - 1u);
  let coarse = textureDimensions(radiusIn, level);
  let first = vec2i(floor((uv - vec2f(32.0) / vec2f(size)) * vec2f(coarse)));
  let last = vec2i(floor((uv + vec2f(32.0) / vec2f(size)) * vec2f(coarse)));
  var radius = 0.0;
  for (var y = 0; y < 3; y = y + 1) {
    for (var x = 0; x < 3; x = x + 1) {
      let p = first + vec2i(x, y);
      if (any(p > last)) { continue; }
      radius = max(radius, textureLoad(radiusIn, clamp(p, vec2i(0), vec2i(coarse) - vec2i(1)), i32(level)).x);
    }
  }
  return binnedSupport(radius);
}

fn binnedHash(value: u32) -> f32 {
  var bits = value;
  bits = (bits ^ (bits >> 16u)) * 0x7feb352du;
  bits = (bits ^ (bits >> 15u)) * 0x846ca68bu;
  return f32((bits ^ (bits >> 16u)) >> 8u) / 16777216.0;
}

fn binnedCount(radius: f32, mode: u32) -> u32 {
  var cap = 16u;
  if (mode == 2u) { cap = 8u; }
  if (mode == 3u) { cap = 32u; }
  // Aperture coverage grows with area, not radius. Retain explicit per-mode caps.
  return min(cap, max(4u, (u32(ceil(radius * radius * 0.5)) + 1u) & 0xfffffffeu));
}

fn binnedApertureOffset(index: u32, count: u32, radius: f32, rotation: f32) -> vec2f {
  let pair = index / 2u;
  let angle = f32(pair) * 2.39996323 + rotation;
  let distance = sqrt((f32(pair) + 0.5) / f32(count / 2u)) * radius;
  let sign = select(1.0, -1.0, (index & 1u) != 0u);
  return vec2f(cos(angle), sin(angle)) * (distance * sign);
}

fn binnedNearSample(uv: vec2f, pair: u32, lower: f32, upper: f32, proposal: f32, count: u32, size: vec2u) -> vec4f {
  let coordinate = uv * vec2f(size) - vec2f(0.5);
  let first = vec2i(floor(coordinate));
  let fraction = fract(coordinate);
  var value = vec4f(0.0);
  for (var y = 0; y < 2; y = y + 1) {
    for (var x = 0; x < 2; x = x + 1) {
      let p = clamp(first + vec2i(x, y), vec2i(0), vec2i(size) - vec2i(1));
      let rawRadius = textureLoad(radiusIn, p, 0).x;
      // Stored0.5 can represent a slightly larger producer radius with positive
      // coverage; the layer value, not a rounded radius threshold, owns energy.
      if (rawRadius < 0.5 || rawRadius <= lower || rawRadius > upper) { continue; }
      let radius = binnedSupport(rawRadius);
      let weightX = select(1.0 - fraction.x, fraction.x, x != 0);
      let weightY = select(1.0 - fraction.y, fraction.y, y != 0);
      // Normalize the ACTUAL finite paired aperture, not a continuous area
      // estimate. Every source retains its own radius before bilinear mixing.
      let pairs = f32(count / 2u);
      let acceptedPairs = clamp(floor(pairs * min(1.0, radius * radius / (proposal * proposal)) + 0.5), 1.0, pairs);
      // Use the same discrete ring count for admission and normalization;
      // trig/sqrt round trips must not disagree at a source-radius boundary.
      if (f32(pair) >= acceptedPairs) { continue; }
      value = value + textureLoad(nearIn, p, 0) * (weightX * weightY * pairs / acceptedPairs);
    }
  }
  return value;
}

fn binnedReconstructionOffset(radius: f32, count: u32) -> f32 {
  // Symmetric two-point quadrature per axis for a centered reconstruction box.
  // Unlike color mips, this footprint cannot snap a source to a coarse cell.
  return max(0.0, radius / sqrt(f32(count)) - 1.0) * 0.2886751346;
}

fn binnedFilteredNear(uv: vec2f, pair: u32, lower: f32, upper: f32, proposal: f32, count: u32, size: vec2u) -> vec4f {
  let spread = binnedReconstructionOffset(proposal, count);
  if (spread == 0.0) { return binnedNearSample(uv, pair, lower, upper, proposal, count, size); }
  var value = vec4f(0.0);
  for (var i = 0u; i < 4u; i = i + 1u) {
    let sign = vec2f(select(-1.0, 1.0, (i & 1u) != 0u), select(-1.0, 1.0, (i & 2u) != 0u));
    value = value + binnedNearSample(uv + sign * spread / vec2f(size), pair, lower, upper, proposal, count, size) * 0.25;
  }
  return value;
}

@compute @workgroup_size(8, 8)
fn dofGatherMain(@builtin(global_invocation_id) gid: vec3u) {
  let size = frame.sizeModeSeed.xy;
  let mode = frame.sizeModeSeed.z;
  if (gid.z != 0u || any(gid.xy >= size) || mode < 1u || mode > 3u) { return; }
  let requiredLevels = min(6u, 1u + u32(floor(log2(f32(max(size.x, size.y))))));
  if (any(textureDimensions(nearIn) != size) || any(textureDimensions(farIn) != size) ||
      any(textureDimensions(radiusIn) != size) || any(textureDimensions(nearOut) != size) ||
      any(textureDimensions(farOut) != size) || textureNumLevels(radiusIn) < requiredLevels) { return; }
  let uv = (vec2f(gid.xy) + vec2f(0.5)) / vec2f(size);
  var rotation = 0.0;
  // A frame-wide random aperture remains stochastic without making each
  // receiver a different energy operator on a constant-radius surface.
  if (mode == 2u) { rotation = binnedHash(frame.sizeModeSeed.w * 0x9e3779b9u) * 6.283185307; }
  var nearLayer = vec4f(0.0);
  let nearMaximum = binnedNearMaximum(uv, size);
  // Split the fractional-coverage range too: a radius just above0.5 must not
  // fall between every sample of the first proposal disk.
  let bounds = array<f32, 6>(1.0, 2.0, 4.0, 8.0, 16.0, 32.0);
  for (var bin = 0u; bin < 6u; bin = bin + 1u) {
    var lower = 0.0;
    if (bin > 0u) { lower = bounds[bin - 1u]; }
    if (nearMaximum <= binnedSupport(lower)) { continue; }
    let proposal = min(binnedSupport(bounds[bin]), nearMaximum);
    let count = binnedCount(proposal, mode);
    for (var i = 0u; i < 32u; i = i + 1u) {
      if (i >= count) { break; }
      let offset = binnedApertureOffset(i, count, proposal, rotation);
      let sampleUv = uv + offset * 0.5 / vec2f(size);
      nearLayer = nearLayer + binnedFilteredNear(sampleUv, i / 2u, lower, bounds[bin], proposal, count, size) / f32(count);
    }
  }
  var farLayer = vec4f(0.0);
  let farRadius = binnedSupport(textureLoad(radiusIn, vec2i(gid.xy), 0).y);
  if (farRadius > 0.5) {
    let count = binnedCount(farRadius, mode);
    let spread = binnedReconstructionOffset(farRadius, count);
    for (var i = 0u; i < 32u; i = i + 1u) {
      if (i >= count) { break; }
      let offset = binnedApertureOffset(i, count, farRadius, rotation);
      let sampleUv = uv + offset * 0.5 / vec2f(size);
      if (spread == 0.0) {
        farLayer = farLayer + textureSampleLevel(farIn, layerSampler, sampleUv, 0.0) / f32(count);
      } else {
        for (var q = 0u; q < 4u; q = q + 1u) {
          let sign = vec2f(select(-1.0, 1.0, (q & 1u) != 0u), select(-1.0, 1.0, (q & 2u) != 0u));
          farLayer = farLayer + textureSampleLevel(farIn, layerSampler, sampleUv + sign * spread / vec2f(size), 0.0) / (4.0 * f32(count));
        }
      }
    }
  }
  // Raw energy is measured before any later composition coverage saturation.
  textureStore(nearOut, vec2i(gid.xy), nearLayer);
  textureStore(farOut, vec2i(gid.xy), farLayer);
}
`;
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayDofBinnedGatherWGSL });
})();
