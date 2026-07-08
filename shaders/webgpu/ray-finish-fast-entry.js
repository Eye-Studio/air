(function () {
  function createRayFinishFastEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn finishFastMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }

  var frag = vec2f(f32(pixel.x) + 0.5, f32(pixel.y) + 0.5);
  frag.x = frag.x - uEyeOffsetX();
  let baseUv = proScreenUv(pixel, dims);

  var offsets = array<vec2f, 4>(
    vec2f(-0.25, -0.25), vec2f(0.25, -0.25), vec2f(-0.25, 0.25), vec2f(0.25, 0.25)
  );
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
    let uv = baseUv + offsets[i] / uResolution().y;
    let fx = textureLoad(fxColor, pixel).rgb;
    col = col + proFinishTone(fx, uv, forward, right, up, fovScale, hit);
  }
  col = col / f32(aaSamples);

  var focusRadiusPx = 0.0;
  var focusDepth = 1.0e6;
  if (hit.t > 0.0) {
    focusDepth = hit.t;
  }

  let crossPx = abs(frag - 0.5 * uResolution());
  let lineHalfPx = 0.70;
  let gapPx = 3.0;
  let lenPx = 7.0;
  let horizontal = (1.0 - smoothstep(lineHalfPx, lineHalfPx + 0.8, crossPx.y)) *
    smoothstep(gapPx - 0.8, gapPx, crossPx.x) *
    (1.0 - smoothstep(lenPx, lenPx + 0.8, crossPx.x));
  let vertical = (1.0 - smoothstep(lineHalfPx, lineHalfPx + 0.8, crossPx.x)) *
    smoothstep(gapPx - 0.8, gapPx, crossPx.y) *
    (1.0 - smoothstep(lenPx, lenPx + 0.8, crossPx.y));
  let crosshair = max(horizontal, vertical);
  let bgLuma = dot(col, vec3f(0.299, 0.587, 0.114));
  let inverted = 1.0 - col;
  let contrastColor = select(vec3f(0.96), vec3f(0.02), bgLuma > 0.55);
  let crosshairColor = mix(inverted, contrastColor, 0.65);
  col = mix(col, crosshairColor, crosshair * 0.78 * u.flags0.x);

  textureStore(sceneOut, pixel, vec4f(col, 1.0));
  textureStore(focusOut, pixel, vec4f(focusRadiusPx, log2(min(focusDepth, 1.0e12) + 1.0), 0.0, 1.0));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayFinishFastEntryWGSL,
  });
})();
