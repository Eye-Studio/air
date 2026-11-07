(function () {
  function createThinLensCocWGSL() {
    return `fn thinLensCocRadius(depth: f32, focusDistance: f32, apertureDiameter: f32, focalPixels: f32, rayCosine: f32) -> f32 {
  if (!(apertureDiameter > 0.0001) || !(focusDistance > 0.0) || !(focalPixels > 0.0) || !(rayCosine > 0.0)) {
    return 0.0;
  }
  let objectDistance = select(1.0e6, depth, depth > 0.0);
  let inverseDelta = abs(1.0 / max(objectDistance, 0.1) - 1.0 / max(focusDistance, 0.1));
  return clamp(0.5 * apertureDiameter * focalPixels * inverseDelta / max(rayCosine, 0.001), 0.0, 32.0);
}`;
  }

  function createRayFocusMetadataWGSL() {
    return `
${createThinLensCocWGSL()}

fn proCocPixels(depth: f32, pixel: vec2i) -> f32 {
  let fovScale = max(tan(radians(uFov()) * 0.5), 0.001);
  let uv = proScreenUv(pixel, textureDimensions(gbufHit0));
  // Depth/focus are ray distances, as in proCameraRay's spherical focus model.
  let rayCosine = inverseSqrt(1.0 + dot(uv, uv) * fovScale * fovScale);
  return thinLensCocRadius(depth, uFocusDist(), uAperture(), uResolution().y / fovScale, rayCosine);
}

fn proStoreFocus(pixel: vec2i, hit: Hit, radius: f32) {
  let depth = select(1.0e6, hit.t, hit.t > 0.0);
  let motionDepth = select(0.0, depth, hit.t > 0.0);
  let characterMotion = textureLoad(gbufHit2, pixel).xy;
  let rigid = proRasterRigidFlag(textureLoad(gbufHit2, pixel).b);
  let velocity = surfaceMotionPixels(pixel, motionDepth, characterMotion, hit.isCharacter > 0.5 || rigid, hit.sphereId);
  textureStore(focusOut, pixel, vec4f(radius, log2(min(depth, 1.0e12) + 1.0), velocity));
}
`;
  }

  function createRayFocusMetadataEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn focusMetadataMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let hit = loadPrimaryHit(pixel);
  let depth = select(1.0e6, hit.t, hit.t > 0.0);
  var radius = 0.0;
  if (u.flags1.w > 2.5 && uAperture() > 0.0001) {
    radius = proCocPixels(depth, pixel);
  }
  proStoreFocus(pixel, hit, radius);
}
`;
  }

  function createRayFinishFastEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn outputMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }

  let baseUv = proScreenUv(pixel, dims);

  var aaSamples = 1;
  if (u.flags2.z > 0.5 && u.flags1.w < 0.5) { aaSamples = 4; }

  let hit = loadPrimaryHit(pixel);
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let fovScale = tan(radians(uFov()) * 0.5);
  var col = vec3f(0.0);

  for (var i = 0; i < 4; i = i + 1) {
    if (i >= aaSamples) { break; }
    let uv = proOpticsSampleUv(baseUv, i, aaSamples);
    let fx = proOutputRadiance(pixel);
    col = col + finishOptics(fx, uv, forward, right, up, fovScale, hit);
  }
  col = col / f32(aaSamples);

  var focusRadiusPx = 0.0;
  var focusDepth = 1.0e6;
  if (hit.t > 0.0) {
    focusDepth = hit.t;
  }
  // Crosshair is a display overlay — applied after linear MB in blit, not here.

  textureStore(sceneOut, pixel, vec4f(col, proHistoryEligibility(pixel, hit)));
  proStoreFocus(pixel, hit, focusRadiusPx);
}
`;
  }

  function createRayOutputRadianceEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn outputRadianceMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.z != 0u || gid.x >= u32(uResolution().x) || gid.y >= u32(uResolution().y)) { return; }
  let pixel = proPixelCoord(gid);
  if (any(vec2u(pixel) >= textureDimensions(gbufHit0)) ||
      any(vec2u(pixel) >= textureDimensions(gbufHit2)) ||
      any(vec2u(pixel) >= textureDimensions(fxColor)) ||
      any(vec2u(pixel) >= textureDimensions(sceneOut))) { return; }
  let original = textureLoad(fxColor, pixel);
  let distance = textureLoad(gbufHit0, pixel).w;
  let lateRaster = proLateRasterFlag(textureLoad(gbufHit2, pixel).b);
  let color = attenuateLateRasterCharacter(uCamPos(), distance, lateRaster, original.rgb);
  textureStore(sceneOut, pixel, vec4f(color, original.a));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createThinLensCocWGSL,
    createRayFinishFastEntryWGSL,
    createRayFocusMetadataWGSL,
    createRayFocusMetadataEntryWGSL,
    createRayOutputRadianceEntryWGSL,
  });
})();
