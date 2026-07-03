(function () {
  function createFragmentGLSL() {
    return `
  void main() {
    vec2 frag = gl_FragCoord.xy;
    frag.x -= uEyeOffsetX;                 // НОВОЕ: локальные координаты глаза

    vec2 baseUv = (frag - 0.5 * uResolution) / uResolution.y;
    vec2 offsets[4];
    offsets[0] = vec2(-0.25, -0.25);
    offsets[1] = vec2( 0.25, -0.25);
    offsets[2] = vec2(-0.25,  0.25);
    offsets[3] = vec2( 0.25,  0.25);

    int aaSamples = (uEnableAA > 0.5 && uDofMode < 0.5) ? 4 : 1;
    vec3 col = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      if (i >= aaSamples) break;
      vec2 uv = baseUv + offsets[i] / uResolution.y;
      if (uDofMode > 1.5 && uDofMode < 2.5 && uAperture > 0.0001) {
        float baseRand = hash(uv * uResolution.y + vec2(11.7, 29.3));
        float r2 = hash(uv * uResolution.y + vec2(43.1, 7.9));
        float r = sqrt(baseRand);
        float theta = r2 * 6.2831853;
        vec2 lens = r * vec2(cos(theta), sin(theta));
        col += renderRay(uv, lens, 1.0);
      } else if (uDofMode > 0.5 && uAperture > 0.0001) {
        vec3 dofCol = vec3(0.0);
        const int DOF_SAMPLES = 3;
        for (int s = 0; s < DOF_SAMPLES; s++) {
          float fi = float(s) + 0.5;
          float rr = sqrt(fi / float(DOF_SAMPLES));
          float aa = fi * 2.39996323;
          vec2 lens = vec2(cos(aa), sin(aa)) * rr;
          dofCol += renderRay(uv, lens, 1.0);
        }
        col += dofCol / float(DOF_SAMPLES);
      } else {
        col += renderRay(uv, vec2(0.0), 0.0);
      }
    }
    col /= float(aaSamples);

    vec2 eyeFrag = frag;
    vec2 crossPx = abs(eyeFrag - 0.5 * uResolution);
    float lineHalfPx = 0.70;
    float gapPx = 3.0;
    float lenPx = 7.0;
    float horizontal = (1.0 - smoothstep(lineHalfPx, lineHalfPx + 0.8, crossPx.y)) *
      smoothstep(gapPx - 0.8, gapPx, crossPx.x) *
      (1.0 - smoothstep(lenPx, lenPx + 0.8, crossPx.x));
    float vertical = (1.0 - smoothstep(lineHalfPx, lineHalfPx + 0.8, crossPx.x)) *
      smoothstep(gapPx - 0.8, gapPx, crossPx.y) *
      (1.0 - smoothstep(lenPx, lenPx + 0.8, crossPx.y));
    float crosshair = max(horizontal, vertical);
    float bgLuma = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 inverted = 1.0 - col;
    vec3 contrastColor = bgLuma > 0.55 ? vec3(0.02) : vec3(0.96);
    vec3 crosshairColor = mix(inverted, contrastColor, 0.65);
    col = mix(col, crosshairColor, crosshair * 0.78 * uShowCrosshair);

    gl_FragColor = vec4(col, uFrameAlpha);
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createFragmentGLSL });
})();
