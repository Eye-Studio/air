(function () {
  function createReflectionsGLSL() {
    return `
  float glassFresnel(vec3 rd, vec3 n, float R0) {
    float cosTheta = clamp(dot(-rd, n), 0.0, 1.0);
    return R0 + (1.0 - R0) * pow(1.0 - cosTheta, 5.0);
  }

  Hit resolveSceneHit(vec3 ro, vec3 rd, float skipRing) {
    Hit hit = traceSceneEx(ro, rd, skipRing);
    float tEarth = intersectGravityBodyDirect(ro, rd);
    if (tEarth > 0.0 && (hit.t < 0.0 || tEarth < hit.t)) {
      vec3 pos = ro + rd * tEarth;
      vec3 bodyN = normalize(pos - uBodyCenter);
      hit.t = tEarth;
      hit.normal = bodyN;
      vec3 groundTex = sampleGroundTexture(bodyN);
      hit.color = mix(vec3(0.5), groundTex * 0.68, uUseGroundTexture);
      hit.reflectivity = 0.0;
      hit.roughness = 0.82;
      hit.emission = 0.0;
      hit.isGravityBody = 1.0;
      hit.isRing = 0.0;
    }
    return hit;
  }

  vec3 addPathAtmosphere(vec3 sceneCol, vec3 rd, float pathDist) {
    if (uEnableAtmosphere < 0.5 || pathDist < 50.0) return sceneCol;
    vec4 atm = integrateAtmosphere(rd, pathDist);
    return sceneCol * (1.0 - atm.a) + atm.rgb;
  }

  vec3 shadeTransmissionScene(vec3 ro, vec3 rd, Hit hit, float pathDist) {
    vec3 col;
    if (hit.t > 0.0 && hit.isGravityBody > 0.5) {
      col = shadeHit(ro, rd, hit);
    } else if (hit.t > 0.0) {
      col = shadeHit(ro, rd, hit);
    } else {
      Hit earth = resolveSceneHit(ro, rd, 1.0);
      if (earth.t < 0.0) return getSkyColor(rd);
      col = shadeHit(ro, rd, earth);
      pathDist = earth.t;
    }
    return addPathAtmosphere(col, rd, pathDist);
  }

  void glassTransmissionColor(vec3 ro, vec3 rd, Hit firstWall, out vec3 col, out float behindDist, out float transAcc) {
    const float shellStep = 1.0;
    float R0 = clamp(firstWall.reflectivity, 0.0, 1.0);
    transAcc = 1.0 - glassFresnel(rd, firstWall.normal, R0);
    float arcT = firstWall.t + shellStep;

    vec3 exitRo = ro + rd * arcT;
    Hit wall2 = traceSceneEx(exitRo, rd, 0.0);
    if (wall2.isRing > 0.5 && wall2.t > 0.05) {
      transAcc *= 1.0 - glassFresnel(rd, wall2.normal, R0);
      arcT += wall2.t + shellStep;
      exitRo = ro + rd * arcT;
    }

    Hit behind = resolveSceneHit(exitRo, rd, 1.0);
    float pathBehind = behind.t > 0.0 ? behind.t : 0.0;
    if (behind.t < 0.0) {
      float tEarth = intersectGravityBodyDirect(exitRo, rd);
      pathBehind = tEarth > 0.0 ? tEarth : 0.0;
      behindDist = tEarth > 0.0 ? arcT + tEarth : arcT;
    } else {
      behindDist = arcT + behind.t;
    }

    vec3 sceneCol = shadeTransmissionScene(exitRo, rd, behind, pathBehind);
    col = sceneCol * transAcc;
  }

  vec3 glassReflectionColor(vec3 ro, vec3 rd, Hit hit) {
    hit = resolveSceneHit(ro, rd, 1.0);
    if (hit.t < 0.0) return getSkyColor(rd);
    if (hit.isGravityBody > 0.5) return shadeHit(ro, rd, hit);
    return reflectionHitColor(ro, rd, hit, uEnableReflectionShadows, 0.0);
  }

  vec3 glassSpecularGlint(vec3 rd, vec3 n, float roughness) {
    if (uEnableSun < 0.5) return vec3(0.0);
    if (insideOrbitalTube(uCamPos - uBodyCenter)) return vec3(0.0);
    vec3 sunDir = normalize(uSunDir);
    vec3 viewDir = -rd;
    vec3 specDir = reflect(-sunDir, n);
    float spec = pow(max(dot(viewDir, specDir), 0.0), mix(32.0, 220.0, 1.0 - roughness));
    float grazing = pow(1.0 - clamp(dot(viewDir, n), 0.0, 1.0), 1.6);
    float sunFace = smoothstep(-0.05, 0.25, dot(n, sunDir));
    return vec3(1.0, 0.98, 0.92) * spec * grazing * sunFace * uSunIntensity * 2.4;
  }

  vec4 composeGlassColor(vec3 ro, vec3 rd, Hit hit) {
    float R0 = clamp(hit.reflectivity, 0.0, 1.0);
    float fresnel = glassFresnel(rd, hit.normal, R0);

    float behindDist;
    float transAcc;
    vec3 transmit;
    glassTransmissionColor(ro, rd, hit, transmit, behindDist, transAcc);

    vec3 surface = shadeHit(ro, rd, hit);
    vec3 reflColor = vec3(0.0);
    if (uEnableReflections > 0.5) {
      vec3 reflDir = reflect(rd, hit.normal);
      vec3 reflOrigin = ro + rd * hit.t + hit.normal * 0.02;
      Hit h2 = traceSceneEx(reflOrigin, reflDir, 1.0);
      Hit resolved = resolveSceneHit(reflOrigin, reflDir, 1.0);
      reflColor = glassReflectionColor(reflOrigin, reflDir, h2);
      if (resolved.t < 0.0 || resolved.isGravityBody < 0.5) {
        float pathDist = resolved.t > 0.0 ? resolved.t : 0.0;
        if (resolved.t < 0.0) {
          float tEarth = intersectGravityBodyDirect(reflOrigin, reflDir);
          pathDist = max(tEarth, 0.0);
        }
        reflColor = addPathAtmosphere(reflColor, reflDir, pathDist);
      }
    }

    float surfMix = 0.04 * (1.0 - fresnel);
    vec3 color = surface * surfMix + transmit + reflColor * fresnel;
    color += glassSpecularGlint(rd, hit.normal, hit.roughness);
    if (uUseLabMaterials < 0.5) {
      color += orbitalTubeHoopGlow(ro + rd * hit.t, ro, hit.normal);
    }
    return vec4(color, behindDist);
  }

  vec3 reflectionHitColor(vec3 ro, vec3 rd, Hit hit, float useShaded, float useApprox) {
    if (hit.t < 0.0) {
      return getSkyColor(rd);
    }
    if (hit.isGravityBody > 0.5) {
      return useShaded > 0.5 ? shadeHitApprox(ro, rd, hit) : hit.color;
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
