(function () {
  function createCloudsGLSL() {
    return `
  float cloudHash(vec3 p) {
    return fract(sin(dot(p, vec3(17.17, 113.91, 271.43))) * 43758.5453);
  }

  float cloudNoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = cloudHash(i + vec3(0.0, 0.0, 0.0));
    float n100 = cloudHash(i + vec3(1.0, 0.0, 0.0));
    float n010 = cloudHash(i + vec3(0.0, 1.0, 0.0));
    float n110 = cloudHash(i + vec3(1.0, 1.0, 0.0));
    float n001 = cloudHash(i + vec3(0.0, 0.0, 1.0));
    float n101 = cloudHash(i + vec3(1.0, 0.0, 1.0));
    float n011 = cloudHash(i + vec3(0.0, 1.0, 1.0));
    float n111 = cloudHash(i + vec3(1.0, 1.0, 1.0));
    float nx00 = mix(n000, n100, f.x);
    float nx10 = mix(n010, n110, f.x);
    float nx01 = mix(n001, n101, f.x);
    float nx11 = mix(n011, n111, f.x);
    float nxy0 = mix(nx00, nx10, f.y);
    float nxy1 = mix(nx01, nx11, f.y);
    return mix(nxy0, nxy1, f.z);
  }

  float cloudFbm(vec3 p) {
    float v = 0.0;
    float amp = 0.55;
    for (int i = 0; i < 3; i++) {
      v += cloudNoise(p) * amp;
      p = p * 2.03 + vec3(17.2, 9.4, 5.7);
      amp *= 0.52;
    }
    return v;
  }

  float cloudDensityAt(vec3 pos) {
    if (uCloudLayer.x < 0.5 || uCloudLayer.w <= 0.0001) return 0.0;
    vec3 up = normalize(pos - uBodyCenter);
    float h = heightAboveGravityBody(pos);
    float cloudBottom = uCloudLayer.y;
    float cloudTop = max(uCloudLayer.z, cloudBottom + 250.0);
    float heightMask = smoothstep(cloudBottom, cloudBottom + 1800.0, h) *
      (1.0 - smoothstep(cloudTop - 3200.0, cloudTop, h));
    if (heightMask <= 0.0) return 0.0;
    vec3 worldPos = pos + uRenderOrigin;
    vec3 wind = vec3(uTime * 0.0016, 0.0, -uTime * 0.0009);
    vec3 pLarge = up * 3.6 + wind;
    vec3 pDetail = worldPos * 0.00016 + wind * 5.0;
    float coverage = cloudFbm(pLarge);
    float detail = cloudFbm(pDetail);
    float cells = smoothstep(0.72, 0.90, coverage);
    float edge = smoothstep(0.50, 0.88, detail);
    float wisps = smoothstep(0.84, 0.96, cloudFbm(up * 8.0 + wind * 1.7));
    float body = cells * mix(0.52, 0.88, edge);
    return clamp((body + wisps * 0.025) * heightMask * uCloudLayer.w, 0.0, 1.0);
  }

  float cloudOpticalDepth(vec3 pos, vec3 dir, float maxDist) {
    if (uCloudLayer.x < 0.5 || uCloudLayer.w <= 0.0001) return 0.0;
    float cloudTop = max(uCloudLayer.z, uCloudLayer.y + 250.0);
    float outerRadius = uGravityBodyRadius + cloudTop;
    vec2 range = intersectGravityBodyShellRange(pos, dir, outerRadius);
    if (range.y <= 0.0) return 0.0;
    float pathStart = max(range.x, 0.0);
    float pathEnd = range.y;
    if (maxDist > 0.0) pathEnd = min(pathEnd, maxDist);
    float bodyHit = intersectGravityBody(pos + normalize(pos - uBodyCenter) * SURFACE_RAY_BIAS, dir);
    if (bodyHit > 0.0) pathEnd = min(pathEnd, bodyHit);
    float path = max(pathEnd - pathStart, 0.0);
    if (path <= 0.0) return 0.0;
    const int CLOUD_OD_SAMPLES = 1;
    float stepLen = path / float(CLOUD_OD_SAMPLES);
    float od = 0.0;
    for (int i = 0; i < CLOUD_OD_SAMPLES; i++) {
      float fi = (float(i) + 0.5) / float(CLOUD_OD_SAMPLES);
      od += cloudDensityAt(pos + dir * (pathStart + path * fi)) * stepLen;
    }
    return od;
  }

  vec4 integrateClouds(vec3 rd, float maxDist) {
    if (uEnableAtmosphere < 0.5) return vec4(0.0);
    if (uCloudLayer.x < 0.5 || uCloudLayer.w <= 0.0001) return vec4(0.0);
    float camHeight = max(heightAboveGravityBody(uCamPos), 0.0);
    float cloudBottom = uCloudLayer.y;
    float cloudTop = max(uCloudLayer.z, cloudBottom + 250.0);
    if (maxDist > 0.0 && camHeight < cloudBottom && maxDist < (cloudBottom - camHeight) * 0.75) {
      return vec4(0.0);
    }
    float outerRadius = uGravityBodyRadius + cloudTop;
    vec2 range = intersectGravityBodyShellRange(uCamPos, rd, outerRadius);
    if (range.y <= 0.0) return vec4(0.0);
    vec3 localUp = normalize(uCamPos - uBodyCenter);
    float pathStart = max(range.x, 0.0);
    float pathEnd = range.y;
    if (maxDist > 0.0) pathEnd = min(pathEnd, maxDist);
    float bodyHit = intersectGravityBody(uCamPos + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) pathEnd = min(pathEnd, bodyHit);
    float path = max(pathEnd - pathStart, 0.0);
    if (path <= 0.0001) return vec4(0.0);

    vec3 sunDir = normalize(uSunDir);
    const int CLOUD_VIEW_SAMPLES = 3;
    float stepLen = path / float(CLOUD_VIEW_SAMPLES);
    float trans = 1.0;
    vec3 scatter = vec3(0.0);
    for (int i = 0; i < CLOUD_VIEW_SAMPLES; i++) {
      float fi = (float(i) + 0.5) / float(CLOUD_VIEW_SAMPLES);
      vec3 samplePos = uCamPos + rd * (pathStart + path * fi);
      float density = cloudDensityAt(samplePos);
      if (density > 0.001) {
        vec3 up = normalize(samplePos - uBodyCenter);
        float sunOd = opticalDepthToSun(samplePos + up * 4.0, sunDir, uGravityBodyRadius + BODY_ATMOSPHERE_THICKNESS * uAtmosphereThickness, BODY_ATMOSPHERE_SCALE_HEIGHT);
        float sunVisible = sunOd < 0.0 ? 0.0 : 1.0;
        float sunTrans = sunVisible * exp(-cloudOpticalDepth(samplePos + up * 6.0, sunDir, -1.0) * 0.00008);
        float mu = clamp(dot(rd, sunDir), -1.0, 1.0);
        float forwardScatter = pow(max(mu, 0.0), 10.0) * 2.4 + 0.55;
        float dayLight = max(dot(up, sunDir), 0.0) * sunTrans;
        vec3 dayCol = vec3(1.0, 0.965, 0.90) * dayLight * forwardScatter * uSunIntensity * 0.40;
        vec3 ambientCol = vec3(0.62, 0.69, 0.76) * (0.45 + 0.55 * max(dot(up, sunDir), 0.0));
        vec3 cloudCol = mix(ambientCol * 0.70, ambientCol + dayCol, sunVisible);
        float sampleAlpha = 1.0 - exp(-density * stepLen * 0.000018);
        float daylightGuard = smoothstep(0.02, 0.18, max(dot(up, sunDir), 0.0) * sunVisible);
        cloudCol = max(cloudCol, vec3(0.42, 0.48, 0.55) * daylightGuard);
        sampleAlpha *= mix(0.42, 1.0, daylightGuard);
        scatter += trans * cloudCol * sampleAlpha;
        trans *= 1.0 - sampleAlpha;
        if (trans < 0.015) break;
      }
    }
    return vec4(scatter, 1.0 - trans);
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createCloudsGLSL });
})();
