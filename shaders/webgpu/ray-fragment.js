(function () {
  function createRayFragmentWGSL() {
    return `
@fragment
fn fsMain(@builtin(position) coord: vec4f) -> FragmentOutput {
  var frag = coord.xy;
  frag.x = frag.x - uEyeOffsetX();
  var baseUv = (frag - 0.5 * uResolution()) / uResolution().y;
  baseUv.y = -baseUv.y;
  var offsets = array<vec2f, 4>(
    vec2f(-0.25, -0.25), vec2f(0.25, -0.25), vec2f(-0.25, 0.25), vec2f(0.25, 0.25)
  );
  var aaSamples = 1;
  if (u.flags2.z > 0.5 && u.flags1.w < 0.5) { aaSamples = 4; }
  var col = vec3f(0.0);
  var focusRadiusPx = 0.0;
  var focusDepth = 1.0e6;
  var cachedHit = makeHit();
  var haveCachedHit = false;
  for (var i = 0; i < 4; i = i + 1) {
    if (i >= aaSamples) { break; }
    let uv = baseUv + offsets[i] / uResolution().y;
    let dofEnabled = u.flags1.w > 0.5 && uAperture() > 0.0001;
    let stochasticDof = u.flags1.w > 1.5;
    var lensDisk = vec2f(0.0);
    var lensSamples = 1;
    if (dofEnabled && stochasticDof) {
      let noiseSeed = dofNoiseSeed(uv, vec2f(11.7, 29.3));
      let baseRand = hash(noiseSeed);
      let r2 = hash(noiseSeed + vec2f(43.1, 7.9));
      let lensR = sqrt(baseRand);
      let theta = r2 * 6.2831853;
      lensDisk = lensR * vec2f(cos(theta), sin(theta));
    } else if (dofEnabled) {
      lensSamples = 3;
    }
    if (u.flags1.w > 2.5 && dofEnabled) {
      let forward = uCamForward();
      let right = uCamRight();
      let up = uCamUp();
      let fovScale = tan(radians(uFov()) * 0.5);
      let rd = normalize(forward + uv.x * fovScale * right + uv.y * fovScale * up);
      let h = traceScene(uCamPos(), rd);
      if (!haveCachedHit) {
        cachedHit = h;
        haveCachedHit = true;
      }
      let depth = select(1.0e6, h.t, h.t > 0.0);
      let focusDelta = abs(depth - uFocusDist()) / max(uFocusDist(), 1.0);
      focusRadiusPx = focusRadiusPx + clamp(focusDelta * uAperture() * 3200.0, 0.0, 32.0);
      focusDepth = min(focusDepth, depth);
    }
    // Keep the transport call shared: separate DOF branches duplicate a large
    // call graph when native GPU drivers inline the monolithic shader.
    var dofCol = vec3f(0.0);
    for (var s = 0; s < lensSamples; s = s + 1) {
      if (lensSamples > 1) {
        let fi = f32(s) + 0.5;
        let rr = sqrt(fi / 3.0);
        let aa = fi * 2.39996323;
        lensDisk = vec2f(cos(aa), sin(aa)) * rr;
      }
      dofCol = dofCol + renderRay(uv, lensDisk, select(0.0, 1.0, dofEnabled));
    }
    col = col + dofCol / f32(lensSamples);
  }
  col = col / f32(aaSamples);
  focusRadiusPx = focusRadiusPx / f32(aaSamples);
  // Crosshair is a display overlay — applied after linear MB in blit, not here.
  var out: FragmentOutput;
  out.color = vec4f(col, 1.0);
  // One center-sample primary hit drives depth + surface velocity for post MB.
  // Reuse Smooth-DOF center hit when present; otherwise one dedicated traceScene.
  var motionHit = cachedHit;
  if (!haveCachedHit) {
    let motionUv = (frag - 0.5 * uResolution()) / uResolution().y;
    var motionBase = motionUv;
    motionBase.y = -motionBase.y;
    let motionRd = normalize(uCamForward() + motionBase.x * tan(radians(uFov()) * 0.5) * uCamRight()
      + motionBase.y * tan(radians(uFov()) * 0.5) * uCamUp());
    motionHit = traceScene(uCamPos(), motionRd);
  }
  let motionDepth = select(0.0, motionHit.t, motionHit.t > 0.0);
  if (focusDepth > 1.0e5 && motionDepth > 0.0) {
    focusDepth = motionDepth;
  }
  let surfaceVel = surfaceMotionPixels(vec2i(i32(coord.x), i32(coord.y)), motionDepth, vec2f(0.0), false, motionHit.sphereId);
  out.focus = vec4f(focusRadiusPx, log2(min(focusDepth, 1.0e12) + 1.0), surfaceVel.x, surfaceVel.y);
  return out;
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayFragmentWGSL });
})();
