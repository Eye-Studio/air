(function () {
  function createShadingGLSL() {
    return `
  vec3 sunAtmosphereColor(vec3 pos) {
    vec3 sunDir = normalize(uSunDir);
    float atmosphereThickness = max(BODY_ATMOSPHERE_THICKNESS * uAtmosphereThickness, 0.1);
    float atmosphereRadius = uGravityBodyRadius + atmosphereThickness;
    float scaleHeight = BODY_ATMOSPHERE_SCALE_HEIGHT;
    float od = opticalDepthToSun(pos, sunDir, atmosphereRadius, scaleHeight);
    if (od < 0.0) return vec3(0.0);
    vec3 betaR = vec3(5.802e-6, 13.558e-6, 33.100e-6) * uAtmosphereDensity;
    vec3 betaM = vec3(5.000e-6) * uAtmosphereDensity;
    return exp(-(betaR + betaM * 0.35) * od);
  }

  float skyVisibility(vec3 pos, vec3 normal) {
    float visibility = 1.0;
    for (int i = 0; i < MAX_SPHERES; i++) {
      if (i >= uSphereCount) break;
      vec3 toSphere = uSphereCenter[i] - pos;
      float dist = length(toSphere);
      float radius = uSphereRadius[i];
      if (dist <= radius * 1.05) continue;
      vec3 dir = toSphere / dist;
      float above = max(dot(dir, normal), 0.0);
      float facing = max(dot(normal, dir), 0.0);
      float solid = clamp((radius * radius) / max(dist * dist, 0.0001), 0.0, 1.0);
      visibility -= solid * above * (0.35 + 0.65 * facing) * 1.8;
    }
    return clamp(visibility, 0.18, 1.0);
  }

  float softSunDiffuse(float ndotl) {
    return max(ndotl, 0.0);
  }

  float headlampSpotFactor(vec3 pos) {
    vec3 beamDir = normalize(uPlayerLightDir);
    vec3 toSurface = pos - uPlayerLightPos;
    float axialDist = dot(toSurface, beamDir);
    if (axialDist < 0.02) return 0.0;
    float cosAngle = dot(beamDir, normalize(toSurface));
    float cosOuter = uPlayerLightSpot.x;
    if (cosAngle < cosOuter) return 0.0;
    float edgeT = (cosAngle - cosOuter) / max(1.0 - cosOuter, 1e-4);
    float cone = smoothstep(0.0, 0.10, edgeT);
    float radialT = 1.0 - edgeT;
    float lens = 0.68 + 0.32 * pow(radialT, 1.12);
    float lampRadius = uPlayerLightSpot.y;
    float penumbra = smoothstep(
      cosOuter - lampRadius / max(axialDist, 0.08),
      cosOuter + lampRadius * 0.35 / max(axialDist, 0.08),
      cosAngle
    );
    float distAtt = 1.0 / (1.0 + 0.10 * axialDist + 0.012 * axialDist * axialDist);
    return cone * lens * penumbra * distAtt;
  }

  vec3 shadeInternal(vec3 ro, vec3 rd, Hit hit, float allowMainShadows, float allowPlayerShadows) {
    if (hit.emission > 0.001) {
      return hit.color * hit.emission;
    }

    vec3 pos = ro + rd * hit.t;
    float groundSurface = 1.0 - smoothstep(2.0, 12.0, abs(heightAboveGravityBody(pos)));

    float ambient = 0.0;
    if (uAmbientMethod > 1.5) {
      ambient = 0.04 + 0.20 * max(hit.normal.y, 0.0);
    } else if (uAmbientMethod > 0.5) {
      ambient = (uUseLabMaterials > 0.5) ? 0.10 : 0.18;
    }

    vec3 outCol = hit.color * ambient;

    if (uPlayerLightIntensity > 0.001) {
      vec3 pL = uPlayerLightPos - pos;
      vec3 pDir = pL / max(length(pL), 0.05);
      float pDiff = max(dot(hit.normal, pDir), 0.0);
      float pShadow = 1.0;
      if (allowPlayerShadows > 0.5 && pDiff > 0.0001) {
        pShadow = softShadow(pos, hit.normal, uPlayerLightPos, 0.8, 1.0);
      }
      float spot = headlampSpotFactor(pos);
      float pLight = pDiff * pShadow * spot * uPlayerLightIntensity * 2.4;
      outCol += hit.color * uPlayerLightColor * pLight;
    }

    vec3 sunDir = normalize(uSunDir);
    if (uEnableSun > 0.5 && uSunIntensity > 0.001) {
      float sunDiff = softSunDiffuse(dot(hit.normal, sunDir));
      if (sunDiff > 0.0001) {
        float sunShadow = (allowMainShadows > 0.5) ? directionalShadow(pos, hit.normal, sunDir, hit.isGravityBody) : 1.0;
        if (uEnableAtmosphere > 0.5 && hit.isGravityBody > 0.5 && hit.t > 500.0) {
          float cloudShadowView = smoothstep(5000.0, 50000.0, uCameraHeight);
          float cloudShadow = exp(-cloudOpticalDepth(pos + hit.normal * 8.0, sunDir, -1.0) * 0.00008);
          sunShadow *= mix(1.0, cloudShadow, cloudShadowView);
        }
        vec3 sunColor = (uEnableAtmosphere > 0.5) ? sunAtmosphereColor(pos) : vec3(1.0);
        outCol += hit.color * sunColor * sunDiff * sunShadow * uSunIntensity * 0.06;
      }
    }

    if (uLineLightCount > 0) {
      outCol += shadeLineLights(pos, hit.normal, hit.color, allowMainShadows);
    }

    if (hit.isGravityBody > 0.5 && uUseGroundTexture > 0.5) {
      float ndotl = dot(hit.normal, sunDir);
      float nightSide = 1.0 - smoothstep(-0.08, 0.12, ndotl);
      float deepNight = 1.0 - smoothstep(-0.26, 0.02, ndotl);
      outCol *= mix(1.0, 0.18, deepNight);
      vec3 cityLights = sampleNightTexture(hit.normal);
      float cityLuma = dot(cityLights, vec3(0.299, 0.587, 0.114));
      float cityMask = smoothstep(0.025, 0.22, cityLuma);
      float cityView = smoothstep(50000.0, 180000.0, uCameraHeight);
      vec3 cityEmission = cityLights * vec3(1.0, 0.78, 0.48) * cityMask * nightSide * cityView * 5.5;
      outCol += cityEmission;
    }

    return outCol;
  }

  vec3 shadeHit(vec3 ro, vec3 rd, Hit hit) {
    return shadeInternal(ro, rd, hit, 1.0, 1.0);
  }

  vec3 shadeHitApprox(vec3 ro, vec3 rd, Hit hit) {
    // Fast path for reflection-blur side samples.
    return shadeInternal(ro, rd, hit, 0.0, 0.0);
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createShadingGLSL });
})();
