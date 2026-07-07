(function () {
  function createRayIntersectionsWGSL() {
    return `
fn intersectSphere(ro: vec3f, rd: vec3f, center: vec3f, radius: f32) -> f32 {
  let oc = ro - center;
  let a = dot(rd, rd);
  let b = 2.0 * dot(oc, rd);
  let c = dot(oc, oc) - radius * radius;
  let disc = b * b - 4.0 * a * c;
  if (disc < 0.0) { return -1.0; }
  let s = sqrt(disc);
  var t = (-b - s) / (2.0 * a);
  if (t < 0.0) { t = (-b + s) / (2.0 * a); }
  if (t < 0.0) { return -1.0; }
  return t;
}

fn intersectSphereRange(ro: vec3f, rd: vec3f, center: vec3f, radius: f32) -> vec2f {
  let oc = ro - center;
  let a = dot(rd, rd);
  let b = 2.0 * dot(oc, rd);
  let c = dot(oc, oc) - radius * radius;
  let disc = b * b - 4.0 * a * c;
  if (disc < 0.0) { return vec2f(-1.0); }
  let s = sqrt(disc);
  return vec2f((-b - s) / (2.0 * a), (-b + s) / (2.0 * a));
}

fn hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453123);
}

fn intersectGravityBodyShellRange(ro: vec3f, rd: vec3f, radius: f32) -> vec2f {
  let cameraToCenter = uCamPos() - uBodyCenter();
  let refDist = uGravityBodyRadius() + uCameraHeight();
  let up = cameraToCenter / refDist;
  let rel = ro - uCamPos();
  let oc = up * refDist + rel;
  let h = uCameraHeight() + (uGravityBodyRadius() - radius);
  let c = h * (2.0 * radius + h) + 2.0 * refDist * dot(rel, up) + dot(rel, rel);
  let b = dot(oc, rd);
  let disc = b * b - c;
  if (disc < 0.0) {
    return vec2f(-1.0);
  }
  let s = sqrt(disc);
  return vec2f(-b - s, -b + s);
}

fn intersectGravityBodyDirect(ro: vec3f, rd: vec3f) -> f32 {
  if (uGravityBodyRadius() < 0.5) { return -1.0; }
  let oc = ro - uBodyCenter();
  let rad = uGravityBodyRadius();
  let b = dot(oc, rd);
  let hCam = length(oc) - rad;
  let c = hCam * (2.0 * rad + hCam);
  if (hCam > 200.0) {
    let disc = b * b - c;
    if (disc < 0.0) { return -1.0; }
    let s = sqrt(disc);
    var t = -b - s;
    if (t < 0.05) { t = -b + s; }
    if (t > 0.05) { return t; }
    return -1.0;
  }
  return -2.0;
}

fn intersectGravityBody(ro: vec3f, rd: vec3f) -> f32 {
  if (uGravityBodyRadius() < 0.5) { return -1.0; }
  let direct = intersectGravityBodyDirect(ro, rd);
  if (direct > 0.0) {
    return direct;
  }
  let localUp = normalize(uCamPos() - uBodyCenter());
  let rel = ro - uCamPos();
  let roHeight = uCameraHeight() + dot(rel, localUp) + dot(rel, rel) / (2.0 * uGravityBodyRadius());
  if (roHeight > -0.5 && roHeight < 50.0 && dot(rd, localUp) > 0.0001) {
    return -1.0;
  }
  let range = intersectGravityBodyShellRange(ro, rd, uGravityBodyRadius());
  var t = range.x;
  if (t < 0.0) {
    t = range.y;
  }
  if (t > 0.01) {
    return t;
  }
  return -1.0;
}

fn intersectBoxDistance(ro: vec3f, rd: vec3f, b: BoxPrim) -> f32 {
  let c = b.centerHalfX.xyz;
  let ax = normalize(b.axisXHalfY.xyz);
  let ay = normalize(b.axisYHalfZ.xyz);
  let az = normalize(b.axisZReflectivity.xyz);
  let h = vec3f(b.centerHalfX.w, b.axisXHalfY.w, b.axisYHalfZ.w);
  let p = ro - c;
  let lo = vec3f(dot(p, ax), dot(p, ay), dot(p, az));
  let ld = vec3f(dot(rd, ax), dot(rd, ay), dot(rd, az));
  var tMin = -1.0e20;
  var tMax = 1.0e20;
  for (var axis = 0; axis < 3; axis = axis + 1) {
    let o = select(select(lo.z, lo.y, axis == 1), lo.x, axis == 0);
    let d = select(select(ld.z, ld.y, axis == 1), ld.x, axis == 0);
    let he = select(select(h.z, h.y, axis == 1), h.x, axis == 0);
    if (abs(d) < 1.0e-5) {
      if (abs(o) > he) { return -1.0; }
    } else {
      var t1 = (-he - o) / d;
      var t2 = ( he - o) / d;
      if (t1 > t2) {
        let tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tMin = max(tMin, t1);
      tMax = min(tMax, t2);
      if (tMin > tMax) { return -1.0; }
    }
  }
  let t = select(tMax, tMin, tMin > 0.001);
  return select(-1.0, t, t > 0.001);
}

fn heightAboveGravityBody(pos: vec3f) -> f32 {
  if (uGravityBodyRadius() < 0.5) { return pos.y; }
  let cameraToCenter = uCamPos() - uBodyCenter();
  let refDist = uGravityBodyRadius() + uCameraHeight();
  let up = cameraToCenter / refDist;
  let rel = pos - uCamPos();
  let h = uCameraHeight();
  let c = h * (2.0 * uGravityBodyRadius() + h) + 2.0 * refDist * dot(rel, up) + dot(rel, rel);
  return c / (2.0 * uGravityBodyRadius());
}

fn intersectPlane(ro: vec3f, rd: vec3f, n: vec3f, d: f32) -> f32 {
  let denom = dot(rd, n);
  if (abs(denom) < 0.0001) { return -1.0; }
  let t = -(dot(ro, n) + d) / denom;
  if (t > 0.0) { return t; }
  return -1.0;
}

fn orbitalRingMajorRadius() -> f32 {
  return max(uGravityBodyRadius() * 1.04, uGravityBodyRadius() + orbitalRingTubeRadius() * 1.05);
}

fn orbitalRingTubeRadius() -> f32 {
  return 500000.0;
}

const ORBITAL_TUBE_MAX_RANGE: f32 = 50000000.0;
const ORBITAL_HOOP_SPACING: f32 = 1000.0;
const ORBITAL_HOOP_MAX_DIST: f32 = 1000000.0;
const ORBITAL_HOOP_WIDTH: f32 = 2.0;

struct OrbitalTubeFrame {
  cross: vec2f,
  radial: vec3f,
  tangent: vec3f,
  centerline: vec3f,
}

fn unwrapOrbitalTheta(theta: f32, thetaRef: f32) -> f32 {
  return thetaRef + atan2(sin(theta - thetaRef), cos(theta - thetaRef));
}

fn orbitalRingSpin() -> f32 {
  return 0.0;
}

fn orbitalTubeThetaRef(posWorld: vec3f) -> f32 {
  let p = posWorld - uBodyCenter();
  return atan2(p.z, p.x) - orbitalRingSpin();
}

fn orbitalTubeWorldArc(posWorld: vec3f, thetaRef: f32) -> f32 {
  let p = posWorld - uBodyCenter();
  let theta = unwrapOrbitalTheta(atan2(p.z, p.x) - orbitalRingSpin(), thetaRef);
  return theta * orbitalRingMajorRadius();
}

fn hoopArcDistance(arc: f32) -> f32 {
  let spacing = ORBITAL_HOOP_SPACING;
  let a = arc - floor(arc / spacing) * spacing;
  return min(a, spacing - a);
}

const HOOP_GLOW_EXPAND_START: f32 = 3000.0;
const HOOP_GLOW_EXPAND_FULL: f32 = 80000.0;
const HOOP_IMPOSTOR_MIN_DIST: f32 = 2000.0;

fn hoopPhysicalSigma() -> f32 {
  return ORBITAL_HOOP_WIDTH * 0.22;
}

fn hoopPixelArcSigma(viewDist: f32) -> f32 {
  let physical = hoopPhysicalSigma();
  if (viewDist < HOOP_GLOW_EXPAND_START) {
    return physical;
  }
  let pixelAng = tan(radians(uFov()) * 0.5) * 2.0 / max(uResolution().y, 1.0);
  let arcPerPixel = orbitalRingMajorRadius() * pixelAng;
  if (physical >= arcPerPixel * 2.0) {
    return physical;
  }
  let need = (arcPerPixel * 2.0) / max(physical, 1e-6);
  let expand = smoothstep(HOOP_GLOW_EXPAND_START, HOOP_GLOW_EXPAND_FULL, viewDist);
  return physical * mix(1.0, need, expand);
}

fn hoopDotMaskWorldArc(arc: f32, viewDist: f32) -> f32 {
  let arcDist = hoopArcDistance(arc);
  let sigma = hoopPixelArcSigma(viewDist);
  return exp(-(arcDist * arcDist) / (sigma * sigma));
}

fn orbitalHoopWorldArc(posWorld: vec3f) -> f32 {
  let p = posWorld - uBodyCenter();
  let theta = atan2(p.z, p.x) - orbitalRingSpin();
  return theta * orbitalRingMajorRadius();
}

fn distToOrbitalCenterline(rel: vec3f) -> f32 {
  let R = orbitalRingMajorRadius();
  let xz = length(rel.xz);
  if (xz < 1.0) {
    return abs(R);
  }
  let nearest = vec3f(rel.x * R / xz, 0.0, rel.z * R / xz);
  return length(rel - nearest);
}

fn insideOrbitalTube(rel: vec3f) -> bool {
  return distToOrbitalCenterline(rel) < orbitalRingTubeRadius() * 0.92;
}

fn hoopImpostorWeight(viewDist: f32) -> f32 {
  return smoothstep(HOOP_IMPOSTOR_MIN_DIST, HOOP_GLOW_EXPAND_START, viewDist);
}

fn hoopImpostorBoost(viewDist: f32) -> f32 {
  let physical = hoopPhysicalSigma();
  if (hoopPixelArcSigma(viewDist) <= physical * 1.05) {
    return 1.0;
  }
  return mix(1.0, 5.0, smoothstep(HOOP_GLOW_EXPAND_START, HOOP_GLOW_EXPAND_FULL, viewDist));
}

fn hoopRingPoint(phi: f32, alpha: f32) -> vec3f {
  let R = orbitalRingMajorRadius();
  let ra = orbitalRingTubeRadius() * 0.9;
  let radial = vec3f(cos(phi), 0.0, sin(phi));
  let cl = uBodyCenter() + radial * R;
  return cl + radial * (-ra * cos(alpha)) + vec3f(0.0, ra * sin(alpha), 0.0);
}

fn nearestHoopArc(arc: f32) -> f32 {
  return floor(arc / ORBITAL_HOOP_SPACING + 0.5) * ORBITAL_HOOP_SPACING;
}

fn hoopRibMask3D(posWorld: vec3f, viewDist: f32) -> f32 {
  let arc = orbitalHoopWorldArc(posWorld);
  let arcDist = hoopArcDistance(arc);
  let planeSigma = ORBITAL_HOOP_WIDTH * 0.45;
  let planeMask = exp(-(arcDist * arcDist) / (planeSigma * planeSigma));
  if (planeMask < 0.01) {
    return 0.0;
  }
  let R = orbitalRingMajorRadius();
  let ra = orbitalRingTubeRadius() * 0.9;
  let phiHoop = nearestHoopArc(arc) / R;
  let hoopRadial = vec3f(cos(phiHoop), 0.0, sin(phiHoop));
  let hoopCenter = uBodyCenter() + hoopRadial * R;
  let toPt = posWorld - hoopCenter;
  let inPlaneRadial = dot(toPt, hoopRadial);
  let inPlaneY = toPt.y;
  let ringDist = abs(length(vec2f(inPlaneRadial, inPlaneY)) - ra);
  var sigma = hoopPhysicalSigma();
  if (viewDist > HOOP_GLOW_EXPAND_START) {
    sigma = max(sigma, hoopPixelArcSigma(viewDist) * 0.35);
  }
  let ringMask = exp(-(ringDist * ringDist) / (sigma * sigma));
  return planeMask * ringMask;
}

fn sampleHoopRingRay(rd: vec3f, camPos: vec3f, phi: f32) -> f32 {
  let ra = orbitalRingTubeRadius() * 0.9;
  var best = 0.0;
  for (var j = 0; j < 16; j = j + 1) {
    let alpha = f32(j) / 16.0 * 6.2831853;
    let hoopPt = hoopRingPoint(phi, alpha);
    let dist = length(hoopPt - camPos);
    if (dist < 0.5 || dist > ORBITAL_HOOP_MAX_DIST) {
      continue;
    }
    let dir = (hoopPt - camPos) / dist;
    let align = dot(rd, dir);
    let angErr = acos(clamp(align, -1.0, 1.0));
    let angHit = atan(ra / max(dist, 1.0));
    if (angErr > angHit * 2.4) {
      continue;
    }
    let gate = exp(-(angErr * angErr) / (angHit * angHit * 0.07 + 1e-8));
    let fade = 1.0 - smoothstep(ORBITAL_HOOP_MAX_DIST * 0.96, ORBITAL_HOOP_MAX_DIST, dist);
    let boost = select(1.0, hoopImpostorBoost(dist), dist > HOOP_GLOW_EXPAND_START);
    best = max(best, gate * fade * boost);
  }
  return best;
}

fn hoopRayContribution(rd: vec3f, camPos: vec3f, hoopPt: vec3f, arc: f32, dist: f32) -> f32 {
  if (dist < 1.0) {
    return 0.0;
  }
  let dir = (hoopPt - camPos) / dist;
  let align = dot(rd, dir);
  let angErr = acos(clamp(align, -1.0, 1.0));
  let angHit = atan(orbitalRingTubeRadius() / max(dist, 1.0));
  if (angErr > angHit * 1.8) {
    return 0.0;
  }
  let gate = exp(-(angErr * angErr) / (angHit * angHit * 0.1 + 1e-8));
  let fade = 1.0 - smoothstep(ORBITAL_HOOP_MAX_DIST * 0.96, ORBITAL_HOOP_MAX_DIST, dist);
  let boost = select(1.0, hoopImpostorBoost(dist), dist > HOOP_GLOW_EXPAND_START);
  return gate * fade * boost;
}

fn sampleCurvedHoopImpostor(rd: vec3f, camPos: vec3f, camTheta: f32) -> f32 {
  let R = orbitalRingMajorRadius();
  var glow = 0.0;
  for (var n = 1; n <= 50; n = n + 1) {
    let dArc = f32(n) * ORBITAL_HOOP_SPACING;
    let phiFwd = camTheta + dArc / R;
    let phiBack = camTheta - dArc / R;
    glow = glow + sampleHoopRingRay(rd, camPos, phiFwd);
    glow = glow + sampleHoopRingRay(rd, camPos, phiBack);
  }
  return min(glow, 3.5);
}

fn orbitalTubeHoopGlow(hitWorld: vec3f, camPos: vec3f, nor: vec3f) -> vec3f {
  let hitDist = length(hitWorld - camPos);
  let hoop = hoopRibMask3D(hitWorld, hitDist);
  if (hoop < 0.02) {
    return vec3f(0.0);
  }
  let lod = 1.0 - smoothstep(ORBITAL_HOOP_MAX_DIST * 0.98, ORBITAL_HOOP_MAX_DIST, hitDist);
  let boost = select(1.0, hoopImpostorBoost(hitDist), hitDist > HOOP_GLOW_EXPAND_START);
  return vec3f(0.55, 0.90, 1.0) * hoop * lod * boost * 1.6;
}

fn orbitalRingSkyGlow(rd: vec3f, camPos: vec3f) -> vec3f {
  let ro = camPos - uBodyCenter();
  let R = orbitalRingMajorRadius();
  let camTheta = orbitalHoopWorldArc(camPos) / R;

  if (insideOrbitalTube(ro)) {
    let glow = sampleCurvedHoopImpostor(rd, camPos, camTheta);
    if (glow < 0.02) {
      return vec3f(0.0);
    }
    return vec3f(0.55, 0.90, 1.0) * glow * 1.2;
  }

  var glow = 0.0;
  for (var i = 0; i < 48; i = i + 1) {
    let phi = (f32(i) + 0.5) / 48.0 * 6.2831853;
    glow = glow + sampleHoopRingRay(rd, camPos, phi);
  }
  if (glow < 0.02) {
    return vec3f(0.0);
  }
  return vec3f(0.55, 0.90, 1.0) * min(glow, 3.0) * 1.0;
}

fn orbitalTubeFrameAtRef(posWorld: vec3f, thetaRef: f32) -> OrbitalTubeFrame {
  let p = posWorld - uBodyCenter();
  let theta = unwrapOrbitalTheta(atan2(p.z, p.x) - orbitalRingSpin(), thetaRef);
  let R = orbitalRingMajorRadius();
  let radial = vec3f(cos(theta), 0.0, sin(theta));
  let tangent = vec3f(-sin(theta), 0.0, cos(theta));
  let centerline = uBodyCenter() + radial * R;
  let rel = posWorld - centerline;
  return OrbitalTubeFrame(vec2f(dot(rel, radial), rel.y), radial, tangent, centerline);
}

fn orbitalTubeFrameAt(posWorld: vec3f) -> OrbitalTubeFrame {
  return orbitalTubeFrameAtRef(posWorld, orbitalTubeThetaRef(posWorld));
}

fn sdOrbitalTube(posWorld: vec3f) -> f32 {
  let rel = posWorld - uBodyCenter();
  let q = vec2f(length(rel.xz) - orbitalRingMajorRadius(), rel.y);
  return length(q) - orbitalRingTubeRadius();
}

fn orbitalTorusPos(rel: vec3f) -> vec3f {
  return vec3f(rel.x, rel.z, rel.y);
}

fn orbitalTorusDir(dir: vec3f) -> vec3f {
  return vec3f(dir.x, dir.z, dir.y);
}

fn orbitalTorusToWorld(p: vec3f) -> vec3f {
  return vec3f(p.x, p.z, p.y);
}

fn torIntersect(ro: vec3f, rd: vec3f, tor: vec2f) -> f32 {
  var po = 1.0;
  let Ra2 = tor.x * tor.x;
  let ra2 = tor.y * tor.y;
  let m = dot(ro, ro);
  let n = dot(ro, rd);
  let k = (m + Ra2 - ra2) / 2.0;
  var k3 = n;
  var k2 = n * n - Ra2 * dot(rd.xy, rd.xy) + k;
  var k1 = n * k - Ra2 * dot(rd.xy, ro.xy);
  var k0 = k * k - Ra2 * dot(ro.xy, ro.xy);
  if (abs(k3 * (k3 * k3 - k2) + k1) < 0.01) {
    po = -1.0;
    let tmp = k1;
    k1 = k3;
    k3 = tmp;
    k0 = 1.0 / k0;
    k1 = k1 * k0;
    k2 = k2 * k0;
    k3 = k3 * k0;
  }
  var c2 = k2 * 2.0 - 3.0 * k3 * k3;
  var c1 = k3 * (k3 * k3 - k2) + k1;
  var c0 = k3 * (k3 * (c2 + 2.0 * k2) - 8.0 * k1) + 4.0 * k0;
  c2 = c2 / 3.0;
  c1 = c1 * 2.0;
  c0 = c0 / 3.0;
  let Q = c2 * c2 + c0;
  let R = c2 * c2 * c2 - 3.0 * c2 * c0 + c1 * c1;
  let h = R * R - Q * Q * Q;
  if (h >= 0.0) {
    let hs = sqrt(h);
    let v = sign(R + hs) * pow(abs(R + hs), 1.0 / 3.0);
    let u = sign(R - hs) * pow(abs(R - hs), 1.0 / 3.0);
    let s = vec2f((v + u) + 4.0 * c2, (v - u) * sqrt(3.0));
    let y = sqrt(0.5 * (length(s) + s.x));
    let x = 0.5 * s.y / y;
    let r = 2.0 * c1 / (x * x + y * y);
    var t1 = x - r - k3;
    t1 = select(t1, 2.0 / t1, po < 0.0);
    var t2 = -x - r - k3;
    t2 = select(t2, 2.0 / t2, po < 0.0);
    var t = 1e20;
    if (t1 > 0.0) { t = t1; }
    if (t2 > 0.0) { t = min(t, t2); }
    return t;
  }
  let sQ = sqrt(Q);
  let w = sQ * cos(acos(-R / (sQ * Q)) / 3.0);
  let d2 = -(w + c2);
  if (d2 < 0.0) {
    return -1.0;
  }
  let d1 = sqrt(d2);
  let h1 = sqrt(w - 2.0 * c2 + c1 / d1);
  let h2 = sqrt(w - 2.0 * c2 - c1 / d1);
  var t1 = -d1 - h1 - k3;
  t1 = select(t1, 2.0 / t1, po < 0.0);
  var t2 = -d1 + h1 - k3;
  t2 = select(t2, 2.0 / t2, po < 0.0);
  var t3 = d1 - h2 - k3;
  t3 = select(t3, 2.0 / t3, po < 0.0);
  var t4 = d1 + h2 - k3;
  t4 = select(t4, 2.0 / t4, po < 0.0);
  var t = 1e20;
  if (t1 > 0.0) { t = t1; }
  if (t2 > 0.0) { t = min(t, t2); }
  if (t3 > 0.0) { t = min(t, t3); }
  if (t4 > 0.0) { t = min(t, t4); }
  return select(t, -1.0, t > 1e19);
}

fn torNormal(pos: vec3f, tor: vec2f) -> vec3f {
  return normalize(pos * (dot(pos, pos) - tor.y * tor.y - tor.x * tor.x * vec3f(1.0, 1.0, -1.0)));
}

fn intersectOrbitalTorus(ro: vec3f, rd: vec3f) -> f32 {
  let oc = ro - uBodyCenter();
  let TORUS_UNIT = 0.001;
  let roT = orbitalTorusPos(oc) * TORUS_UNIT;
  let rdT = orbitalTorusDir(rd);
  let tor = vec2f(orbitalRingMajorRadius(), orbitalRingTubeRadius()) * TORUS_UNIT;
  let t = torIntersect(roT, rdT, tor);
  if (t < 0.05 || t > ORBITAL_TUBE_MAX_RANGE) {
    return -1.0;
  }
  let sd = abs(sdOrbitalTube(ro + rd * t));
  if (sd > orbitalRingTubeRadius() * 0.15) {
    return -1.0;
  }
  return t;
}

fn intersectOrbitalTubeWalls(ro: vec3f, rd: vec3f) -> vec2f {
  let tNear = intersectOrbitalTorus(ro, rd);
  if (tNear < 0.05) {
    return vec2f(-1.0);
  }
  let ro2 = ro + rd * (tNear + 0.04);
  let t2 = intersectOrbitalTorus(ro2, rd);
  let tFar = select(-1.0, tNear + 0.04 + t2, t2 > 0.05);
  return vec2f(tNear, tFar);
}

fn orbitalTubeNormalAt(hitWorld: vec3f, rd: vec3f) -> vec3f {
  let rel = hitWorld - uBodyCenter();
  let TORUS_UNIT = 0.001;
  let p = orbitalTorusPos(rel) * TORUS_UNIT;
  let tor = vec2f(orbitalRingMajorRadius(), orbitalRingTubeRadius()) * TORUS_UNIT;
  var nor = orbitalTorusToWorld(torNormal(p, tor));
  if (dot(nor, rd) > 0.0) {
    nor = -nor;
  }
  return nor;
}

fn intersectOrbitalTube(ro: vec3f, rd: vec3f) -> f32 {
  return intersectOrbitalTorus(ro, rd);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayIntersectionsWGSL });
})();
