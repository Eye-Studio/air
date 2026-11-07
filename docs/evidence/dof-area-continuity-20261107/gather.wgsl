
struct GatherFrame { sizeModeSeed: vec4u, }
@group(0) @binding(0) var<uniform> frame: GatherFrame;
@group(0) @binding(1) var nearIn: texture_2d<f32>;
@group(0) @binding(2) var farIn: texture_2d<f32>;
@group(0) @binding(3) var radiusIn: texture_2d<f32>;
@group(0) @binding(4) var layerSampler: sampler;
@group(0) @binding(5) var nearOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var farOut: texture_storage_2d<rgba16float, write>;

fn areaQuarter(xRaw: f32, yRaw: f32, radius: f32) -> f32 {
  let x = min(abs(xRaw), radius);
  let y = min(abs(yRaw), radius);
  let squared = radius * radius;
  if (x * x + y * y <= squared) { return x * y; }
  let split = sqrt(max(squared - y * y, 0.0));
  let integralX = 0.5 * (x * sqrt(max(squared - x * x, 0.0)) + squared * asin(clamp(x / radius, 0.0, 1.0)));
  let integralSplit = 0.5 * (split * y + squared * asin(clamp(split / radius, 0.0, 1.0)));
  return split * y + integralX - integralSplit;
}
fn areaPrimitive(x: f32, y: f32, radius: f32) -> f32 {
  return sign(x) * sign(y) * areaQuarter(x, y, radius);
}
fn areaDiscWeight(offset: vec2f, fullRadius: f32) -> f32 {
  let radius = max(fullRadius * 0.5, 0.0001);
  let squared = radius * radius;
  let q = abs(offset);
  let closest = max(q - vec2f(0.5), vec2f(0.0));
  if (dot(closest, closest) >= squared) { return 0.0; }
  if (radius <= 0.5 && all(q == vec2f(0.0))) { return 1.0; }
  let inverseArea = 1.0 / (3.141592653589793 * squared);
  let furthest = q + vec2f(0.5);
  if (dot(furthest, furthest) <= squared) { return inverseArea; }
  let lower = offset - vec2f(0.5);
  let upper = offset + vec2f(0.5);
  let area = areaPrimitive(upper.x, upper.y, radius) - areaPrimitive(lower.x, upper.y, radius)
    - areaPrimitive(upper.x, lower.y, radius) + areaPrimitive(lower.x, lower.y, radius);
  return clamp(area, 0.0, 1.0) * inverseArea;
}

fn discMaximum(uv: vec2f, size: vec2u) -> vec2f {
  let level = min(5u, textureNumLevels(radiusIn) - 1u);
  let coarse = textureDimensions(radiusIn, level);
  let first = vec2i(floor((uv - vec2f(16.0) / vec2f(size)) * vec2f(coarse)));
  let last = vec2i(floor((uv + vec2f(16.0) / vec2f(size)) * vec2f(coarse)));
  // Exact gather components seed the local footprint without interpolating radii.
  let localNear = textureGather(0, radiusIn, layerSampler, uv);
  let localFar = textureGather(1, radiusIn, layerSampler, uv);
  var result = vec2f(max(max(localNear.x, localNear.y), max(localNear.z, localNear.w)),
    max(max(localFar.x, localFar.y), max(localFar.z, localFar.w)));
  for (var y = 0; y < 3; y++) {
    for (var x = 0; x < 3; x++) {
      let p = first + vec2i(x, y);
      if (any(p > last)) { continue; }
      result = max(result, textureLoad(radiusIn, clamp(p, vec2i(0), vec2i(coarse) - vec2i(1)), i32(level)).xy);
    }
  }
  return clamp(result, vec2f(0.0), vec2f(32.0));
}

@compute @workgroup_size(8, 8)
fn dofGatherMain(@builtin(global_invocation_id) gid: vec3u) {
  let size = frame.sizeModeSeed.xy;
  if (gid.z != 0u || any(gid.xy >= size) || frame.sizeModeSeed.z < 1u || frame.sizeModeSeed.z > 3u) { return; }
  let levels = min(6u, 1u + u32(floor(log2(f32(max(size.x, size.y))))));
  if (any(textureDimensions(nearIn) != size) || any(textureDimensions(farIn) != size) ||
      any(textureDimensions(radiusIn) != size) || textureNumLevels(radiusIn) < levels ||
      any(textureDimensions(nearOut) != size) || any(textureDimensions(farOut) != size)) { return; }
  let uv = (vec2f(gid.xy) + vec2f(0.5)) / vec2f(size);
  let maximum = discMaximum(uv, size);
  let reach = i32(ceil(max(maximum.x, maximum.y) * 0.5 + 0.5));
  var nearLayer = vec4f(0.0);
  var farLayer = vec4f(0.0);
  for (var y = -reach; y <= reach; y++) {
    for (var x = -reach; x <= reach; x++) {
      let closest = max(abs(vec2f(f32(x), f32(y))) - vec2f(0.5), vec2f(0.0));
      if (dot(closest, closest) >= max(maximum.x * maximum.x, maximum.y * maximum.y) * 0.25) { continue; }
      let p = clamp(vec2i(gid.xy) + vec2i(x, y), vec2i(0), vec2i(size) - vec2i(1));
      let radii = clamp(textureLoad(radiusIn, p, 0).xy, vec2f(0.0), vec2f(32.0));
      let offset = vec2f(f32(x), f32(y));
      if (radii.x >= 0.5) {
        nearLayer += textureLoad(nearIn, p, 0) * areaDiscWeight(offset, radii.x);
      }
      if (radii.y >= 0.5) {
        farLayer += textureLoad(farIn, p, 0) * areaDiscWeight(offset, radii.y);
      }
    }
  }
  textureStore(nearOut, vec2i(gid.xy), nearLayer);
  textureStore(farOut, vec2i(gid.xy), farLayer);
}
