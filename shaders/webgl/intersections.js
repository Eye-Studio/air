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

  // Robust planet hit from orbit (camera-relative shell loses Earth under the ring).
  float intersectGravityBodyDirect(vec3 ro, vec3 rd) {
    if (uGravityBodyRadius < 0.5) return -1.0;
    vec3 oc = ro - uBodyCenter;
    float rad = uGravityBodyRadius;
    float b = dot(oc, rd);
    float hCam = length(oc) - rad;
    float c = hCam * (2.0 * rad + hCam);
    if (hCam > 200.0) {
      float disc = b * b - c;
      if (disc < 0.0) return -1.0;
      float s = sqrt(disc);
      float t = -b - s;
      if (t < 0.05) t = -b + s;
      return t > 0.05 ? t : -1.0;
    }
    return -2.0;
  }

  float intersectGravityBody(vec3 ro, vec3 rd) {
    if (uGravityBodyRadius < 0.5) return -1.0;
    float direct = intersectGravityBodyDirect(ro, rd);
    if (direct > 0.0) return direct;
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
    if (uGravityBodyRadius < 0.5) return pos.y;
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

  float orbitalRingMajorRadius() {
    return max(uGravityBodyRadius * 1.04, uGravityBodyRadius + orbitalRingTubeRadius() * 1.05);
  }

  float orbitalRingTubeRadius() {
    return 500000.0;
  }

  const float ORBITAL_TUBE_MAX_RANGE = 50000000.0;
  const float ORBITAL_HOOP_SPACING = 1000.0;
  const float ORBITAL_HOOP_MAX_DIST = 1000000.0;
  const float ORBITAL_HOOP_WIDTH = 2.0;

  float hoopArcDistance(float arc) {
    float spacing = ORBITAL_HOOP_SPACING;
    float a = arc - floor(arc / spacing) * spacing;
    return min(a, spacing - a);
  }

  const float HOOP_GLOW_EXPAND_START = 3000.0;
  const float HOOP_GLOW_EXPAND_FULL = 80000.0;
  const float HOOP_IMPOSTOR_MIN_DIST = 2000.0;

  float hoopPhysicalSigma() {
    return ORBITAL_HOOP_WIDTH * 0.22;
  }

  float hoopPixelArcSigma(float viewDist) {
    float physical = hoopPhysicalSigma();
    if (viewDist < HOOP_GLOW_EXPAND_START) return physical;
    float pixelAng = tan(radians(uFov) * 0.5) * 2.0 / max(uResolution.y, 1.0);
    float arcPerPixel = orbitalRingMajorRadius() * pixelAng;
    if (physical >= arcPerPixel * 2.0) return physical;
    float need = (arcPerPixel * 2.0) / max(physical, 1e-6);
    float expand = smoothstep(HOOP_GLOW_EXPAND_START, HOOP_GLOW_EXPAND_FULL, viewDist);
    return physical * mix(1.0, need, expand);
  }

  float hoopDotMaskWorld(float arc, float viewDist) {
    float arcDist = hoopArcDistance(arc);
    float sigma = hoopPixelArcSigma(viewDist);
    return exp(-(arcDist * arcDist) / (sigma * sigma));
  }

  float orbitalRingSpin() {
    return 0.0;
  }

  float distToOrbitalCenterline(vec3 rel) {
    float R = orbitalRingMajorRadius();
    float xz = length(rel.xz);
    if (xz < 1.0) return abs(R);
    vec3 nearest = vec3(rel.x * R / xz, 0.0, rel.z * R / xz);
    return length(rel - nearest);
  }

  bool insideOrbitalTube(vec3 rel) {
    return distToOrbitalCenterline(rel) < orbitalRingTubeRadius() * 0.92;
  }

  float orbitalHoopWorldArc(vec3 posWorld) {
    vec3 p = posWorld - uBodyCenter;
    float theta = atan(p.z, p.x) - orbitalRingSpin();
    return theta * orbitalRingMajorRadius();
  }

  float hoopImpostorWeight(float viewDist) {
    return smoothstep(HOOP_IMPOSTOR_MIN_DIST, HOOP_GLOW_EXPAND_START, viewDist);
  }

  float hoopImpostorBoost(float viewDist) {
    float physical = hoopPhysicalSigma();
    if (hoopPixelArcSigma(viewDist) <= physical * 1.05) return 1.0;
    return mix(1.0, 5.0, smoothstep(HOOP_GLOW_EXPAND_START, HOOP_GLOW_EXPAND_FULL, viewDist));
  }

  // Point on hoop rib — cross-section circle in plane perpendicular to orbit tangent.
  vec3 hoopRingPoint(float phi, float alpha) {
    float R = orbitalRingMajorRadius();
    float ra = orbitalRingTubeRadius() * 0.9;
    vec3 radial = vec3(cos(phi), 0.0, sin(phi));
    vec3 cl = uBodyCenter + radial * R;
    return cl + radial * (-ra * cos(alpha)) + vec3(0.0, ra * sin(alpha), 0.0);
  }

  float nearestHoopArc(float arc) {
    return floor(arc / ORBITAL_HOOP_SPACING + 0.5) * ORBITAL_HOOP_SPACING;
  }

  // Glow only on the rib circle, not the whole cross-section at that arc.
  float hoopRibMask3D(vec3 posWorld, float viewDist) {
    float arc = orbitalHoopWorldArc(posWorld);
    float arcDist = hoopArcDistance(arc);
    float planeSigma = ORBITAL_HOOP_WIDTH * 0.45;
    float planeMask = exp(-(arcDist * arcDist) / (planeSigma * planeSigma));
    if (planeMask < 0.01) return 0.0;

    float R = orbitalRingMajorRadius();
    float ra = orbitalRingTubeRadius() * 0.9;
    float phiHoop = nearestHoopArc(arc) / R;
    vec3 hoopRadial = vec3(cos(phiHoop), 0.0, sin(phiHoop));
    vec3 hoopCenter = uBodyCenter + hoopRadial * R;
    vec3 toPt = posWorld - hoopCenter;
    float inPlaneRadial = dot(toPt, hoopRadial);
    float inPlaneY = toPt.y;
    float ringDist = abs(length(vec2(inPlaneRadial, inPlaneY)) - ra);
    float sigma = hoopPhysicalSigma();
    if (viewDist > HOOP_GLOW_EXPAND_START) {
      sigma = max(sigma, hoopPixelArcSigma(viewDist) * 0.35);
    }
    float ringMask = exp(-(ringDist * ringDist) / (sigma * sigma));
    return planeMask * ringMask;
  }

  float sampleHoopRingRay(vec3 rd, vec3 camPos, float phi) {
    float ra = orbitalRingTubeRadius() * 0.9;
    float best = 0.0;
    for (int j = 0; j < 16; j++) {
      float alpha = float(j) / 16.0 * 6.2831853;
      vec3 hoopPt = hoopRingPoint(phi, alpha);
      float dist = length(hoopPt - camPos);
      if (dist < 0.5 || dist > ORBITAL_HOOP_MAX_DIST) continue;
      vec3 dir = (hoopPt - camPos) / dist;
      float align = dot(rd, dir);
      float angErr = acos(clamp(align, -1.0, 1.0));
      float angHit = atan(ra / max(dist, 1.0));
      if (angErr > angHit * 2.4) continue;
      float gate = exp(-(angErr * angErr) / (angHit * angHit * 0.07 + 1e-8));
      float fade = 1.0 - smoothstep(ORBITAL_HOOP_MAX_DIST * 0.96, ORBITAL_HOOP_MAX_DIST, dist);
      float boost = (dist > HOOP_GLOW_EXPAND_START) ? hoopImpostorBoost(dist) : 1.0;
      best = max(best, gate * fade * boost);
    }
    return best;
  }

  float hoopRayContribution(vec3 rd, vec3 camPos, vec3 hoopPt, float arc, float dist) {
    if (dist < 1.0) return 0.0;
    vec3 dir = (hoopPt - camPos) / dist;
    float align = dot(rd, dir);
    float angErr = acos(clamp(align, -1.0, 1.0));
    float angHit = atan(orbitalRingTubeRadius() / max(dist, 1.0));
    if (angErr > angHit * 1.8) return 0.0;
    float gate = exp(-(angErr * angErr) / (angHit * angHit * 0.1 + 1e-8));
    float fade = 1.0 - smoothstep(ORBITAL_HOOP_MAX_DIST * 0.96, ORBITAL_HOOP_MAX_DIST, dist);
    float boost = (dist > HOOP_GLOW_EXPAND_START) ? hoopImpostorBoost(dist) : 1.0;
    return gate * fade * boost;
  }

  // Walk along orbital arc; one max per ring, not sum of all points.
  float sampleCurvedHoopImpostor(vec3 rd, vec3 camPos, float camTheta) {
    float R = orbitalRingMajorRadius();
    float glow = 0.0;
    for (int n = 1; n <= 50; n++) {
      float dArc = float(n) * ORBITAL_HOOP_SPACING;
      float phiFwd = camTheta + dArc / R;
      float phiBack = camTheta - dArc / R;
      glow += sampleHoopRingRay(rd, camPos, phiFwd);
      glow += sampleHoopRingRay(rd, camPos, phiBack);
    }
    return min(glow, 3.5);
  }

  vec3 orbitalTubeHoopGlow(vec3 hitWorld, vec3 camPos, vec3 nor) {
    float hitDist = length(hitWorld - camPos);
    float hoop = hoopRibMask3D(hitWorld, hitDist);
    if (hoop < 0.02) return vec3(0.0);
    float lod = 1.0 - smoothstep(ORBITAL_HOOP_MAX_DIST * 0.98, ORBITAL_HOOP_MAX_DIST, hitDist);
    float boost = (hitDist > HOOP_GLOW_EXPAND_START) ? hoopImpostorBoost(hitDist) : 1.0;
    return vec3(0.55, 0.90, 1.0) * hoop * lod * boost * 1.6;
  }

  vec3 orbitalRingSkyGlow(vec3 rd, vec3 camPos) {
    vec3 ro = camPos - uBodyCenter;
    float R = orbitalRingMajorRadius();
    float camTheta = orbitalHoopWorldArc(camPos) / R;

    if (insideOrbitalTube(ro)) {
      float glow = sampleCurvedHoopImpostor(rd, camPos, camTheta);
      if (glow < 0.02) return vec3(0.0);
      return vec3(0.55, 0.90, 1.0) * glow * 1.2;
    }

    float tBody = intersectGravityBody(camPos, rd);
    float glow = 0.0;
    for (int i = 0; i < 48; i++) {
      float phi = (float(i) + 0.5) / 48.0 * 6.2831853;
      glow += sampleHoopRingRay(rd, camPos, phi);
    }
    if (glow < 0.02) return vec3(0.0);
    return vec3(0.55, 0.90, 1.0) * min(glow, 3.0) * 1.0;
  }

  float unwrapOrbitalTheta(float theta, float thetaRef) {
    return thetaRef + atan(sin(theta - thetaRef), cos(theta - thetaRef));
  }

  float orbitalTubeWorldArc(vec3 posWorld, float thetaRef) {
    vec3 p = posWorld - uBodyCenter;
    float theta = unwrapOrbitalTheta(atan(p.z, p.x) - orbitalRingSpin(), thetaRef);
    return theta * orbitalRingMajorRadius();
  }

  // Ring-local cross-section; thetaRef avoids atan jumps that segment the torus.
  vec2 orbitalTubeCross(vec3 posWorld, float thetaRef, out vec3 radial, out vec3 tangent, out vec3 centerline) {
    vec3 p = posWorld - uBodyCenter;
    float theta = unwrapOrbitalTheta(atan(p.z, p.x) - orbitalRingSpin(), thetaRef);
    float R = orbitalRingMajorRadius();
    radial = vec3(cos(theta), 0.0, sin(theta));
    tangent = vec3(-sin(theta), 0.0, cos(theta));
    centerline = uBodyCenter + radial * R;
    vec3 rel = posWorld - centerline;
    return vec2(dot(rel, radial), rel.y);
  }

  float orbitalTubeThetaRef(vec3 posWorld) {
    vec3 p = posWorld - uBodyCenter;
    return atan(p.z, p.x) - orbitalRingSpin();
  }

  float sdOrbitalTube(vec3 posWorld) {
    vec3 rel = posWorld - uBodyCenter;
    vec2 q = vec2(length(rel.xz) - orbitalRingMajorRadius(), rel.y);
    return length(q) - orbitalRingTubeRadius();
  }

  // Torus major circle in XZ plane (Y up). Map to IQ's XY-plane torus frame.
  vec3 orbitalTorusPos(vec3 rel) {
    return vec3(rel.x, rel.z, rel.y);
  }

  vec3 orbitalTorusDir(vec3 dir) {
    return vec3(dir.x, dir.z, dir.y);
  }

  vec3 orbitalTorusToWorld(vec3 p) {
    return vec3(p.x, p.z, p.y);
  }

  // https://iquilezles.org/articles/intersectors/
  float torIntersect(vec3 ro, vec3 rd, vec2 tor) {
    float po = 1.0;
    float Ra2 = tor.x * tor.x;
    float ra2 = tor.y * tor.y;
    float m = dot(ro, ro);
    float n = dot(ro, rd);
    float k = (m + Ra2 - ra2) / 2.0;
    float k3 = n;
    float k2 = n * n - Ra2 * dot(rd.xy, rd.xy) + k;
    float k1 = n * k - Ra2 * dot(rd.xy, ro.xy);
    float k0 = k * k - Ra2 * dot(ro.xy, ro.xy);
    if (abs(k3 * (k3 * k3 - k2) + k1) < 0.01) {
      po = -1.0;
      float tmp = k1;
      k1 = k3;
      k3 = tmp;
      k0 = 1.0 / k0;
      k1 = k1 * k0;
      k2 = k2 * k0;
      k3 = k3 * k0;
    }
    float c2 = k2 * 2.0 - 3.0 * k3 * k3;
    float c1 = k3 * (k3 * k3 - k2) + k1;
    float c0 = k3 * (k3 * (c2 + 2.0 * k2) - 8.0 * k1) + 4.0 * k0;
    c2 /= 3.0;
    c1 *= 2.0;
    c0 /= 3.0;
    float Q = c2 * c2 + c0;
    float R = c2 * c2 * c2 - 3.0 * c2 * c0 + c1 * c1;
    float h = R * R - Q * Q * Q;
    if (h >= 0.0) {
      h = sqrt(h);
      float v = sign(R + h) * pow(abs(R + h), 1.0 / 3.0);
      float u = sign(R - h) * pow(abs(R - h), 1.0 / 3.0);
      vec2 s = vec2((v + u) + 4.0 * c2, (v - u) * sqrt(3.0));
      float y = sqrt(0.5 * (length(s) + s.x));
      float x = 0.5 * s.y / y;
      float r = 2.0 * c1 / (x * x + y * y);
      float t1 = x - r - k3;
      t1 = (po < 0.0) ? 2.0 / t1 : t1;
      float t2 = -x - r - k3;
      t2 = (po < 0.0) ? 2.0 / t2 : t2;
      float t = 1e20;
      if (t1 > 0.0) t = t1;
      if (t2 > 0.0) t = min(t, t2);
      return t;
    }
    float sQ = sqrt(Q);
    float w = sQ * cos(acos(-R / (sQ * Q)) / 3.0);
    float d2 = -(w + c2);
    if (d2 < 0.0) return -1.0;
    float d1 = sqrt(d2);
    float h1 = sqrt(w - 2.0 * c2 + c1 / d1);
    float h2 = sqrt(w - 2.0 * c2 - c1 / d1);
    float t1 = -d1 - h1 - k3;
    t1 = (po < 0.0) ? 2.0 / t1 : t1;
    float t2 = -d1 + h1 - k3;
    t2 = (po < 0.0) ? 2.0 / t2 : t2;
    float t3 = d1 - h2 - k3;
    t3 = (po < 0.0) ? 2.0 / t3 : t3;
    float t4 = d1 + h2 - k3;
    t4 = (po < 0.0) ? 2.0 / t4 : t4;
    float t = 1e20;
    if (t1 > 0.0) t = t1;
    if (t2 > 0.0) t = min(t, t2);
    if (t3 > 0.0) t = min(t, t3);
    if (t4 > 0.0) t = min(t, t4);
    return (t > 1e19) ? -1.0 : t;
  }

  vec3 torNormal(vec3 pos, vec2 tor) {
    return normalize(pos * (dot(pos, pos) - tor.y * tor.y - tor.x * tor.x * vec3(1.0, 1.0, -1.0)));
  }

  float intersectOrbitalTorus(vec3 ro, vec3 rd) {
    vec3 oc = ro - uBodyCenter;
    // Intersect in km — float32 loses precision at ~6e6 m.
    const float TORUS_UNIT = 0.001;
    vec3 roT = orbitalTorusPos(oc) * TORUS_UNIT;
    vec3 rdT = orbitalTorusDir(rd);
    vec2 tor = vec2(orbitalRingMajorRadius(), orbitalRingTubeRadius()) * TORUS_UNIT;
    float t = torIntersect(roT, rdT, tor);
    if (t < 0.05 || t > ORBITAL_TUBE_MAX_RANGE) return -1.0;
    float sd = abs(sdOrbitalTube(ro + rd * t));
    if (sd > orbitalRingTubeRadius() * 0.15) return -1.0;
    return t;
  }

  vec3 orbitalTubeNormalAt(vec3 hitWorld, vec3 rd) {
    vec3 rel = hitWorld - uBodyCenter;
    const float TORUS_UNIT = 0.001;
    vec3 p = orbitalTorusPos(rel) * TORUS_UNIT;
    vec2 tor = vec2(orbitalRingMajorRadius(), orbitalRingTubeRadius()) * TORUS_UNIT;
    vec3 nor = orbitalTorusToWorld(torNormal(p, tor));
    if (dot(nor, rd) > 0.0) nor = -nor;
    return nor;
  }

  float intersectOrbitalTube(vec3 ro, vec3 rd) {
    return intersectOrbitalTorus(ro, rd);
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createIntersectionsGLSL });
})();
