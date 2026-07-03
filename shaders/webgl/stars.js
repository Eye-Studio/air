(function () {
  function createStarsGLSL() {
    return `
  float starHash(vec3 p) {
    return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
  }

  vec3 rotateY(vec3 v, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
  }

  vec3 getStarField(vec3 rd) {
    float lon = atan(rd.z, rd.x);
    float lat = asin(clamp(rd.y, -1.0, 1.0));
    vec2 uv = vec2(lon * 54.0, lat * 108.0);
    vec2 baseCell = floor(uv);
    vec2 f = fract(uv);
    vec3 stars = vec3(0.0);
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 cell = baseCell + vec2(float(x), float(y));
        float rnd = starHash(vec3(cell, 3.1));
        vec2 p = vec2(
          starHash(vec3(cell, 11.3)),
          starHash(vec3(cell, 27.7))
        );
        vec2 d = vec2(float(x), float(y)) + p - f;
        float small = step(0.976, rnd) * smoothstep(0.105, 0.0, length(d));
        float big = step(0.996, rnd) * smoothstep(0.205, 0.0, length(d));
        vec3 tint = mix(vec3(0.75, 0.86, 1.0), vec3(1.0, 0.78, 0.42), starHash(vec3(cell, 9.7)));
        stars += tint * (small * 0.72 + big * 1.95);
      }
    }
    return stars;
  }

  float sunVisibilityFromCamera(vec3 sunDir) {
    vec3 toBodyCenter = uBodyCenter - uCamPos;
    float distToBodyCenter = length(toBodyCenter);
    if (distToBodyCenter <= uGravityBodyRadius * 0.25) return 1.0;
    vec3 bodyDir = toBodyCenter / distToBodyCenter;
    float bodyAngularRadius = asin(clamp(uGravityBodyRadius / distToBodyCenter, 0.0, 0.9999));
    float sunBodyAngle = acos(clamp(dot(sunDir, bodyDir), -1.0, 1.0));
    float softSunRadius = max(uSunAngularRadius * 1.35, 0.001);
    return smoothstep(bodyAngularRadius - softSunRadius, bodyAngularRadius + softSunRadius, sunBodyAngle);
  }

  float sunVisibilityFromScene(vec3 sunDir) {
    float visibility = 1.0;
    for (int i = 0; i < MAX_BOXES; i++) {
      if (i >= uBoxCount) break;
      if (intersectBoxDistanceData(uCamPos, sunDir, uBoxCenter[i], uBoxAxisX[i], uBoxAxisY[i], uBoxAxisZ[i], uBoxHalfSize[i]) > 0.0) return 0.0;
    }
    float sunRadius = max(uSunAngularRadius, 0.0005);
    for (int i = 0; i < MAX_SPHERES; i++) {
      if (i >= uSphereCount) break;
      vec3 toSphere = uSphereCenter[i] - uCamPos;
      float dist = length(toSphere);
      float radius = uSphereRadius[i];
      if (dist <= radius * 1.02) continue;
      vec3 sphereDir = toSphere / dist;
      float facing = dot(sphereDir, sunDir);
      if (facing <= 0.0) continue;
      float sphereRadius = asin(clamp(radius / dist, 0.0, 0.999));
      float separation = acos(clamp(facing, -1.0, 1.0));
      float clear = smoothstep(sphereRadius - sunRadius, sphereRadius + sunRadius, separation);
      visibility *= clear;
    }
    return visibility;
  }

  float sunInCameraFrame(vec3 sunDir) {
    vec3 forward = normalize(uCamForward);
    vec3 right = normalize(uCamRight);
    vec3 up = normalize(uCamUp);
    float sunForward = dot(sunDir, forward);
    if (sunForward <= 0.0) return 0.0;
    float fovScale = tan(radians(uFov) * 0.5);
    vec2 sunUv = vec2(dot(sunDir, right), dot(sunDir, up)) / max(sunForward * fovScale, 0.001);
    float aspectHalf = 0.5 * uResolution.x / max(uResolution.y, 1.0);
    float diskPad = max(uSunAngularRadius / max(fovScale, 0.001), 0.002);
    float insideX = 1.0 - smoothstep(aspectHalf + diskPad, aspectHalf + diskPad * 3.0, abs(sunUv.x));
    float insideY = 1.0 - smoothstep(0.5 + diskPad, 0.5 + diskPad * 3.0, abs(sunUv.y));
    return insideX * insideY;
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createStarsGLSL });
})();
