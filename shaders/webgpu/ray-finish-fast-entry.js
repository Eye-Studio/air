(function () {
  function createRayFocusMetadataWGSL() {
    return `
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
    let delta = abs(depth - uFocusDist()) / max(uFocusDist(), 0.1);
    radius = clamp(delta * uAperture() * 3200.0, 0.0, 32.0);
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

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayFinishFastEntryWGSL,
    createRayFocusMetadataWGSL,
    createRayFocusMetadataEntryWGSL,
  });
})();
