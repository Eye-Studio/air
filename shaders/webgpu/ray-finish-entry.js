(function () {
  function createRayFinishEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn finishDofMain(@builtin(global_invocation_id) gid: vec3u) {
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

  var col = vec3f(0.0);
  var focusRadiusPx = 0.0;
  var focusDepth = 1.0e6;
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let fovScale = tan(radians(uFov()) * 0.5);
  let useGBufferFastPath = aaSamples == 1 && u.flags1.w < 0.5;

  for (var i = 0; i < 4; i = i + 1) {
    if (i >= aaSamples) { break; }
    let uv = baseUv + offsets[i] / uResolution().y;
    var sampleCol = vec3f(0.0);
    var dofOn = 0.0;
    var lensDisk = vec2f(0.0);

    if (u.flags1.w > 2.5 && uAperture() > 0.0001) {
      let noiseSeed = dofNoiseSeed(uv, vec2f(11.7, 29.3));
      let baseRand = hash(noiseSeed);
      let r2 = hash(noiseSeed + vec2f(43.1, 7.9));
      let lensR = sqrt(baseRand);
      let theta = r2 * 6.2831853;
      lensDisk = lensR * vec2f(cos(theta), sin(theta));
      dofOn = 1.0;
      let rdIdeal = normalize(forward + uv.x * fovScale * right + uv.y * fovScale * up);
      var camPos = uCamPos();
      let lensRadius = uAperture() * 0.5;
      camPos = uCamPos() + (right * lensDisk.x + up * lensDisk.y) * lensRadius;
      let rd = normalize(uCamPos() + rdIdeal * uFocusDist() - camPos);
      let h = traceScene(camPos, rd);
      let depth = select(1.0e6, h.t, h.t > 0.0);
      let focusDelta = abs(depth - uFocusDist()) / max(uFocusDist(), 1.0);
      focusRadiusPx = focusRadiusPx + clamp(focusDelta * uAperture() * 3200.0, 0.0, 32.0);
      focusDepth = min(focusDepth, depth);
      sampleCol = proSampleRay(uv, lensDisk, 1.0);
    } else if (u.flags1.w > 1.5 && uAperture() > 0.0001) {
      dofOn = 1.0;
      let noiseSeed = dofNoiseSeed(uv, vec2f(11.7, 29.3));
      let baseRand = hash(noiseSeed);
      let r2 = hash(noiseSeed + vec2f(43.1, 7.9));
      let r = sqrt(baseRand);
      let theta = r2 * 6.2831853;
      lensDisk = r * vec2f(cos(theta), sin(theta));
      sampleCol = proSampleRay(uv, lensDisk, 1.0);
    } else if (u.flags1.w > 0.5 && uAperture() > 0.0001) {
      dofOn = 1.0;
      var dofCol = vec3f(0.0);
      for (var s = 0; s < 3; s = s + 1) {
        let fi = f32(s) + 0.5;
        let rr = sqrt(fi / 3.0);
        let aa = fi * 2.39996323;
        dofCol = dofCol + proSampleRay(uv, vec2f(cos(aa), sin(aa)) * rr, 1.0);
      }
      sampleCol = dofCol / 3.0;
    } else if (useGBufferFastPath && i == 0) {
      let hit = loadPrimaryHit(pixel);
      let fx = textureLoad(fxColor, pixel).rgb;
      sampleCol = proFinishTone(fx, uv, forward, right, up, fovScale, hit);
    } else {
      sampleCol = proSampleRay(uv, vec2f(0.0), 0.0);
    }
    col = col + sampleCol;
  }

  col = col / f32(aaSamples);
  focusRadiusPx = focusRadiusPx / f32(aaSamples);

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
    createRayFinishEntryWGSL,
  });
})();
