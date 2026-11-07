fn thinLensCocRadius(depth: f32, focusDistance: f32, apertureDiameter: f32, focalPixels: f32, rayCosine: f32) -> f32 {
  if (!(apertureDiameter > 0.0001) || !(focusDistance > 0.0) || !(focalPixels > 0.0) || !(rayCosine > 0.0)) {
    return 0.0;
  }
  let objectDistance = select(1.0e6, depth, depth > 0.0);
  let inverseDelta = abs(1.0 / max(objectDistance, 0.1) - 1.0 / max(focusDistance, 0.1));
  return clamp(0.5 * apertureDiameter * focalPixels * inverseDelta / max(rayCosine, 0.001), 0.0, 32.0);
}
struct Frame {
  inputRect: vec4u,
  outputRect: vec4u,
  lens: vec4f,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var sourceDepth: texture_2d<f32>;
@group(0) @binding(2) var sourceColor: texture_2d<f32>;
@group(0) @binding(3) var nearOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var farOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var radiusOut: texture_storage_2d<rgba32float, write>;
@group(0) @binding(6) var backgroundOut: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn dofPrefilterMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.z != 0u || any(gid.xy >= frame.outputRect.zw)) { return; }
  if (any(frame.inputRect.zw == vec2u(0u)) ||
      any(frame.outputRect.zw != (frame.inputRect.zw + vec2u(1u)) / 2u)) { return; }
  let outputPixel = frame.outputRect.xy + gid.xy;
  if (any(outputPixel >= textureDimensions(nearOut)) ||
      any(outputPixel >= textureDimensions(farOut)) ||
      any(outputPixel >= textureDimensions(radiusOut))) { return; }
  if (any(outputPixel >= textureDimensions(backgroundOut))) { return; }
  let inputEnd = frame.inputRect.xy + frame.inputRect.zw - vec2u(1u);
  if (any(inputEnd >= textureDimensions(sourceDepth)) ||
      any(inputEnd >= textureDimensions(sourceColor))) { return; }
  var nearLayer = vec4f(0.0);
  var farLayer = vec4f(0.0);
  var radii = vec2f(0.0);
  var sourceRadii = vec4f(0.0);
  var backgroundLayer = vec4f(0.0);
  for (var i = 0u; i < 4u; i = i + 1u) {
    let localPixel = min(gid.xy * 2u + vec2u(i & 1u, i >> 1u), frame.inputRect.zw - vec2u(1u));
    let inputPixel = vec2i(frame.inputRect.xy + localPixel);
    let rawDepth = textureLoad(sourceDepth, inputPixel, 0).w;
    let depth = select(1.0e6, rawDepth, rawDepth > 0.0);
    let color = textureLoad(sourceColor, inputPixel, 0).rgb;
    let uv = (vec2f(localPixel) + vec2f(0.5) - vec2f(frame.inputRect.zw) * 0.5) / frame.lens.w;
    let rayCosine = inverseSqrt(1.0 + dot(uv, uv) * frame.lens.z * frame.lens.z);
    let radius = thinLensCocRadius(depth, frame.lens.y, frame.lens.x, frame.lens.w / frame.lens.z, rayCosine);
    sourceRadii[i] = select(radius, -radius, depth < frame.lens.y);
    let coverage = smoothstep(0.5, 1.5, radius);
    let contribution = vec4f(color * coverage, coverage) * 0.25;
    if (depth < frame.lens.y) {
      nearLayer = nearLayer + contribution;
      radii.x = max(radii.x, radius);
    } else {
      farLayer = farLayer + contribution;
      radii.y = max(radii.y, radius);
    }
    let backgroundCoverage = 1.0 - select(0.0, coverage, depth < frame.lens.y);
    backgroundLayer = backgroundLayer + vec4f(color * backgroundCoverage, backgroundCoverage) * 0.25;
  }
  textureStore(nearOut, vec2i(outputPixel), nearLayer);
  textureStore(farOut, vec2i(outputPixel), farLayer);
  textureStore(radiusOut, vec2i(outputPixel), sourceRadii);
  textureStore(backgroundOut, vec2i(outputPixel), backgroundLayer);
}
