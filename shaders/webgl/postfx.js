(function () {
  function createPostFxGLSL() {
    return `
  vec3 lensFlare(vec2 uv, vec3 forward, vec3 right, vec3 up, float fovScale) {
    if (uGlowStrength <= 0.001 || (uEnableLensGhosts < 0.5 && uEnableLensStreak < 0.5)) return vec3(0.0);
    float aspectHalf = 0.5 * uResolution.x / max(uResolution.y, 1.0);
    float apertureGlow = clamp(0.35 + uAperture * 1.80, 0.35, 1.05);
    float exposureGlow = clamp(uExposure, 0.0, 4.0);
    float edgeFade = 1.0 - smoothstep(1.15, 2.20, length(uv));
    vec3 col = vec3(0.0);

    if (uEnableSun >= 0.5) {
      vec3 sunDir = normalize(uSunDir);
      float sunForward = dot(sunDir, forward);
      if (sunForward > 0.02) {
        float sunVisible = sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir);
        if (sunVisible > 0.001) {
          vec2 sunUv = vec2(dot(sunDir, right), dot(sunDir, up)) / max(sunForward * fovScale, 0.001);
          float diskPad = max(uSunAngularRadius / max(fovScale, 0.001), 0.002);
          float inFrameX = 1.0 - smoothstep(aspectHalf + diskPad, aspectHalf + diskPad * 3.0, abs(sunUv.x));
          float inFrameY = 1.0 - smoothstep(0.5 + diskPad, 0.5 + diskPad * 3.0, abs(sunUv.y));
          float inFrame = inFrameX * inFrameY;
          float base = uSunIntensity * uGlowStrength * sunVisible * inFrame * apertureGlow * exposureGlow * max(edgeFade, 0.25);
          vec2 axis = -sunUv;
          vec2 axisDir = normalize(abs(length(axis)) > 0.001 ? axis : vec2(1.0, 0.0));
          vec2 axisPerp = vec2(-axisDir.y, axisDir.x);
          float d0 = length(uv - sunUv);
          vec3 lensTint = vec3(1.0, 0.93, 0.78);
          col += lensTint * exp(-pow(d0 / 0.075, 2.0)) * base * 0.040 * uEnableLensGhosts;
          float streakCore = exp(-pow(abs(dot(uv - sunUv, axisPerp)) / 0.018, 2.0)) * exp(-abs(dot(uv - sunUv, axisDir)) / 1.15);
          float streakVeil = exp(-pow(abs(dot(uv - sunUv, axisPerp)) / 0.055, 2.0)) * exp(-abs(dot(uv - sunUv, axisDir)) / 1.85);
          col += vec3(0.96, 0.97, 1.0) * (streakCore * 0.85 + streakVeil * 0.20) * base * 0.055 * uEnableLensStreak;

          vec2 p1 = sunUv + axis * 0.42;
          vec2 p2 = sunUv + axis * 0.78;
          vec2 p3 = sunUv + axis * 1.18;
          vec2 p4 = sunUv + axis * 1.62;
          vec2 q1 = vec2(dot(uv - p1, axisDir) / 0.055, dot(uv - p1, axisPerp) / 0.035);
          vec2 q2 = vec2(dot(uv - p2, axisDir) / 0.082, dot(uv - p2, axisPerp) / 0.050);
          vec2 q3 = vec2(dot(uv - p3, axisDir) / 0.118, dot(uv - p3, axisPerp) / 0.074);
          vec2 q4 = vec2(dot(uv - p4, axisDir) / 0.155, dot(uv - p4, axisPerp) / 0.096);
          float g1 = exp(-dot(q1, q1));
          float g2 = exp(-dot(q2, q2));
          float g3 = exp(-dot(q3, q3));
          float g4 = exp(-dot(q4, q4));
          float r1 = exp(-pow((length(q1) - 1.0) / 0.20, 2.0));
          float r2 = exp(-pow((length(q2) - 1.0) / 0.18, 2.0));
          float r3 = exp(-pow((length(q3) - 1.0) / 0.17, 2.0));
          float r4 = exp(-pow((length(q4) - 1.0) / 0.16, 2.0));
          col += lensTint * (g1 * 0.34 + r1) * base * 0.082 * uEnableLensGhosts;
          col += lensTint * (g2 * 0.32 + r2) * base * 0.070 * uEnableLensGhosts;
          col += lensTint * (g3 * 0.30 + r3) * base * 0.058 * uEnableLensGhosts;
          col += lensTint * (g4 * 0.28 + r4) * base * 0.048 * uEnableLensGhosts;
        }
      }
    }

    if (uPlayerLensIntensity > 0.001) {
      vec3 toSource = uPlayerLightPos - uCamPos;
      float sourceDist = max(length(toSource), 0.001);
      vec3 sourceDir = toSource / sourceDist;
      float sourceForward = dot(sourceDir, forward);
      if (sourceForward > 0.02) {
        vec2 sourceUv = vec2(dot(sourceDir, right), dot(sourceDir, up)) / max(sourceForward * fovScale, 0.001);
        float pad = max((uPlayerLightSpot.y * 2.0 / sourceDist) / max(fovScale, 0.001), 0.012);
        float inFrameX = 1.0 - smoothstep(aspectHalf + pad, aspectHalf + pad * 2.2, abs(sourceUv.x));
        float inFrameY = 1.0 - smoothstep(0.5 + pad, 0.5 + pad * 2.2, abs(sourceUv.y));
        float inFrame = inFrameX * inFrameY;
        if (inFrame > 0.001) {
          float apparent = clamp(1.45 / max(sourceDist * sourceDist * 0.08, 0.35), 0.08, 1.8);
          float base = uPlayerLensIntensity * uGlowStrength * inFrame * apertureGlow * exposureGlow * max(edgeFade, 0.25) * apparent;
          vec2 axis = -sourceUv;
          vec2 axisDir = normalize(abs(length(axis)) > 0.001 ? axis : vec2(1.0, 0.0));
          vec2 axisPerp = vec2(-axisDir.y, axisDir.x);
          vec3 warmTint = uPlayerLightColor;
          float d0 = length(uv - sourceUv);
          col += warmTint * exp(-pow(d0 / 0.090, 2.0)) * base * 0.18 * uEnableLensGhosts;
          float streakCore = exp(-pow(abs(dot(uv - sourceUv, axisPerp)) / 0.020, 2.0)) * exp(-abs(dot(uv - sourceUv, axisDir)) / 1.05);
          float streakVeil = exp(-pow(abs(dot(uv - sourceUv, axisPerp)) / 0.060, 2.0)) * exp(-abs(dot(uv - sourceUv, axisDir)) / 1.70);
          col += warmTint * (streakCore * 0.75 + streakVeil * 0.18) * base * 0.085 * uEnableLensStreak;
          float rings = smoothstep(0.45, 1.10, base) * uEnableLensGhosts;
          vec2 ringCenter = sourceUv + axis * 0.72;
          vec2 q = vec2(dot(uv - ringCenter, axisDir) / 0.115, dot(uv - ringCenter, axisPerp) / 0.082);
          float ring = exp(-pow((length(q) - 1.0) / 0.16, 2.0));
          col += warmTint * ring * base * 0.075 * rings;
        }
      }
    }
    return col;
  }

  vec3 headlampMinPixelGlow(vec2 uv, vec3 forward, vec3 right, vec3 up, float fovScale, Hit primaryHit) {
    if (uPlayerLightIntensity < 0.001) return vec3(0.0);
    const float MIN_DIAMETER_PX = 2.0;
    float minRadiusUv = (MIN_DIAMETER_PX * 0.5) / max(uResolution.y, 1.0);
    float fovSafe = max(fovScale, 0.001);
    vec3 center = uPlayerLightPos;
    vec3 toSource = center - uCamPos;
    float sourceDist = max(length(toSource), 0.001);
    vec3 sourceDir = toSource / sourceDist;
    float sourceForward = dot(sourceDir, forward);
    if (sourceForward < 0.02) return vec3(0.0);
    if (primaryHit.t > 0.0 && primaryHit.emission < 0.001 && primaryHit.t < sourceDist - 0.05) return vec3(0.0);
    float thickness = uPlayerLightSpot.y * 2.0;
    float apparentPx = thickness / (sourceDist * fovSafe) * uResolution.y;
    if (apparentPx >= MIN_DIAMETER_PX) return vec3(0.0);
    vec2 sourceUv = vec2(dot(sourceDir, right), dot(sourceDir, up)) / max(sourceForward * fovSafe, 0.001);
    float d = length(uv - sourceUv);
    float disc = exp(-pow(d / minRadiusUv, 2.0));
    float boost = MIN_DIAMETER_PX / max(apparentPx, 0.05);
    return uPlayerLightColor * uPlayerLightIntensity * disc * boost * 0.16;
  }

  vec3 emissiveMinPixelGlow(vec2 uv, vec3 forward, vec3 right, vec3 up, float fovScale, Hit primaryHit) {
    const float MIN_DIAMETER_PX = 2.0;
    float minRadiusUv = (MIN_DIAMETER_PX * 0.5) / max(uResolution.y, 1.0);
    float fovSafe = max(fovScale, 0.001);
    vec3 col = vec3(0.0);

    for (int i = 0; i < MAX_SPHERES; i++) {
      if (i >= uSphereCount) break;
      float emission = uSphereEmission[i];
      if (emission < 0.001) continue;

      vec3 center = uSphereCenter[i];
      vec3 toSource = center - uCamPos;
      float sourceDist = max(length(toSource), 0.001);
      vec3 sourceDir = toSource / sourceDist;
      float sourceForward = dot(sourceDir, forward);
      if (sourceForward < 0.02) continue;
      if (primaryHit.t > 0.0 && primaryHit.emission < 0.001 && primaryHit.t < sourceDist - 0.05) continue;

      float diameter = uSphereRadius[i] * 2.0;
      float apparentPx = diameter / (sourceDist * fovSafe) * uResolution.y;
      if (apparentPx >= MIN_DIAMETER_PX) continue;

      vec2 sourceUv = vec2(dot(sourceDir, right), dot(sourceDir, up)) / max(sourceForward * fovSafe, 0.001);
      float d = length(uv - sourceUv);
      float disc = exp(-pow(d / minRadiusUv, 2.0));
      float boost = MIN_DIAMETER_PX / max(apparentPx, 0.05);
      vec3 tint = emission > 0.001 ? vec3(1.0, 0.64, 0.32) : uSphereColor[i];
      col += tint * emission * disc * boost * 0.20;
    }

    col += headlampMinPixelGlow(uv, forward, right, up, fovScale, primaryHit);
    return col;
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createPostFxGLSL });
})();
