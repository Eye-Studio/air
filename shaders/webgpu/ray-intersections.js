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

fn intersectGravityBody(ro: vec3f, rd: vec3f) -> f32 {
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
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayIntersectionsWGSL });
})();
