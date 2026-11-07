
struct Frame { inputRect: vec4u, outputRect: vec4u, lens: vec4f, }
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var sourceColor: texture_2d<f32>;
@group(0) @binding(2) var radiusIn: texture_2d<f32>;
@group(0) @binding(3) var nearOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var farOut: texture_storage_2d<rgba16float, write>;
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


fn maximumRadius(v: vec4f) -> f32 {
  let r = abs(v);
  return max(max(r.x, r.y), max(r.z, r.w));
}
fn localMaximum(pixel: vec2u, size: vec2u) -> f32 {
  let level = min(5u, textureNumLevels(radiusIn) - 1u);
  // Recursive odd reductions overlap source cells. Use stride/span bounds,
  // not normalized mip UVs, to include every source in the gather rectangle.
  var stride = vec2u(1u);
  var span = vec2u(1u);
  for (var l = 1u; l <= level; l++) {
    let previous = textureDimensions(radiusIn, l - 1u);
    span += select(vec2u(0u), select(vec2u(1u), vec2u(2u), previous % 2u != vec2u(0u)) * stride, previous > vec2u(1u));
    stride *= select(vec2u(1u), vec2u(2u), previous > vec2u(1u));
  }
  let coarse = vec2i(textureDimensions(radiusIn, level));
  let first = max(vec2i(0), vec2i(floor((vec2f(pixel) - vec2f(17.0) - vec2f(span) + 1.0) / vec2f(stride))));
  let last = min(coarse - vec2i(1), (vec2i(pixel) + vec2i(17)) / vec2i(stride));
  var result = 0.0;
  for (var y = first.y; y <= last.y; y++) {
    for (var x = first.x; x <= last.x; x++) {
      result = max(result, maximumRadius(textureLoad(radiusIn, vec2i(x, y), i32(level))));
    }
  }
  return clamp(result, 0.0, 32.0);
}
@compute @workgroup_size(8,8)
fn dofGatherMain(@builtin(global_invocation_id) gid: vec3u) {
  let size = frame.outputRect.zw;
  if (gid.z != 0u || any(gid.xy >= size) || any(size != (frame.inputRect.zw + 1u) / 2u) ||
      any(frame.outputRect.xy != vec2u(0u)) || any(size != textureDimensions(radiusIn)) ||
      any(size != textureDimensions(nearOut)) || any(size != textureDimensions(farOut)) ||
      any(frame.inputRect.xy + frame.inputRect.zw > textureDimensions(sourceColor))) { return; }
  let maximum = localMaximum(gid.xy, size);
  if (maximum < 0.5) {
    textureStore(nearOut, vec2i(gid.xy), vec4f(0.0));
    textureStore(farOut, vec2i(gid.xy), vec4f(0.0));
    return;
  }
  let reach = i32(ceil(maximum * 0.5 + 0.75));
  var nearLayer = vec4f(0.0);
  var farLayer = vec4f(0.0);
  for (var y = -reach; y <= reach; y++) {
    for (var x = -reach; x <= reach; x++) {
      let cell = clamp(vec2i(gid.xy) + vec2i(x,y), vec2i(0), vec2i(size) - 1);
      let radii = textureLoad(radiusIn, cell, 0);
      let cellRadius = min(maximumRadius(radii), 32.0);
      let closest = max(abs(vec2f(f32(x), f32(y))) - 0.75, vec2f(0.0));
      if (cellRadius < 0.5 || dot(closest, closest) >= cellRadius * cellRadius * 0.25) { continue; }
      {
        let radius = min(abs(radii.x), 32.0);
        if (radius >= 0.5) {
          let subpixel = vec2u(0u, 0u);
          let offset = vec2f(f32(x), f32(y)) + vec2f(subpixel) * 0.5 - 0.25;
          let weight = areaDiscWeight(offset, radius);
          if (weight > 0.0) {
            let local = min(vec2u(cell) * 2u + subpixel, frame.inputRect.zw - 1u);
            let color = textureLoad(sourceColor, vec2i(frame.inputRect.xy + local), 0).rgb;
            let coverage = smoothstep(0.5, 1.5, radius);
            let contribution = vec4f(color * coverage, coverage) * (0.25 * weight);
            if (radii.x < 0.0) { nearLayer += contribution; } else { farLayer += contribution; }
          }
        }
      }
      {
        let radius = min(abs(radii.y), 32.0);
        if (radius >= 0.5) {
          let subpixel = vec2u(1u, 0u);
          let offset = vec2f(f32(x), f32(y)) + vec2f(subpixel) * 0.5 - 0.25;
          let weight = areaDiscWeight(offset, radius);
          if (weight > 0.0) {
            let local = min(vec2u(cell) * 2u + subpixel, frame.inputRect.zw - 1u);
            let color = textureLoad(sourceColor, vec2i(frame.inputRect.xy + local), 0).rgb;
            let coverage = smoothstep(0.5, 1.5, radius);
            let contribution = vec4f(color * coverage, coverage) * (0.25 * weight);
            if (radii.y < 0.0) { nearLayer += contribution; } else { farLayer += contribution; }
          }
        }
      }
      {
        let radius = min(abs(radii.z), 32.0);
        if (radius >= 0.5) {
          let subpixel = vec2u(0u, 1u);
          let offset = vec2f(f32(x), f32(y)) + vec2f(subpixel) * 0.5 - 0.25;
          let weight = areaDiscWeight(offset, radius);
          if (weight > 0.0) {
            let local = min(vec2u(cell) * 2u + subpixel, frame.inputRect.zw - 1u);
            let color = textureLoad(sourceColor, vec2i(frame.inputRect.xy + local), 0).rgb;
            let coverage = smoothstep(0.5, 1.5, radius);
            let contribution = vec4f(color * coverage, coverage) * (0.25 * weight);
            if (radii.z < 0.0) { nearLayer += contribution; } else { farLayer += contribution; }
          }
        }
      }
      {
        let radius = min(abs(radii.w), 32.0);
        if (radius >= 0.5) {
          let subpixel = vec2u(1u, 1u);
          let offset = vec2f(f32(x), f32(y)) + vec2f(subpixel) * 0.5 - 0.25;
          let weight = areaDiscWeight(offset, radius);
          if (weight > 0.0) {
            let local = min(vec2u(cell) * 2u + subpixel, frame.inputRect.zw - 1u);
            let color = textureLoad(sourceColor, vec2i(frame.inputRect.xy + local), 0).rgb;
            let coverage = smoothstep(0.5, 1.5, radius);
            let contribution = vec4f(color * coverage, coverage) * (0.25 * weight);
            if (radii.w < 0.0) { nearLayer += contribution; } else { farLayer += contribution; }
          }
        }
      }
    }
  }
  textureStore(nearOut, vec2i(gid.xy), nearLayer);
  textureStore(farOut, vec2i(gid.xy), farLayer);
}
