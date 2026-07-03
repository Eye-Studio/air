(function () {
  function createReflectionsGLSL() {
    return `
  vec3 reflectionHitColor(vec3 ro, vec3 rd, Hit hit, float useShaded, float useApprox) {
    if (hit.t < 0.0) {
      return getSkyColor(rd);
    }
    if (hit.isGravityBody > 0.5) {
      return shadeHitApprox(ro, rd, hit) * 0.35;
    }
    if (useShaded > 0.5) {
      return useApprox > 0.5 ? shadeHitApprox(ro, rd, hit) : shadeHit(ro, rd, hit);
    }
    return hit.color;
  }

  vec3 blurredReflection(vec3 origin, vec3 reflDir, Hit baseHit, vec2 uv) {
    float rough = baseHit.roughness;

    vec3 t = normalize(abs(reflDir.y) < 0.99 ? cross(reflDir, vec3(0.0,1.0,0.0))
                                            : cross(reflDir, vec3(1.0,0.0,0.0)));
    vec3 b = cross(reflDir, t);

    int samples = 1;
    if (uReflectionBlurMethod > 0.5) {
      if (rough < 0.20) {
        samples = 3;
      } else if (rough < 0.45) {
        samples = 4;
      } else {
        samples = 5;
      }
    }
    vec3 acc = vec3(0.0);
    float wsum = 0.0;
    float blurAmount = rough * 0.52;
    float maxReflDist = max(uReflectionMaxDist, 0.001);

    Hit hc = traceScene(origin, reflDir);
    float centerHitDist = hc.t;
    bool centerIsEmissive = hc.emission > 0.001;
    vec3 cc = reflectionHitColor(origin, reflDir, hc, uEnableReflectionShadows, 0.0);
    acc += cc * 1.4;
    wsum += 1.4;

    if (hc.t > 0.0) {
      float distScale = clamp(hc.t * 0.18, 0.35, 1.0);
      blurAmount *= distScale;
      float farK = clamp(hc.t / maxReflDist, 0.0, 1.0);
      blurAmount *= (1.0 + 1.2 * farK);
      if (hc.t > maxReflDist * 0.75) samples = imax(2, samples - 1);
      if (hc.t > maxReflDist * 1.10) samples = 1;
    }

    vec2 disk[3];
    disk[0] = vec2(-0.326, -0.406);
    disk[1] = vec2(0.473, -0.480);
    disk[2] = vec2(0.519, 0.767);

    for (int i = 0; i < 5; i++) {
      if (i >= samples || blurAmount < 0.001) break;

      vec3 offsetDir;
      if (uReflectionBlurMethod < 1.5) {
        float fi = float(i);
        vec2 p = uv * uResolution + vec2(fi * 13.1, fi * 7.7);
        float r1 = hash(p);
        float r2 = hash(p + vec2(31.7, 19.3));
        float angle = r1 * 6.2831853;
        float radius = sqrt(r2) * blurAmount;
        offsetDir = normalize(reflDir + (cos(angle) * t + sin(angle) * b) * radius);
      } else {
        vec2 d = disk[i];
        offsetDir = normalize(reflDir + (d.x * t + d.y * b) * blurAmount);
      }

      Hit h = traceScene(origin, offsetDir);
      vec3 col = reflectionHitColor(origin, offsetDir, h, uEnableReflectionShadows, 1.0);
      if (h.t > 0.0) {
        float reflFade = 1.0 - smoothstep(maxReflDist * 0.70, maxReflDist * 1.15, h.t);
        col *= reflFade;
      }

      float w = (uReflectionBlurMethod > 1.5) ? 0.8 : 0.85;
      bool sampleIsEmissive = h.emission > 0.001;
      if (centerHitDist > 0.0 && h.t > 0.0 && !centerIsEmissive && !sampleIsEmissive) {
        float dd = abs(h.t - centerHitDist);
        float bilateral = 1.0 - smoothstep(centerHitDist * 0.18, centerHitDist * 1.20, dd);
        w *= max(0.22, bilateral);
      }
      acc += col * w;
      wsum += w;
    }

    return acc / max(wsum, 0.001);
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createReflectionsGLSL });
})();
