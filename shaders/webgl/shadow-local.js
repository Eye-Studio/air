(function () {
  function createShadowLocalGLSL() {
    return `
  float softShadow(vec3 pos, vec3 lightPos, float lightRadius, float ignoreLightSphere) {
    if (uEnableShadows < 0.5) {
      return 1.0;
    }

    if (uShadowMethod < 0.5) {
      vec3 L = lightPos - pos;
      float distToLight = length(L);
      vec3 dir = L / distToLight;
      vec3 ro = pos + dir * 0.02;
      vec3 rd = dir;

      float tMin = 1e20;
      for (int i = 0; i < MAX_SPHERES; i++) {
        if (i >= uSphereCount) break;
        if (ignoreLightSphere > 0.5) {
          float dLS = length(uSphereCenter[i] - lightPos);
          if (dLS <= uSphereRadius[i] * 1.05) continue;
        }
        float tS = intersectSphere(ro, rd, uSphereCenter[i], uSphereRadius[i]);
        if (tS > 0.0 && tS < distToLight) {
          tMin = min(tMin, tS);
        }
      }
      for (int i = 0; i < MAX_BOXES; i++) {
        if (i >= uBoxCount) break;
        vec3 boxNormal = vec3(0.0);
        float tB = intersectBoxData(ro, rd, uBoxCenter[i], uBoxAxisX[i], uBoxAxisY[i], uBoxAxisZ[i], uBoxHalfSize[i], boxNormal);
        if (tB > 0.0 && tB < distToLight) {
          tMin = min(tMin, tB);
        }
      }
      float tP = intersectGravityBody(ro, rd);
      if (tP > 0.0 && tP < distToLight) tMin = min(tMin, tP);

      return (tMin >= 1e19) ? 1.0 : 0.0;
    }

    if (uShadowMethod > 2.5) {
      vec3 L = lightPos - pos;
      float distToLight = length(L);
      vec3 lightDir = L / distToLight;
      vec3 ro = pos + lightDir * 0.02;
      float lightAngularRadius = lightRadius / max(distToLight, lightRadius + 0.0001);
      float visibility = 1.0;

      for (int i = 0; i < MAX_SPHERES; i++) {
        if (i >= uSphereCount) break;
        if (ignoreLightSphere > 0.5) {
          float dLS = length(uSphereCenter[i] - lightPos);
          if (dLS <= uSphereRadius[i] * 1.05) continue;
        }
        vec3 toSphere = uSphereCenter[i] - ro;
        float dist = length(toSphere);
        float radius = uSphereRadius[i];
        if (dist <= radius * 1.001 || dist >= distToLight) continue;
        vec3 sphereDir = toSphere / dist;
        float forward = dot(sphereDir, lightDir);
        if (forward <= 0.0) continue;
        float blockerRadius = radius / max(dist, radius + 0.0001);
        float separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
        float inner = abs(blockerRadius - lightAngularRadius);
        float outer = blockerRadius + lightAngularRadius;
        float covered = 1.0 - smoothstep(inner, outer, separation);
        visibility *= 1.0 - clamp(covered, 0.0, 1.0);
        if (visibility <= 0.001) return 0.0;
      }
      float boxVisibility = 0.0;
      const int SAMPLES_MAX = 12;
      vec2 disk[SAMPLES_MAX];
      disk[0] = vec2(-0.326, -0.406); disk[1] = vec2(-0.840, -0.074); disk[2] = vec2(-0.696, 0.457); disk[3] = vec2(-0.203, 0.621);
      disk[4] = vec2(0.962, -0.195);  disk[5] = vec2(0.473, -0.480);  disk[6] = vec2(0.519, 0.767);  disk[7] = vec2(0.185, -0.893);
      disk[8] = vec2(0.507, 0.064);   disk[9] = vec2(0.896, 0.412);   disk[10] = vec2(-0.322, -0.933); disk[11] = vec2(-0.792, -0.598);
      vec3 diskRight;
      vec3 diskUp;
      diskBasis(lightDir, diskRight, diskUp);
      for (int s = 0; s < SAMPLES_MAX; s++) {
        vec2 d = normalize(disk[s]) * sqrt(length(disk[s]));
        vec3 lp = lightPos + (diskRight * d.x + diskUp * d.y) * lightRadius;
        vec3 sampleL = lp - pos;
        float sampleDist = length(sampleL);
        vec3 sampleDir = sampleL / sampleDist;
        vec3 sampleRo = pos + sampleDir * 0.02;
        bool blocked = false;
        for (int b = 0; b < MAX_BOXES; b++) {
          if (b >= uBoxCount) break;
          vec3 boxNormal = vec3(0.0);
          float tB = intersectBoxData(sampleRo, sampleDir, uBoxCenter[b], uBoxAxisX[b], uBoxAxisY[b], uBoxAxisZ[b], uBoxHalfSize[b], boxNormal);
          if (tB > 0.015 && tB < sampleDist) {
            blocked = true;
            break;
          }
        }
        if (!blocked) boxVisibility += 1.0;
      }
      visibility *= boxVisibility / float(SAMPLES_MAX);
      if (visibility <= 0.001) return 0.0;

      float tP = intersectGravityBody(ro, lightDir);
      if (tP > 0.0 && tP < distToLight) return 0.0;
      return clamp(visibility, 0.0, 1.0);
    }

    float visibility = 0.0;
    const int SAMPLES_MAX = 12;
    vec2 disk[SAMPLES_MAX];
    disk[0] = vec2(-0.326, -0.406); disk[1] = vec2(-0.840, -0.074); disk[2] = vec2(-0.696, 0.457); disk[3] = vec2(-0.203, 0.621);
    disk[4] = vec2(0.962, -0.195);  disk[5] = vec2(0.473, -0.480);  disk[6] = vec2(0.519, 0.767);  disk[7] = vec2(0.185, -0.893);
    disk[8] = vec2(0.507, 0.064);   disk[9] = vec2(0.896, 0.412);   disk[10] = vec2(-0.322, -0.933); disk[11] = vec2(-0.792, -0.598);

    int sampleCount = 10;
    if (uShadowMethod > 2.5) sampleCount = 12;
    float baseDist = length(lightPos - pos);
    if (baseDist > 12.0) sampleCount = imax(4, sampleCount - 2);
    if (baseDist > 20.0) sampleCount = imax(4, sampleCount - 1);
    vec3 diskRight;
    vec3 diskUp;
    diskBasis(normalize(lightPos - pos), diskRight, diskUp);

    for (int i = 0; i < SAMPLES_MAX; i++) {
      if (i >= sampleCount) break;
      vec2 d;
      d = normalize(disk[i]) * sqrt(length(disk[i]));
      vec3 lp = lightPos + (diskRight * d.x + diskUp * d.y) * lightRadius;

      vec3 L = lp - pos;
      float distToLight = length(L);
      vec3 dir = L / distToLight;

      vec3 ro = pos + dir * 0.02;
      vec3 rd = dir;

      float tMin = 1e20;

      for (int i2 = 0; i2 < MAX_SPHERES; i2++) {
        if (i2 >= uSphereCount) break;
        if (ignoreLightSphere > 0.5) {
          float dLS = length(uSphereCenter[i2] - lightPos);
          if (dLS <= uSphereRadius[i2] * 1.05) continue;
        }
        float tS = intersectSphere(ro, rd, uSphereCenter[i2], uSphereRadius[i2]);
        if (tS > 0.0 && tS < distToLight) {
          tMin = min(tMin, tS);
        }
      }
      for (int b = 0; b < MAX_BOXES; b++) {
        if (b >= uBoxCount) break;
        vec3 boxNormal = vec3(0.0);
        float tB = intersectBoxData(ro, rd, uBoxCenter[b], uBoxAxisX[b], uBoxAxisY[b], uBoxAxisZ[b], uBoxHalfSize[b], boxNormal);
        if (tB > 0.015 && tB < distToLight) {
          tMin = min(tMin, tB);
        }
      }

      float tP = intersectGravityBody(ro, rd);
      if (tP > 0.0 && tP < distToLight) tMin = min(tMin, tP);

      if (tMin >= 1e19) {
        visibility += 1.0;
      }
    }

    return visibility / float(sampleCount);
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createShadowLocalGLSL });
})();
