(function () {
  function createIntersectionsGLSL() {
    return `
  float intersectSphere(vec3 ro, vec3 rd, vec3 center, float radius) {
    vec3 oc = ro - center;
    float a = dot(rd, rd);
    float b = 2.0 * dot(oc, rd);
    float c = dot(oc, oc) - radius * radius;
    float disc = b*b - 4.0*a*c;
    if (disc < 0.0) return -1.0;
    float s = sqrt(disc);
    float t1 = (-b - s) / (2.0 * a);
    float t2 = (-b + s) / (2.0 * a);
    float t = t1;
    if (t < 0.0) t = t2;
    if (t < 0.0) return -1.0;
    return t;
  }

  vec2 intersectSphereRange(vec3 ro, vec3 rd, vec3 center, float radius) {
    vec3 oc = ro - center;
    float a = dot(rd, rd);
    float b = 2.0 * dot(oc, rd);
    float c = dot(oc, oc) - radius * radius;
    float disc = b*b - 4.0*a*c;
    if (disc < 0.0) return vec2(-1.0);
    float s = sqrt(disc);
    return vec2((-b - s) / (2.0 * a), (-b + s) / (2.0 * a));
  }

  vec2 intersectGravityBodyShellRange(vec3 ro, vec3 rd, float radius) {
    vec3 ref = uCamPos - uBodyCenter;
    float refDist = uGravityBodyRadius + uCameraHeight;
    vec3 up = ref / refDist;
    vec3 rel = ro - uCamPos;
    vec3 oc = up * refDist + rel;
    float h = uCameraHeight + (uGravityBodyRadius - radius);
    float c = h * (2.0 * radius + h) + 2.0 * refDist * dot(rel, up) + dot(rel, rel);
    float b = dot(oc, rd);
    float disc = b * b - c;
    if (disc < 0.0) return vec2(-1.0);
    float s = sqrt(disc);
    return vec2(-b - s, -b + s);
  }

  float intersectGravityBody(vec3 ro, vec3 rd) {
    vec3 localUp = normalize(uCamPos - uBodyCenter);
    vec3 rel = ro - uCamPos;
    float roHeight = uCameraHeight + dot(rel, localUp) + dot(rel, rel) / (2.0 * uGravityBodyRadius);
    if (roHeight > -0.5 && roHeight < 50.0 && dot(rd, localUp) > 0.0001) {
      return -1.0;
    }
    vec2 range = intersectGravityBodyShellRange(ro, rd, uGravityBodyRadius);
    float t = range.x;
    if (t < 0.0) t = range.y;
    return t > 0.01 ? t : -1.0;
  }

  float intersectBoxDistanceData(vec3 ro, vec3 rd, vec3 c, vec3 axIn, vec3 ayIn, vec3 azIn, vec3 h) {
    vec3 ax = normalize(axIn);
    vec3 ay = normalize(ayIn);
    vec3 az = normalize(azIn);
    vec3 p = ro - c;
    vec3 lo = vec3(dot(p, ax), dot(p, ay), dot(p, az));
    vec3 ld = vec3(dot(rd, ax), dot(rd, ay), dot(rd, az));
    float tMin = -1.0e20;
    float tMax = 1.0e20;
    for (int axis = 0; axis < 3; axis++) {
      float o = axis == 0 ? lo.x : (axis == 1 ? lo.y : lo.z);
      float d = axis == 0 ? ld.x : (axis == 1 ? ld.y : ld.z);
      float he = axis == 0 ? h.x : (axis == 1 ? h.y : h.z);
      if (abs(d) < 1.0e-5) {
        if (abs(o) > he) return -1.0;
      } else {
        float t1 = (-he - o) / d;
        float t2 = ( he - o) / d;
        if (t1 > t2) {
          float tmp = t1; t1 = t2; t2 = tmp;
        }
        tMin = max(tMin, t1);
        tMax = min(tMax, t2);
        if (tMin > tMax) return -1.0;
      }
    }
    float t = tMin > 0.001 ? tMin : tMax;
    return t > 0.001 ? t : -1.0;
  }

  float heightAboveGravityBody(vec3 pos) {
    vec3 ref = uCamPos - uBodyCenter;
    float refDist = uGravityBodyRadius + uCameraHeight;
    vec3 up = ref / refDist;
    vec3 rel = pos - uCamPos;
    float h = uCameraHeight;
    float c = h * (2.0 * uGravityBodyRadius + h) + 2.0 * refDist * dot(rel, up) + dot(rel, rel);
    return c / (2.0 * uGravityBodyRadius);
  }

  float intersectPlane(vec3 ro, vec3 rd, vec3 n, float d) {
    float denom = dot(rd, n);
    if (abs(denom) < 1e-4) return -1.0;
    float t = -(dot(ro, n) + d) / denom;
    return t > 0.0 ? t : -1.0;
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createIntersectionsGLSL });
})();
