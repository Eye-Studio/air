(function () {
  const replaceOnce = (source, before, after) => {
    if (source.split(before).length !== 2) throw Error('Coherent DOF source seam changed');
    return source.replace(before, after);
  };
  function createRayDofCoherentPrefilterWGSL() {
    const ray = window.EngineShaderChunks.webgpuRay;
    let source = ray.createRayDofLayerPrefilterWGSL();
    source = replaceOnce(source, 'var radii = vec2f(0.0);', 'var radii = vec2f(0.0);\n  var sourceRadii = vec4f(0.0);');
    source = replaceOnce(source, 'let coverage = smoothstep(0.5, 1.5, radius);',
      'sourceRadii[i] = select(radius, -radius, depth < frame.lens.y);\n    let coverage = smoothstep(0.5, 1.5, radius);');
    source = replaceOnce(source, 'var radiusOut: texture_storage_2d<rgba16float, write>', 'var radiusOut: texture_storage_2d<rgba32float, write>');
    return replaceOnce(source, 'vec4f(radii, 0.0, 0.0)', 'sourceRadii');
  }
  function createRayDofCoherentReduceWGSL() {
    let source = window.EngineShaderChunks.webgpuRay.createRayDofReduceWGSL();
    source = replaceOnce(source, 'var radii = vec2f(0.0);', 'var radii = vec4f(0.0);');
    source = replaceOnce(source, 'textureLoad(radiusIn, p, 0).xy', 'abs(textureLoad(radiusIn, p, 0))');
    source = replaceOnce(source, 'var radiusOut: texture_storage_2d<rgba16float, write>', 'var radiusOut: texture_storage_2d<rgba32float, write>');
    return replaceOnce(source, 'vec4f(radii, 0.0, 0.0)', 'radii');
  }
  function createRayDofCoherentGatherWGSL() {
    const area = window.EngineShaderChunks.webgpuRay.createRayDofAreaGatherWGSL();
    const begin = area.indexOf('fn areaQuarter('), end = area.indexOf('fn discMaximum(');
    if (begin < 0 || end <= begin) throw Error('Area integration helper missing');
    return `
struct Frame { inputRect: vec4u, outputRect: vec4u, lens: vec4f, }
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var sourceColor: texture_2d<f32>;
@group(0) @binding(2) var radiusIn: texture_2d<f32>;
@group(0) @binding(3) var nearOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var farOut: texture_storage_2d<rgba16float, write>;
${area.slice(begin, end)}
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
      for (var i = 0u; i < 4u; i++) {
        let radius = min(abs(radii[i]), 32.0);
        if (radius < 0.5) { continue; }
        let subpixel = vec2u(i & 1u, i >> 1u);
        let offset = vec2f(f32(x), f32(y)) + vec2f(subpixel) * 0.5 - 0.25;
        let weight = areaDiscWeight(offset, radius);
        if (weight <= 0.0) { continue; }
        let local = min(vec2u(cell) * 2u + subpixel, frame.inputRect.zw - 1u);
        let color = textureLoad(sourceColor, vec2i(frame.inputRect.xy + local), 0).rgb;
        let coverage = smoothstep(0.5, 1.5, radius);
        let contribution = vec4f(color * coverage, coverage) * (0.25 * weight);
        if (radii[i] < 0.0) { nearLayer += contribution; } else { farLayer += contribution; }
      }
    }
  }
  textureStore(nearOut, vec2i(gid.xy), nearLayer);
  textureStore(farOut, vec2i(gid.xy), farLayer);
}
`;
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayDofCoherentPrefilterWGSL, createRayDofCoherentReduceWGSL, createRayDofCoherentGatherWGSL,
  });
})();
