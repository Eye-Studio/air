(function () {
  function createRayLensWGSL() {
    return `
fn lensFlare(uv: vec2f, forward: vec3f, right: vec3f, up: vec3f, fovScale: f32) -> vec3f {
  if (uGlowStrength() <= 0.001 || (uEnableLensGhosts() < 0.5 && uEnableLensStreak() < 0.5)) {
    return vec3f(0.0);
  }
  let aspectHalf = 0.5 * uResolution().x / max(uResolution().y, 1.0);
  let apertureGlow = clamp(0.35 + uAperture() * 1.80, 0.35, 1.05);
  let exposureGlow = clamp(u.flags2.y, 0.0, 4.0);
  let edgeFade = 1.0 - smoothstep(1.15, 2.20, length(uv));
  var col = vec3f(0.0);

  if (u.atmosphereParams.x >= 0.5) {
    let sunDir = normalize(u.sunDirIntensity.xyz);
    let sunForward = dot(sunDir, forward);
    if (sunForward > 0.02) {
      let sunVisible = sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir);
      if (sunVisible > 0.001) {
        let sunUv = vec2f(dot(sunDir, right), dot(sunDir, up)) / max(sunForward * fovScale, 0.001);
        let diskPad = max(u.atmosphereParams.y / max(fovScale, 0.001), 0.002);
        let inFrameX = 1.0 - smoothstep(aspectHalf + diskPad, aspectHalf + diskPad * 3.0, abs(sunUv.x));
        let inFrameY = 1.0 - smoothstep(0.5 + diskPad, 0.5 + diskPad * 3.0, abs(sunUv.y));
        let inFrame = inFrameX * inFrameY;
        let base = u.sunDirIntensity.w * uGlowStrength() * sunVisible * inFrame * apertureGlow * exposureGlow * max(edgeFade, 0.25);
        let axis = -sunUv;
        let axisLen = length(axis);
        let axisDir = select(vec2f(1.0, 0.0), axis / axisLen, axisLen > 0.001);
        let axisPerp = vec2f(-axisDir.y, axisDir.x);
        let d0 = length(uv - sunUv);
        let lensTint = vec3f(1.0, 0.93, 0.78);
        col = col + lensTint * exp(-pow(d0 / 0.075, 2.0)) * base * 0.040 * uEnableLensGhosts();
        let streakCore = exp(-pow(abs(dot(uv - sunUv, axisPerp)) / 0.018, 2.0)) * exp(-abs(dot(uv - sunUv, axisDir)) / 1.15);
        let streakVeil = exp(-pow(abs(dot(uv - sunUv, axisPerp)) / 0.055, 2.0)) * exp(-abs(dot(uv - sunUv, axisDir)) / 1.85);
        col = col + vec3f(0.96, 0.97, 1.0) * (streakCore * 0.85 + streakVeil * 0.20) * base * 0.055 * uEnableLensStreak();

        let p1 = sunUv + axis * 0.42;
        let p2 = sunUv + axis * 0.78;
        let p3 = sunUv + axis * 1.18;
        let p4 = sunUv + axis * 1.62;
        let q1 = vec2f(dot(uv - p1, axisDir) / 0.055, dot(uv - p1, axisPerp) / 0.035);
        let q2 = vec2f(dot(uv - p2, axisDir) / 0.082, dot(uv - p2, axisPerp) / 0.050);
        let q3 = vec2f(dot(uv - p3, axisDir) / 0.118, dot(uv - p3, axisPerp) / 0.074);
        let q4 = vec2f(dot(uv - p4, axisDir) / 0.155, dot(uv - p4, axisPerp) / 0.096);
        let g1 = exp(-dot(q1, q1));
        let g2 = exp(-dot(q2, q2));
        let g3 = exp(-dot(q3, q3));
        let g4 = exp(-dot(q4, q4));
        let r1 = exp(-pow((length(q1) - 1.0) / 0.20, 2.0));
        let r2 = exp(-pow((length(q2) - 1.0) / 0.18, 2.0));
        let r3 = exp(-pow((length(q3) - 1.0) / 0.17, 2.0));
        let r4 = exp(-pow((length(q4) - 1.0) / 0.16, 2.0));
        col = col + lensTint * (g1 * 0.34 + r1) * base * 0.082 * uEnableLensGhosts();
        col = col + lensTint * (g2 * 0.32 + r2) * base * 0.070 * uEnableLensGhosts();
        col = col + lensTint * (g3 * 0.30 + r3) * base * 0.058 * uEnableLensGhosts();
        col = col + lensTint * (g4 * 0.28 + r4) * base * 0.048 * uEnableLensGhosts();
      }
    }
  }

  if (uPlayerLensIntensity() > 0.001) {
    let toSource = u.playerLightPosIntensity.xyz - uCamPos();
    let sourceDist = max(length(toSource), 0.001);
    let sourceDir = toSource / sourceDist;
    let sourceForward = dot(sourceDir, forward);
    if (sourceForward > 0.02) {
      let sourceUv = vec2f(dot(sourceDir, right), dot(sourceDir, up)) / max(sourceForward * fovScale, 0.001);
      let pad = max((uHeadlampRadius() * 2.0 / sourceDist) / max(fovScale, 0.001), 0.012);
      let inFrameX = 1.0 - smoothstep(aspectHalf + pad, aspectHalf + pad * 2.2, abs(sourceUv.x));
      let inFrameY = 1.0 - smoothstep(0.5 + pad, 0.5 + pad * 2.2, abs(sourceUv.y));
      let inFrame = inFrameX * inFrameY;
      if (inFrame > 0.001) {
        let apparent = clamp(1.45 / max(sourceDist * sourceDist * 0.08, 0.35), 0.08, 1.8);
        let base = uPlayerLensIntensity() * uGlowStrength() * inFrame * apertureGlow * exposureGlow * max(edgeFade, 0.25) * apparent;
        let axis = -sourceUv;
        let axisLen = length(axis);
        let axisDir = select(vec2f(1.0, 0.0), axis / axisLen, axisLen > 0.001);
        let axisPerp = vec2f(-axisDir.y, axisDir.x);
        let warmTint = u.playerLightColor.xyz;
        let d0 = length(uv - sourceUv);
        col = col + warmTint * exp(-pow(d0 / 0.090, 2.0)) * base * 0.18 * uEnableLensGhosts();
        let streakCore = exp(-pow(abs(dot(uv - sourceUv, axisPerp)) / 0.020, 2.0)) * exp(-abs(dot(uv - sourceUv, axisDir)) / 1.05);
        let streakVeil = exp(-pow(abs(dot(uv - sourceUv, axisPerp)) / 0.060, 2.0)) * exp(-abs(dot(uv - sourceUv, axisDir)) / 1.70);
        col = col + warmTint * (streakCore * 0.75 + streakVeil * 0.18) * base * 0.085 * uEnableLensStreak();
        let rings = smoothstep(0.45, 1.10, base) * uEnableLensGhosts();
        let ringCenter = sourceUv + axis * 0.72;
        let q = vec2f(dot(uv - ringCenter, axisDir) / 0.115, dot(uv - ringCenter, axisPerp) / 0.082);
        let ring = exp(-pow((length(q) - 1.0) / 0.16, 2.0));
        col = col + warmTint * ring * base * 0.075 * rings;
      }
    }
  }
  return col;
}

fn emissiveMinPixelGlow(uv: vec2f, forward: vec3f, right: vec3f, up: vec3f, fovScale: f32, primaryHit: Hit) -> vec3f {
  let MIN_DIAMETER_PX = 2.0;
  let minRadiusUv = (MIN_DIAMETER_PX * 0.5) / max(uResolution().y, 1.0);
  let fovSafe = max(fovScale, 0.001);
  var col = vec3f(0.0);

  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let emission = s.roughnessEmission.y;
    if (emission < 0.001) { continue; }

    let center = s.centerRadius.xyz;
    let toSource = center - uCamPos();
    let sourceDist = max(length(toSource), 0.001);
    let sourceDir = toSource / sourceDist;
    let sourceForward = dot(sourceDir, forward);
    if (sourceForward < 0.02) { continue; }
    if (primaryHit.t > 0.0 && primaryHit.emission < 0.001 && primaryHit.t < sourceDist - 0.05) { continue; }

    let diameter = s.centerRadius.w * 2.0;
    let apparentPx = diameter / (sourceDist * fovSafe) * uResolution().y;
    if (apparentPx >= MIN_DIAMETER_PX) { continue; }

    let sourceUv = vec2f(dot(sourceDir, right), dot(sourceDir, up)) / max(sourceForward * fovSafe, 0.001);
    let d = length(uv - sourceUv);
    let disc = exp(-pow(d / minRadiusUv, 2.0));
    let boost = MIN_DIAMETER_PX / max(apparentPx, 0.05);
    let tint = select(s.colorReflectivity.xyz, vec3f(1.0, 0.64, 0.32), emission > 0.001);
    col = col + tint * emission * disc * boost * 0.20;
  }

  if (u.playerLightPosIntensity.w > 0.001) {
    let center = u.playerLightPosIntensity.xyz;
    let toSource = center - uCamPos();
    let sourceDist = max(length(toSource), 0.001);
    let sourceDir = toSource / sourceDist;
    let sourceForward = dot(sourceDir, forward);
    if (sourceForward >= 0.02 && !(primaryHit.t > 0.0 && primaryHit.emission < 0.001 && primaryHit.t < sourceDist - 0.05)) {
      let thickness = uHeadlampRadius() * 2.0;
      let apparentPx = thickness / (sourceDist * fovSafe) * uResolution().y;
      if (apparentPx < MIN_DIAMETER_PX) {
        let sourceUv = vec2f(dot(sourceDir, right), dot(sourceDir, up)) / max(sourceForward * fovSafe, 0.001);
        let d = length(uv - sourceUv);
        let disc = exp(-pow(d / minRadiusUv, 2.0));
        let boost = MIN_DIAMETER_PX / max(apparentPx, 0.05);
        col = col + u.playerLightColor.xyz * u.playerLightPosIntensity.w * disc * boost * 0.16;
      }
    }
  }

  return col;
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayLensWGSL });
})();
