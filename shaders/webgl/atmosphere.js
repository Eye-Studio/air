(function () {
  function createAtmosphereGLSL() {
    return `
  float atmosphereDensity(vec3 pos, float scaleHeight) {
    float h = max(heightAboveGravityBody(pos), 0.0);
    return exp(-h / scaleHeight);
  }

  float opticalDepthToSun(vec3 pos, vec3 sunDir, float atmosphereRadius, float scaleHeight) {
    float blocked = intersectGravityBody(pos + normalize(pos - uBodyCenter) * SURFACE_RAY_BIAS, sunDir);
    if (blocked > 0.0) return -1.0;
    vec2 range = intersectGravityBodyShellRange(pos, sunDir, atmosphereRadius);
    if (range.y <= 0.0) return 0.0;
    float rayLen = max(range.y, 0.0);
    const int SUN_OD_SAMPLES = 4;
    float stepLen = rayLen / float(SUN_OD_SAMPLES);
    float od = 0.0;
    for (int i = 0; i < SUN_OD_SAMPLES; i++) {
      float fi = (float(i) + 0.5) / float(SUN_OD_SAMPLES);
      vec3 samplePos = pos + sunDir * rayLen * fi;
      od += atmosphereDensity(samplePos, scaleHeight) * stepLen;
    }
    return od;
  }

  vec4 integrateAtmosphere(vec3 rd, float maxDist) {
    if (uEnableAtmosphere < 0.5) return vec4(0.0);
    vec3 sunDir = normalize(uSunDir);
    vec3 localUp = normalize(uCamPos - uBodyCenter);
    float atmosphereThickness = max(BODY_ATMOSPHERE_THICKNESS * uAtmosphereThickness, 0.1);
    float atmosphereRadius = uGravityBodyRadius + atmosphereThickness;
    float scaleHeight = BODY_ATMOSPHERE_SCALE_HEIGHT;
    vec2 range = intersectGravityBodyShellRange(uCamPos, rd, atmosphereRadius);
    float pathStart = max(range.x, 0.0);
    float pathEnd = range.y;
    if (maxDist > 0.0) pathEnd = min(pathEnd, maxDist);
    float bodyHit = intersectGravityBody(uCamPos + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) pathEnd = min(pathEnd, bodyHit);
    float path = max(pathEnd - pathStart, 0.0);
    if (path <= 0.0001) return vec4(0.0);

    vec3 betaR = vec3(5.802e-6, 13.558e-6, 33.100e-6) * uAtmosphereDensity;
    vec3 betaM = vec3(5.000e-6) * uAtmosphereDensity;
    float mu = clamp(dot(rd, sunDir), -1.0, 1.0);
    float phaseR = 0.0596831 * (1.0 + mu * mu);
    float g = 0.76;
    float phaseM = 0.0795775 * ((1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * mu, 0.001), 1.5));

    const int VIEW_SAMPLES = 12;
    float stepLen = path / float(VIEW_SAMPLES);
    vec3 transView = vec3(1.0);
    vec3 scatter = vec3(0.0);
    for (int i = 0; i < VIEW_SAMPLES; i++) {
      float fi = (float(i) + 0.5) / float(VIEW_SAMPLES);
      vec3 samplePos = uCamPos + rd * (pathStart + path * fi);
      float density = atmosphereDensity(samplePos, scaleHeight);
      float odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
      if (odSun >= 0.0) {
        vec3 transSun = exp(-(betaR + betaM * 0.35) * odSun);
        vec3 scatterCoeff = betaR * phaseR + betaM * phaseM;
        scatter += transView * transSun * scatterCoeff * density * stepLen * uSunIntensity * 2.20;
      }
      transView *= exp(-(betaR + betaM) * density * stepLen);
    }
    float alpha = 1.0 - clamp(dot(transView, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
    return vec4(scatter, alpha);
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createAtmosphereGLSL });
})();
