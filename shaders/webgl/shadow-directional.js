(function () {
  function createShadowDirectionalGLSL() {
    return `
  bool directionalSphereBlock(vec3 pos, vec3 lightDir, vec3 center, float radius) {
    vec3 toSphere = center - pos;
    float along = dot(toSphere, lightDir);
    if (along <= 0.0) return false;
    float perp2 = max(dot(toSphere, toSphere) - along * along, 0.0);
    float r = radius + 0.01;
    return perp2 <= r * r;
  }

  bool characterShadowBlocks(vec3 ro, vec3 dir) {
    if (uCharacterShadowRadius <= 0.0) return false;
    float tS = intersectSphere(ro, dir, uCharacterShadowCenter, uCharacterShadowRadius);
    return tS > 0.0;
  }

  float directionalShadow(vec3 pos, vec3 normal, vec3 lightDir, float receiverIsGravityBody) {
    if (uEnableShadows < 0.5) {
      return 1.0;
    }

    vec3 ro = pos + normal * 0.025 + lightDir * 0.002;
    if (uShadowMethod < 0.5) {
      for (int b = 0; b < MAX_BOXES; b++) {
        if (b >= uBoxCount) break;
        vec3 boxNormal = vec3(0.0);
        float tB = intersectBoxData(ro, lightDir, uBoxCenter[b], uBoxAxisX[b], uBoxAxisY[b], uBoxAxisZ[b], uBoxHalfSize[b], boxNormal);
        if (tB > 0.0) return 0.0;
      }
      for (int i = 0; i < MAX_SPHERES; i++) {
        if (i >= uSphereCount) break;
        if (receiverIsGravityBody > 0.5) {
          if (directionalSphereBlock(pos, lightDir, uSphereCenter[i], uSphereRadius[i])) return 0.0;
        } else {
          float tS = intersectSphere(ro, lightDir, uSphereCenter[i], uSphereRadius[i]);
          if (tS > 0.0) return 0.0;
        }
      }
      if (receiverIsGravityBody < 0.5) {
        float tP = intersectGravityBody(ro, lightDir);
        if (tP > 0.0) return 0.0;
      }
      if (characterShadowBlocks(ro, lightDir)) return 0.0;
      return 1.0;
    }
    if (uShadowMethod < 2.5) {
      float visibility = 0.0;
      const int SAMPLES_MAX = 12;
      vec2 disk[SAMPLES_MAX];
      disk[0] = vec2(-0.326, -0.406); disk[1] = vec2(-0.840, -0.074); disk[2] = vec2(-0.696, 0.457); disk[3] = vec2(-0.203, 0.621);
      disk[4] = vec2(0.962, -0.195);  disk[5] = vec2(0.473, -0.480);  disk[6] = vec2(0.519, 0.767);  disk[7] = vec2(0.185, -0.893);
      disk[8] = vec2(0.507, 0.064);   disk[9] = vec2(0.896, 0.412);   disk[10] = vec2(-0.322, -0.933); disk[11] = vec2(-0.792, -0.598);
      int sampleCount = 10;
      float sunRadius = max(uSunAngularRadius, 0.00001);
      vec3 diskRight;
      vec3 diskUp;
      diskBasis(lightDir, diskRight, diskUp);
      for (int i = 0; i < SAMPLES_MAX; i++) {
        if (i >= sampleCount) break;
        vec2 d;
        d = normalize(disk[i]) * sqrt(length(disk[i]));
        vec3 dir = normalize(lightDir + (diskRight * d.x + diskUp * d.y) * sunRadius);
        vec3 sro = pos + normal * 0.025 + dir * 0.002;
        float tMin = 1e20;
        for (int si = 0; si < MAX_SPHERES; si++) {
          if (si >= uSphereCount) break;
          if (receiverIsGravityBody > 0.5) {
            if (directionalSphereBlock(pos, dir, uSphereCenter[si], uSphereRadius[si])) {
              tMin = 0.0;
            }
          } else {
            float tS = intersectSphere(sro, dir, uSphereCenter[si], uSphereRadius[si]);
            if (tS > 0.0) tMin = min(tMin, tS);
          }
        }
        for (int b = 0; b < MAX_BOXES; b++) {
          if (b >= uBoxCount) break;
          vec3 boxNormal = vec3(0.0);
          float tB = intersectBoxData(sro, dir, uBoxCenter[b], uBoxAxisX[b], uBoxAxisY[b], uBoxAxisZ[b], uBoxHalfSize[b], boxNormal);
          if (tB > 0.015) tMin = min(tMin, tB);
        }
        if (receiverIsGravityBody < 0.5) {
          float tP = intersectGravityBody(sro, dir);
          if (tP > 0.0) tMin = min(tMin, tP);
        }
        if (tMin >= 1e19 && characterShadowBlocks(sro, dir)) tMin = 0.0;
        if (tMin >= 1e19) visibility += 1.0;
      }
      return visibility / float(sampleCount);
    }
    float sunRadius = max(uSunAngularRadius, 0.00001);
    float visibility = 1.0;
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
      vec3 dir = normalize(lightDir + (diskRight * d.x + diskUp * d.y) * sunRadius);
      vec3 sampleRo = pos + normal * 0.025 + dir * 0.002;
      bool blocked = false;
      for (int b = 0; b < MAX_BOXES; b++) {
        if (b >= uBoxCount) break;
        vec3 boxNormal = vec3(0.0);
        float tB = intersectBoxData(sampleRo, dir, uBoxCenter[b], uBoxAxisX[b], uBoxAxisY[b], uBoxAxisZ[b], uBoxHalfSize[b], boxNormal);
        if (tB > 0.015) {
          blocked = true;
          break;
        }
      }
      if (!blocked) boxVisibility += 1.0;
    }
    visibility *= boxVisibility / float(SAMPLES_MAX);
    if (visibility <= 0.001) return 0.0;
    for (int i = 0; i < MAX_SPHERES; i++) {
      if (i >= uSphereCount) break;
      vec3 toSphere = uSphereCenter[i] - ro;
      float dist = length(toSphere);
      float radius = uSphereRadius[i];
      if (dist <= radius * 1.001) continue;
      vec3 sphereDir = toSphere / dist;
      float forward = dot(sphereDir, lightDir);
      if (forward <= 0.0) continue;
      float blockerRadius = radius / max(dist, radius + 0.0001);
      float separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
      float inner = abs(blockerRadius - sunRadius);
      float outer = blockerRadius + sunRadius;
      float covered = 1.0 - smoothstep(inner, outer, separation);
      visibility *= 1.0 - clamp(covered, 0.0, 1.0);
      if (visibility <= 0.001) return 0.0;
    }
    if (uCharacterShadowRadius > 0.0) {
      vec3 toChar = uCharacterShadowCenter - ro;
      float dist = length(toChar);
      float radius = uCharacterShadowRadius;
      if (dist > radius * 1.001) {
        vec3 charDir = toChar / dist;
        float forward = dot(charDir, lightDir);
        if (forward > 0.0) {
          float blockerRadius = radius / max(dist, radius + 0.0001);
          float separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
          float inner = abs(blockerRadius - sunRadius);
          float outer = blockerRadius + sunRadius;
          float covered = 1.0 - smoothstep(inner, outer, separation);
          visibility *= 1.0 - clamp(covered, 0.0, 1.0);
        }
      }
    }
    return clamp(visibility, 0.0, 1.0);
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createShadowDirectionalGLSL });
})();
