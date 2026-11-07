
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

var<workgroup> qaTiledRadii: array<vec4f, 256>;
var<workgroup> qaTiledColors: array<vec2u, 1024>;
var<workgroup> qaTiledAtomicMaximum: atomic<u32>;
var<workgroup> qaTiledMaximum: f32;

@compute @workgroup_size(8,8)
fn dofGatherMain(@builtin(global_invocation_id) gid: vec3u,
    @builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) group: vec3u) {
  let size = frame.outputRect.zw;
  let validLayout = all(size == (frame.inputRect.zw + 1u) / 2u) &&
    all(frame.inputRect.zw > vec2u(0u)) && all(frame.outputRect.xy == vec2u(0u)) &&
    all(size == textureDimensions(radiusIn)) && all(size == textureDimensions(nearOut)) &&
    all(size == textureDimensions(farOut)) &&
    all(frame.inputRect.xy + frame.inputRect.zw <= textureDimensions(sourceColor));
  let destinationValid = validLayout && gid.z == 0u && all(gid.xy < size);
  if (lane == 0u) { atomicStore(&qaTiledAtomicMaximum, 0u); }
  workgroupBarrier();
  if (destinationValid) {
    atomicMax(&qaTiledAtomicMaximum, bitcast<u32>(localMaximum(gid.xy, size)));
  }
  workgroupBarrier();
  if (lane == 0u) {
    qaTiledMaximum = bitcast<f32>(atomicLoad(&qaTiledAtomicMaximum));
  }
  // This builtin publishes a workgroup-uniform value, including for edge
  // groups. No destination-dependent return can bypass any tile barrier.
  let maximum = workgroupUniformLoad(&qaTiledMaximum);
  if (maximum < 0.5) {
    if (destinationValid) {
      textureStore(nearOut, vec2i(gid.xy), vec4f(0.0));
      textureStore(farOut, vec2i(gid.xy), vec4f(0.0));
    }
    return;
  }
  let reach = i32(ceil(maximum * 0.5 + 0.75));
  let extent = 8u + 2u * u32(reach);
  let chunks = (extent + 15u) / 16u;
  let windowOrigin = vec2i(group.xy * 8u) - vec2i(reach);
  var nearLayer = vec4f(0.0);
  var farLayer = vec4f(0.0);
  for (var tileY = 0u; tileY < chunks; tileY++) {
    for (var tileX = 0u; tileX < chunks; tileX++) {
      let tileOrigin = vec2u(tileX, tileY) * 16u;
      for (var load = 0u; load < 4u; load++) {
        let slot = lane + load * 64u;
        let tilePixel = vec2u(slot % 16u, slot / 16u);
        let windowPixel = tileOrigin + tilePixel;
        var radii = vec4f(0.0);
        let cell = clamp(windowOrigin + vec2i(windowPixel), vec2i(0), vec2i(size) - 1);
        if (all(windowPixel < vec2u(extent))) {
          radii = textureLoad(radiusIn, cell, 0);
        }
        qaTiledRadii[slot] = radii;
        for (var i = 0u; i < 4u; i++) {
          var color = vec3f(0.0);
          if (all(windowPixel < vec2u(extent))) {
            let subpixel = vec2u(i & 1u, i >> 1u);
            let local = min(vec2u(cell) * 2u + subpixel, frame.inputRect.zw - 1u);
            color = textureLoad(sourceColor, vec2i(frame.inputRect.xy + local), 0).rgb;
          }
          qaTiledColors[slot * 4u + i] = vec2u(pack2x16float(color.xy), pack2x16float(vec2f(color.z, 0.0)));
        }
      }
      workgroupBarrier();
      if (destinationValid) {
        for (var slot = 0u; slot < 256u; slot++) {
          let windowPixel = tileOrigin + vec2u(slot % 16u, slot / 16u);
          if (any(windowPixel >= vec2u(extent))) { continue; }
          // Keep virtual coordinates for border extension; only loads clamp.
          let delta = windowOrigin + vec2i(windowPixel) - vec2i(gid.xy);
          if (any(abs(delta) > vec2i(reach))) { continue; }
          let radii = qaTiledRadii[slot];
          let cellRadius = min(maximumRadius(radii), 32.0);
          let closest = max(abs(vec2f(delta)) - 0.75, vec2f(0.0));
          if (cellRadius < 0.5 || dot(closest, closest) >= cellRadius * cellRadius * 0.25) { continue; }
          for (var i = 0u; i < 4u; i++) {
            let radius = min(abs(radii[i]), 32.0);
            if (radius < 0.5) { continue; }
            let subpixel = vec2u(i & 1u, i >> 1u);
            let offset = vec2f(delta) + vec2f(subpixel) * 0.5 - 0.25;
            let weight = areaDiscWeight(offset, radius);
            if (weight <= 0.0) { continue; }
            let packed = qaTiledColors[slot * 4u + i];
            let color = vec3f(unpack2x16float(packed.x), unpack2x16float(packed.y).x);
            let coverage = smoothstep(0.5, 1.5, radius);
            let contribution = vec4f(color * coverage, coverage) * (0.25 * weight);
            if (radii[i] < 0.0) { nearLayer += contribution; } else { farLayer += contribution; }
          }
        }
      }
      // Readers finish before any lane overwrites the next shared tile.
      workgroupBarrier();
    }
  }
  if (destinationValid) {
    textureStore(nearOut, vec2i(gid.xy), nearLayer);
    textureStore(farOut, vec2i(gid.xy), farLayer);
  }
}
