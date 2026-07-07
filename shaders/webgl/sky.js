(function () {
  function createSkyGLSL() {
    return `
  vec3 getSkyColorInternal(vec3 rd, float allowClouds) {
    vec3 sunDir = normalize(uSunDir);
    vec3 localUp = normalize(uCamPos - uBodyCenter);
    float bodyBlockRay = intersectGravityBody(uCamPos + localUp * SURFACE_RAY_BIAS, rd);
    float skyVisible = bodyBlockRay > 0.0 ? 0.0 : 1.0;
    float sunMuSigned = dot(rd, sunDir);
    float sunVisible = sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir) * skyVisible;
    float cameraSunFade = 1.0 - sunVisible * 0.55;
    vec3 stars = getStarField(rotateY(rd, uSkyRotation)) * skyVisible * cameraSunFade;
    float atmosphereThicknessForGlow = max(BODY_ATMOSPHERE_THICKNESS * uAtmosphereThickness, 0.1);
    float camHeight = max(heightAboveGravityBody(uCamPos), 0.0);
    float cameraInAtmosphere = (uEnableAtmosphere > 0.5) ? (1.0 - smoothstep(atmosphereThicknessForGlow * 0.85, atmosphereThicknessForGlow * 1.25, camHeight)) : 0.0;
    float atmosphereRadiusForSun = uGravityBodyRadius + atmosphereThicknessForGlow;
    float scaleHeightForSun = BODY_ATMOSPHERE_SCALE_HEIGHT;
    vec3 sunViewTransmittance = vec3(1.0);
    if (uEnableAtmosphere > 0.5) {
      float sunViewOd = opticalDepthToSun(uCamPos + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);
      vec3 betaR = vec3(5.802e-6, 13.558e-6, 33.100e-6) * uAtmosphereDensity;
      vec3 betaM = vec3(5.000e-6) * uAtmosphereDensity;
      sunViewTransmittance = (sunViewOd < 0.0) ? vec3(0.0) : exp(-(betaR + betaM * 0.35) * sunViewOd);
    }
    float sunViewLuma = dot(sunViewTransmittance, vec3(0.299, 0.587, 0.114));
    float disk = 0.0;
    if (uEnableSun > 0.5 && sunVisible > 0.001) {
      float c0 = cos(max(uSunAngularRadius * 2.0, 0.001));
      float c1 = cos(max(uSunAngularRadius, 0.0005));
      disk = smoothstep(c0, c1, sunMuSigned) * sunVisible;
    }
    float sunAngle = acos(clamp(sunMuSigned, -1.0, 1.0));
    float sunAir = 1.0 / max(dot(sunDir, localUp) + 0.12, 0.08);
    float airGlowAttenuation = 1.0 / (1.0 + uAtmosphereDensity * uAtmosphereThickness * sunAir * 0.85);
    float apertureGlow = clamp(0.40 + uAperture * 2.20, 0.40, 1.35);
    float glowSetting = clamp(0.28 + uGlowStrength * 1.45, 0.28, 1.45);
    float frameGlow = sunInCameraFrame(sunDir);
    float visibilityGlow = pow(clamp(sunVisible * frameGlow, 0.0, 1.0), 0.90);
    float glareRadius = max(uSunAngularRadius * mix(18.0, 56.0, apertureGlow), 0.032);
    float core = exp(-pow(sunAngle / max(glareRadius * 0.50, 0.001), 2.0)) * 3.20;
    float veil = exp(-pow(sunAngle / max(glareRadius * 1.25, 0.001), 1.45)) * 1.10;
    float skirt = exp(-pow(sunAngle / max(glareRadius * 3.20, 0.001), 1.14)) * 0.18;
    float sunGlare = (core + veil + skirt) * visibilityGlow * apertureGlow * glowSetting * airGlowAttenuation * sunViewLuma;
    vec3 rawSunDisk = sunViewTransmittance * (disk * 12.0 + sunGlare) * uSunIntensity;
    if (uEnableAtmosphere < 0.5) return stars + rawSunDisk + orbitalRingSkyGlow(rd, uCamPos);
    vec4 atmosphere = integrateAtmosphere(rd, -1.0);
    vec3 sunDisk = sunViewTransmittance * (disk * 12.0 + sunGlare) * uSunIntensity;
    vec3 sky = stars * (1.0 - atmosphere.a) + atmosphere.rgb + sunDisk;
    if (allowClouds > 0.5) {
      vec4 clouds = integrateClouds(rd, -1.0);
      sky = sky * (1.0 - clouds.a) + clouds.rgb;
    }
    sky += orbitalRingSkyGlow(rd, uCamPos);
    return sky;
  }

  vec3 getSkyColor(vec3 rd) {
    return getSkyColorInternal(rd, 0.0);
  }

  vec3 getPrimarySkyColor(vec3 rd) {
    return getSkyColorInternal(rd, 1.0);
  }

  vec4 atmosphereVolumeToSurface(vec3 rd, float maxDist) {
    return integrateAtmosphere(rd, maxDist);
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createSkyGLSL });
})();
