(function () {
  function createRenderGLSL() {
    return `
  vec3 renderRay(vec2 uv, vec2 lensDisk, float dofOn) {
    vec3 camBasePos = uCamPos;
    vec3 forward = normalize(uCamForward);
    vec3 right = normalize(uCamRight);
    vec3 up = normalize(uCamUp);

    float fovRad = radians(uFov);
    float fovScale = tan(fovRad * 0.5);
    vec3 rdIdeal = normalize(forward + uv.x * fovScale * right + uv.y * fovScale * up);

    vec3 camPos;
    vec3 rd;

    if (dofOn > 0.5 && uAperture > 0.0001) {
      float lensRadius = uAperture * 0.5;
      vec3 lensOffset = (right * lensDisk.x + up * lensDisk.y) * lensRadius;

      camPos = camBasePos + lensOffset;

      vec3 focusPoint = camBasePos + rdIdeal * uFocusDist;
      rd = normalize(focusPoint - camPos);
    } else {
      camPos = camBasePos;
      rd = rdIdeal;
    }

    Hit hit1 = traceScene(camPos, rd);

    vec3 color;
    float atmosphereDist = hit1.t;

    if (hit1.t < 0.0) {
      color = getPrimarySkyColor(rd);
    } else if (hit1.isRing > 0.5) {
      vec4 glass = composeGlassColor(camPos, rd, hit1);
      color = glass.rgb;
      atmosphereDist = glass.a;
    } else {
      vec3 baseColor = shadeHit(camPos, rd, hit1);

      if (hit1.reflectivity > 0.01 && uEnableReflections > 0.5) {
        float maxDist = max(uReflectionMaxDist, 0.001);
        float fadeStart = maxDist * 0.65;
        float reflectionFade = 1.0 - smoothstep(fadeStart, maxDist, hit1.t);
        if (reflectionFade > 0.001) {
        vec3 reflDir = reflect(rd, hit1.normal);
        vec3 reflOrigin = camPos + rd * hit1.t + hit1.normal * 0.01;

        vec3 reflColor;

        if (uReflectionBlurMethod > 0.5 && hit1.roughness > 0.02 && hit1.roughness < 0.5) {
          reflColor = blurredReflection(reflOrigin, reflDir, hit1, uv);
        } else {
          Hit h2 = traceScene(reflOrigin, reflDir);
          reflColor = reflectionHitColor(reflOrigin, reflDir, h2, uEnableReflectionShadows, 0.0);
        }

        float cosTheta = clamp(dot(-rd, hit1.normal), 0.0, 1.0);
        float mixFactor;

        if (uEnableSmartReflections > 0.5) {
          float baseF0 = 0.04;
          float F0 = mix(baseF0, 1.0, clamp(hit1.reflectivity, 0.0, 1.0));
          float fresnel = F0 + (1.0 - F0) * pow(1.0 - cosTheta, 5.0);
          mixFactor = fresnel;
        } else {
          mixFactor = clamp(hit1.reflectivity, 0.0, 1.0);
        }

        float dim = 0.9;
        mixFactor *= dim;
        mixFactor *= reflectionFade;

        color = mix(baseColor, reflColor, mixFactor);
        } else {
          color = baseColor;
        }
      } else {
        color = baseColor;
      }
    }

    if (uEnableAtmosphere > 0.5 && hit1.isRing < 0.5) {
      vec4 atmosphereLayer = atmosphereVolumeToSurface(rd, atmosphereDist);
      color = color * (1.0 - atmosphereLayer.a) + atmosphereLayer.rgb;
      if (atmosphereDist > 900.0) {
        vec4 cloudLayer = integrateClouds(rd, atmosphereDist);
        color = color * (1.0 - cloudLayer.a) + cloudLayer.rgb;
      }
    }

    float lum = dot(color, vec3(0.299, 0.587, 0.114));
    float glow = max(lum - 1.0, 0.0) * uGlowStrength;

    if (hit1.t > 0.0 && hit1.emission > 0.001) {
      float edge = pow(clamp(1.0 - abs(dot(hit1.normal, -rd)), 0.0, 1.0), 2.2);
      color += hit1.color * edge * uGlowStrength * min(hit1.emission, 5.0) * 0.32;
    }
    color += uLightColor * glow;
    color += lensFlare(uv, forward, right, up, fovScale);
    color += emissiveMinPixelGlow(uv, forward, right, up, fovScale, hit1);
    color *= max(uExposure, 0.01);
    color = color / (color + vec3(1.0));
    // гамма
    color = pow(max(color, vec3(0.0)), vec3(0.4545));

    // санитайз: если где-то получился NaN/Inf — приравниваем к 0
    // (NaN никогда не равен сам себе)
    if (!(color.x == color.x)) color.x = 0.0;
    if (!(color.y == color.y)) color.y = 0.0;
    if (!(color.z == color.z)) color.z = 0.0;

    // ограничим диапазон на всякий
    color = clamp(color, 0.0, 10.0);
    return color;
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createRenderGLSL });
})();
