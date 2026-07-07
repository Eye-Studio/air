(function () {
  function createLineLightsGLSL(maxLineLights) {
    return `
  const float LINE_LIGHT_MIN_DIAMETER_PX = 2.0;

  float lineLightMinPixelRadius(float dist) {
    float fovScale = tan(radians(uFov) * 0.5);
    return dist * fovScale * LINE_LIGHT_MIN_DIAMETER_PX / max(uResolution.y, 1.0) * 0.5;
  }

  vec2 intersectCapsuleRange(vec3 ro, vec3 rd, vec3 a, vec3 b, float r) {
    vec3 ba = b - a;
    vec3 oa = ro - a;
    float baba = dot(ba, ba);
    float bard = dot(ba, rd);
    float baoa = dot(ba, oa);
    float rdoa = dot(rd, oa);
    float oaoa = dot(oa, oa);
    float aa = baba - bard * bard;
    float bb = baba * rdoa - baoa * bard;
    float cc = baba * oaoa - baoa * baoa - r * r * baba;
    float h = bb * bb - aa * cc;
    if (h < 0.0) return vec2(-1.0);
    h = sqrt(h);
    float invAa = 1.0 / max(aa, 1.0e-8);
    return vec2((-bb - h) * invAa, (-bb + h) * invAa);
  }

  float intersectCapsule(vec3 ro, vec3 rd, vec3 a, vec3 b, float r) {
    vec3 ba = b - a;
    float baba = dot(ba, ba);
    if (baba < 1.0e-8) {
      float tS = intersectSphere(ro, rd, a, r);
      return (tS > 0.001) ? tS : -1.0;
    }

    float best = 1.0e20;
    vec2 range = intersectCapsuleRange(ro, rd, a, b, r);
    for (int i = 0; i < 2; i++) {
      float t = (i == 0) ? range.x : range.y;
      if (t < 0.001) continue;
      vec3 p = ro + rd * t;
      float u = dot(p - a, ba) / baba;
      if (u >= -0.001 && u <= 1.001) best = min(best, t);
    }

    float tA = intersectSphere(ro, rd, a, r);
    if (tA > 0.001) best = min(best, tA);
    float tB = intersectSphere(ro, rd, b, r);
    if (tB > 0.001) best = min(best, tB);

    return (best > 1.0e19) ? -1.0 : best;
  }

  vec3 capsuleNormal(vec3 pos, vec3 a, vec3 b, float r) {
    vec3 ba = b - a;
    float t = clamp(dot(pos - a, ba) / max(dot(ba, ba), 1.0e-8), 0.0, 1.0);
    vec3 closest = a + ba * t;
    vec3 n = pos - closest;
    float lenN = length(n);
    if (lenN < 1.0e-5) {
      return vec3(0.0, -1.0, 0.0);
    }
    return n / lenN;
  }

  bool traceLineLight(vec3 ro, vec3 rd, int index, out Hit hit) {
    if (index >= uLineLightCount) return false;
    vec3 a = uLineLightP0[index];
    vec3 b = uLineLightP1[index];
    float physicalRadius = uLineLightMeta[index].x;
    float emission = uLineLightMeta[index].y;
    float t = intersectCapsule(ro, rd, a, b, physicalRadius);
    if (t < 0.001) return false;
    vec3 pos = ro + rd * t;
    hit.t = t;
    hit.normal = capsuleNormal(pos, a, b, physicalRadius);
    hit.color = uLineLightColor[index];
    hit.reflectivity = 0.0;
    hit.roughness = 0.04;
    hit.emission = emission;
    hit.isGravityBody = 0.0;
    hit.isRing = 0.0;
    return true;
  }

  float intersectLineLightDistance(vec3 ro, vec3 rd, int index) {
    if (index >= uLineLightCount) return -1.0;
    vec3 a = uLineLightP0[index];
    vec3 b = uLineLightP1[index];
    float physicalRadius = uLineLightMeta[index].x;
    return intersectCapsule(ro, rd, a, b, physicalRadius);
  }
`;
  }

  function createLineLightShadingGLSL(maxLineLights) {
    return `
  vec3 closestPointOnLineSegment(vec3 p, vec3 a, vec3 b) {
    vec3 ab = b - a;
    float denom = dot(ab, ab);
    if (denom < 1.0e-8) return a;
    float t = clamp(dot(p - a, ab) / denom, 0.0, 1.0);
    return a + ab * t;
  }

  float lineLightSampleVisibility(vec3 pos, vec3 normal, vec3 lightPos) {
    if (uShadows < 0.5) return 1.0;

    vec3 toLight = lightPos - pos;
    float distToLight = length(toLight);
    if (distToLight <= 0.04) return 1.0;
    vec3 dir = toLight / distToLight;
    vec3 ro = shadowRayOrigin(pos, normal, dir);

    for (int i = 0; i < MAX_SPHERES; i++) {
      if (i >= uSphereCount) break;
      float tS = intersectSphere(ro, dir, uSphereCenterRadius[i].xyz, uSphereCenterRadius[i].w);
      if (tS > 0.015 && tS < distToLight - 0.02) return 0.0;
    }
    for (int b = 0; b < MAX_BOXES; b++) {
      if (b >= uBoxCount) break;
      if (uBoxAxisZReflectivity[b].w < 0.0) continue;
      vec3 boxNormal;
      float tB = intersectBoxData(ro, dir, uBoxCenter[b], uBoxAxisX[b], uBoxAxisY[b], uBoxAxisZ[b], uBoxHalfSize[b], boxNormal);
      if (tB > 0.015 && tB < distToLight - 0.02) return 0.0;
    }
    float tP = intersectGravityBody(ro, dir);
    if (tP > 0.015 && tP < distToLight - 0.02) return 0.0;
    return 1.0;
  }

  float sphereLineLightVisibilityAnalytic(vec3 pos, vec3 a, vec3 b) {
    vec3 ba = b - a;
    float segLen2 = max(dot(ba, ba), 1.0e-8);
    float visibility = 1.0;
    for (int i = 0; i < MAX_SPHERES; i++) {
      if (i >= uSphereCount) break;
      vec3 center = uSphereCenterRadius[i].xyz;
      float radius = uSphereCenterRadius[i].w;
      vec3 rel = center - pos;
      float t = clamp(dot(rel - (a - pos), ba) / segLen2, 0.0, 1.0);
      vec3 lp = a + ba * t;
      vec3 toLight = lp - pos;
      vec3 toSphere = center - pos;
      float lightDist = length(toLight);
      float sphereDist = length(toSphere);
      if (sphereDist <= radius * 1.01 || sphereDist >= lightDist) continue;
      float sep = length(cross(normalize(toLight), normalize(toSphere)));
      float angularRadius = radius / max(sphereDist, radius + 0.0001);
      float covered = 1.0 - smoothstep(angularRadius * 0.65, angularRadius * 1.35, sep);
      visibility *= (1.0 - clamp(covered, 0.0, 1.0));
    }
    return visibility;
  }

  vec3 lineLightIrradiance(vec3 pos, vec3 normal, vec3 a, vec3 b, vec3 lampCol, float physicalRadius, float allowShadows) {
    vec3 ba = b - a;
    float segLen = length(ba);
    if (segLen < 0.0001) return vec3(0.0);

    vec3 axis = ba / segLen;
    vec3 ap = a - pos;
    float x0 = dot(ap, axis);
    float x1 = x0 + segLen;
    vec3 perp = ap - axis * x0;
    float d = sqrt(max(dot(perp, perp), physicalRadius * physicalRadius));
    float integral = (atan(x1 / d) - atan(x0 / d)) / d;
    vec3 closest = closestPointOnLineSegment(pos, a, b);
    vec3 toClosest = closest - pos;
    float dist = length(toClosest);
    if (dist < 0.04) return vec3(0.0);
    float ndotl = max(dot(normal, toClosest / dist), 0.0);
    if (ndotl <= 0.0) return vec3(0.0);

    float visibility = 1.0;
    if (allowShadows > 0.5) {
      visibility = sphereLineLightVisibilityAnalytic(pos, a, b);
      vec3 q0 = a + ba * 0.18;
      vec3 q1 = a + ba * 0.50;
      vec3 q2 = a + ba * 0.82;
      visibility *= (
        lineLightSampleVisibility(pos, normal, q0) +
        lineLightSampleVisibility(pos, normal, q1) +
        lineLightSampleVisibility(pos, normal, q2)
      ) / 3.0;
    }

    return lampCol * ndotl * integral * visibility;
  }

  vec3 shadeLineLights(vec3 pos, vec3 normal, vec3 surfColor, float allowShadows) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < MAX_LINE_LIGHTS; i++) {
      if (i >= uLineLightCount) break;
      vec3 a = uLineLightP0[i];
      vec3 b = uLineLightP1[i];
      float physicalRadius = uLineLightMeta[i].x;
      float emission = uLineLightMeta[i].y;
      vec3 lampCol = uLineLightColor[i];
      vec3 irr = lineLightIrradiance(pos, normal, a, b, lampCol, physicalRadius, allowShadows);
      if (dot(irr, irr) < 0.000001) continue;
      float energy = emission * 1.15;
      sum += surfColor * irr * energy;
    }
    return sum;
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, {
    createLineLightsGLSL,
    createLineLightShadingGLSL,
  });
})();
