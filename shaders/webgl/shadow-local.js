(function () {
  function createShadowLocalGLSL() {
    return `
  bool sphereSilhouetteBlock(vec3 pos, vec3 lightDir, vec3 center, float radius) {
    vec3 toSphere = center - pos;
    float along = dot(toSphere, lightDir);
    if (along <= 0.0) return false;
    float perp2 = max(dot(toSphere, toSphere) - along * along, 0.0);
    float r = radius + 0.02;
    return perp2 <= r * r;
  }

  vec3 shadowRayOrigin(vec3 pos, vec3 normal, vec3 lightDir) {
    vec3 n = length(normal) > 0.25 ? normal : vec3(0.0, 1.0, 0.0);
    return pos + n * 0.035 + lightDir * 0.003;
  }

  float softShadow(vec3 pos, vec3 normal, vec3 lightPos, float lightRadius, float ignoreLightSphere) {
    if (uEnableShadows < 0.5) {
      return 1.0;
    }

    vec3 lightDir = normalize(lightPos - pos);
    vec3 ro = shadowRayOrigin(pos, normal, lightDir);

    if (uShadowMethod < 0.5) {
      float distToLight = length(lightPos - pos);
      vec3 dir = lightDir;
      float tMin = 1e20;
      for (int i = 0; i < MAX_SPHERES; i++) {
        if (i >= uSphereCount) break;
        if (ignoreLightSphere > 0.5) {
          float dLS = length(uSphereCenter[i] - lightPos);
          if (dLS <= uSphereRadius[i] * 1.05) continue;
        }
        float tS = intersectSphere(ro, dir, uSphereCenter[i], uSphereRadius[i]);
        if (tS > 0.015 && tS < distToLight - 0.02) {
          tMin = min(tMin, tS);
        }
      }
      for (int i = 0; i < MAX_BOXES; i++) {
        if (i >= uBoxCount) break;
        if (uBoxMaterial[i].x < 0.0) continue;
        vec3 boxNormal = vec3(0.0);
        float tB = intersectBoxData(ro, dir, uBoxCenter[i], uBoxAxisX[i], uBoxAxisY[i], uBoxAxisZ[i], uBoxHalfSize[i], boxNormal);
        if (tB > 0.015 && tB < distToLight - 0.02) {
          tMin = min(tMin, tB);
        }
      }
      float tP = intersectGravityBody(ro, dir);
      if (tP > 0.015 && tP < distToLight - 0.02) tMin = min(tMin, tP);

      return (tMin >= 1e19) ? 1.0 : 0.0;
    }

    if (uShadowMethod > 2.5) {
      float distToLight = length(lightPos - pos);
      float lightAngularRadius = lightRadius / max(distToLight, lightRadius + 0.0001);
      float visibility = 1.0;

      for (int i = 0; i < MAX_SPHERES; i++) {
        if (i >= uSphereCount) break;
        if (ignoreLightSphere > 0.5) {
          float dLS = length(uSphereCenter[i] - lightPos);
          if (dLS <= uSphereRadius[i] * 1.05) continue;
        }
        if (sphereSilhouetteBlock(pos, lightDir, uSphereCenter[i], uSphereRadius[i])) {
          return 0.0;
        }
        vec3 toSphere = uSphereCenter[i] - ro;
        float dist = length(toSphere);
        float radius = uSphereRadius[i];
        if (dist < radius * 0.85 || dist >= distToLight) continue;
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
        vec3 sampleRo = shadowRayOrigin(pos, normal, sampleDir);
        bool blocked = false;
        for (int si = 0; si < MAX_SPHERES; si++) {
          if (si >= uSphereCount) break;
          if (ignoreLightSphere > 0.5) {
            float dLS = length(uSphereCenter[si] - lightPos);
            if (dLS <= uSphereRadius[si] * 1.05) continue;
          }
          if (sphereSilhouetteBlock(pos, sampleDir, uSphereCenter[si], uSphereRadius[si])) {
            blocked = true;
            break;
          }
          float tS = intersectSphere(sampleRo, sampleDir, uSphereCenter[si], uSphereRadius[si]);
          if (tS > 0.015 && tS < sampleDist - 0.02) {
            blocked = true;
            break;
          }
        }
        if (!blocked) {
          for (int b = 0; b < MAX_BOXES; b++) {
            if (b >= uBoxCount) break;
            if (uBoxMaterial[b].x < 0.0) continue;
            vec3 boxNormal = vec3(0.0);
            float tB = intersectBoxData(sampleRo, sampleDir, uBoxCenter[b], uBoxAxisX[b], uBoxAxisY[b], uBoxAxisZ[b], uBoxHalfSize[b], boxNormal);
            if (tB > 0.015 && tB < sampleDist - 0.02) {
              blocked = true;
              break;
            }
          }
        }
        if (!blocked) {
          boxVisibility += 1.0;
        }
      }
      visibility *= boxVisibility / float(SAMPLES_MAX);
      if (visibility <= 0.001) return 0.0;

      float tP = intersectGravityBody(ro, lightDir);
      if (tP > 0.015 && tP < distToLight - 0.02) return 0.0;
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
    diskBasis(lightDir, diskRight, diskUp);

    for (int i = 0; i < SAMPLES_MAX; i++) {
      if (i >= sampleCount) break;
      vec2 d;
      d = normalize(disk[i]) * sqrt(length(disk[i]));
      vec3 lp = lightPos + (diskRight * d.x + diskUp * d.y) * lightRadius;

      vec3 L = lp - pos;
      float distToLight = length(L);
      vec3 dir = L / distToLight;

      vec3 sampleRo = shadowRayOrigin(pos, normal, dir);
      float tMin = 1e20;

      for (int i2 = 0; i2 < MAX_SPHERES; i2++) {
        if (i2 >= uSphereCount) break;
        if (ignoreLightSphere > 0.5) {
          float dLS = length(uSphereCenter[i2] - lightPos);
          if (dLS <= uSphereRadius[i2] * 1.05) continue;
        }
        if (sphereSilhouetteBlock(pos, dir, uSphereCenter[i2], uSphereRadius[i2])) {
          tMin = 0.0;
          break;
        }
        float tS = intersectSphere(sampleRo, dir, uSphereCenter[i2], uSphereRadius[i2]);
        if (tS > 0.015 && tS < distToLight - 0.02) {
          tMin = min(tMin, tS);
        }
      }
      for (int b = 0; b < MAX_BOXES; b++) {
        if (b >= uBoxCount) break;
        if (uBoxMaterial[b].x < 0.0) continue;
        vec3 boxNormal = vec3(0.0);
        float tB = intersectBoxData(sampleRo, dir, uBoxCenter[b], uBoxAxisX[b], uBoxAxisY[b], uBoxAxisZ[b], uBoxHalfSize[b], boxNormal);
        if (tB > 0.015 && tB < distToLight - 0.02) {
          tMin = min(tMin, tB);
        }
      }

      float tP = intersectGravityBody(sampleRo, dir);
      if (tP > 0.015 && tP < distToLight - 0.02) tMin = min(tMin, tP);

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
