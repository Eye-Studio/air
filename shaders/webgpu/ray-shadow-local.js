(function () {
  function createRayShadowLocalWGSL() {
    return `
fn sphereSilhouetteBlock(pos: vec3f, lightDir: vec3f, center: vec3f, radius: f32) -> bool {
  let toSphere = center - pos;
  let along = dot(toSphere, lightDir);
  if (along <= 0.0) { return false; }
  let perp2 = max(dot(toSphere, toSphere) - along * along, 0.0);
  let r = radius + 0.02;
  return perp2 <= r * r;
}

fn shadowRayOrigin(pos: vec3f, normal: vec3f, lightDir: vec3f) -> vec3f {
  let n = select(vec3f(0.0, 1.0, 0.0), normal, length(normal) > 0.25);
  return pos + n * 0.035 + lightDir * 0.003;
}

fn softShadow(pos: vec3f, normal: vec3f, lightPos: vec3f, lightRadius: f32, ignoreLightSphere: f32) -> f32 {
  if (u.flags0.y < 0.5) { return 1.0; }

  let lightDir = normalize(lightPos - pos);
  let ro = shadowRayOrigin(pos, normal, lightDir);

  if (u.flags0.z < 0.5) {
    let distToLight = length(lightPos - pos);
    let dir = lightDir;
    var tMin = 1e20;
    for (var i = 0; i < sphereCount(); i = i + 1) {
      let s = spheres[i];
      if (ignoreLightSphere > 0.5 && length(s.centerRadius.xyz - lightPos) <= s.centerRadius.w * 1.05) { continue; }
      let tS = intersectSphere(ro, dir, s.centerRadius.xyz, s.centerRadius.w);
      if (tS > 0.015 && tS < distToLight - 0.02) { tMin = min(tMin, tS); }
    }
    for (var i = 0; i < boxCount(); i = i + 1) {
      if (boxes[i].axisZReflectivity.w < 0.0) { continue; }
      let h = intersectBox(ro, dir, boxes[i]);
      if (h.t > 0.015 && h.t < distToLight - 0.02) { tMin = min(tMin, h.t); }
    }
    let tP = intersectGravityBody(ro, dir);
    if (tP > 0.015 && tP < distToLight - 0.02) { tMin = min(tMin, tP); }
    if (tMin >= 1e19) { return 1.0; }
    return 0.0;
  }

  if (u.flags0.z > 2.5) {
    let distToLight = length(lightPos - pos);
    let lightAngularRadius = lightRadius / max(distToLight, lightRadius + 0.0001);
    var visibility = 1.0;
    for (var i = 0; i < sphereCount(); i = i + 1) {
      let s = spheres[i];
      if (ignoreLightSphere > 0.5 && length(s.centerRadius.xyz - lightPos) <= s.centerRadius.w * 1.05) { continue; }
      if (sphereSilhouetteBlock(pos, lightDir, s.centerRadius.xyz, s.centerRadius.w)) {
        return 0.0;
      }
      let toSphere = s.centerRadius.xyz - ro;
      let dist = length(toSphere);
      let radius = s.centerRadius.w;
      if (dist < radius * 0.85 || dist >= distToLight) { continue; }
      let sphereDir = toSphere / dist;
      let forward = dot(sphereDir, lightDir);
      if (forward <= 0.0) { continue; }
      let blockerRadius = radius / max(dist, radius + 0.0001);
      let separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
      let inner = abs(blockerRadius - lightAngularRadius);
      let outer = blockerRadius + lightAngularRadius;
      let covered = 1.0 - smoothstep(inner, outer, separation);
      visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
      if (visibility <= 0.001) { return 0.0; }
    }
    var boxVisibility = 0.0;
    let basis = diskBasis(lightDir);
    let diskRight = basis[0];
    let diskUp = basis[1];
    for (var sampleIdx = 0; sampleIdx < 12; sampleIdx = sampleIdx + 1) {
      let ds = diskSample(sampleIdx);
      let d = normalize(ds) * sqrt(length(ds));
      let lp = lightPos + (diskRight * d.x + diskUp * d.y) * lightRadius;
      let sampleL = lp - pos;
      let sampleDist = length(sampleL);
      let sampleDir = sampleL / sampleDist;
      let sampleRo = shadowRayOrigin(pos, normal, sampleDir);
      var blocked = false;
      for (var si = 0; si < sphereCount(); si = si + 1) {
        let s = spheres[si];
        if (ignoreLightSphere > 0.5 && length(s.centerRadius.xyz - lightPos) <= s.centerRadius.w * 1.05) { continue; }
        if (sphereSilhouetteBlock(pos, sampleDir, s.centerRadius.xyz, s.centerRadius.w)) {
          blocked = true;
          break;
        }
        let tS = intersectSphere(sampleRo, sampleDir, s.centerRadius.xyz, s.centerRadius.w);
        if (tS > 0.015 && tS < sampleDist - 0.02) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        for (var b = 0; b < boxCount(); b = b + 1) {
          if (boxes[b].axisZReflectivity.w < 0.0) { continue; }
          let h = intersectBox(sampleRo, sampleDir, boxes[b]);
          if (h.t > 0.015 && h.t < sampleDist - 0.02) {
            blocked = true;
            break;
          }
        }
      }
      if (!blocked) { boxVisibility = boxVisibility + 1.0; }
    }
    visibility = visibility * (boxVisibility / 12.0);
    if (visibility <= 0.001) { return 0.0; }
    let tP = intersectGravityBody(ro, lightDir);
    if (tP > 0.015 && tP < distToLight - 0.02) { return 0.0; }
    return clamp(visibility, 0.0, 1.0);
  }

  var visibility = 0.0;
  var sampleCount = 10;
  if (u.flags0.z > 2.5) { sampleCount = 12; }
  let baseDist = length(lightPos - pos);
  if (baseDist > 12.0) { sampleCount = max(4, sampleCount - 2); }
  if (baseDist > 20.0) { sampleCount = max(4, sampleCount - 1); }
  let basis = diskBasis(lightDir);
  let diskRight = basis[0];
  let diskUp = basis[1];

  for (var i = 0; i < 12; i = i + 1) {
    if (i >= sampleCount) { break; }
    let ds = diskSample(i);
    let d = normalize(ds) * sqrt(length(ds));

    let lp = lightPos + (diskRight * d.x + diskUp * d.y) * lightRadius;
    let l = lp - pos;
    let distToLight = length(l);
    let dir = l / distToLight;

    let sampleRo = shadowRayOrigin(pos, normal, dir);
    var tMin = 1e20;
    for (var i2 = 0; i2 < sphereCount(); i2 = i2 + 1) {
      let s = spheres[i2];
      if (ignoreLightSphere > 0.5 && length(s.centerRadius.xyz - lightPos) <= s.centerRadius.w * 1.05) { continue; }
      if (sphereSilhouetteBlock(pos, dir, s.centerRadius.xyz, s.centerRadius.w)) {
        tMin = 0.0;
        break;
      }
      let tS = intersectSphere(sampleRo, dir, s.centerRadius.xyz, s.centerRadius.w);
      if (tS > 0.015 && tS < distToLight - 0.02) { tMin = min(tMin, tS); }
    }
    for (var b = 0; b < boxCount(); b = b + 1) {
      if (boxes[b].axisZReflectivity.w < 0.0) { continue; }
      let h = intersectBox(sampleRo, dir, boxes[b]);
      if (h.t > 0.015 && h.t < distToLight - 0.02) { tMin = min(tMin, h.t); }
    }
    let tP = intersectGravityBody(sampleRo, dir);
    if (tP > 0.015 && tP < distToLight - 0.02) { tMin = min(tMin, tP); }
    if (tMin >= 1e19) { visibility = visibility + 1.0; }
  }
  return visibility / f32(sampleCount);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayShadowLocalWGSL });
})();
