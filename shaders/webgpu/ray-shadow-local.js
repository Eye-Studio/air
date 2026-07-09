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
    let tChar = characterShadowHitDistance(ro, dir, distToLight - 0.02);
    if (tChar > 0.015) { tMin = min(tMin, tChar); }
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
      if (!blocked && characterShadowBlocked(sampleRo, sampleDir, sampleDist - 0.02)) {
        blocked = true;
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
    let tChar = characterShadowHitDistance(sampleRo, dir, distToLight - 0.02);
    if (tChar > 0.015) { tMin = min(tMin, tChar); }
    let tP = intersectGravityBody(sampleRo, dir);
    if (tP > 0.015 && tP < distToLight - 0.02) { tMin = min(tMin, tP); }
    if (tMin >= 1e19) { visibility = visibility + 1.0; }
  }
  return visibility / f32(sampleCount);
}

fn headlampShadowBlocked(ro: vec3f, lightDir: vec3f, distToLight: f32) -> bool {
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let tS = intersectSphere(ro, lightDir, s.centerRadius.xyz, s.centerRadius.w);
    if (tS > 0.015 && tS < distToLight - 0.02) { return true; }
  }
  for (var b = 0; b < boxCount(); b = b + 1) {
    if (boxes[b].axisZReflectivity.w < 0.0) { continue; }
    let h = intersectBox(ro, lightDir, boxes[b]);
    if (h.t > 0.015 && h.t < distToLight - 0.02) { return true; }
  }
  if (characterShadowBlocked(ro, lightDir, distToLight - 0.02)) { return true; }
  let tP = intersectGravityBody(ro, lightDir);
  if (tP > 0.015 && tP < distToLight - 0.02) { return true; }
  return false;
}

fn headlampSphereVisibilityAnalytic(pos: vec3f, ro: vec3f, lightDir: vec3f, distToLight: f32, lightAngularRadius: f32) -> f32 {
  var visibility = 1.0;
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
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
  return visibility;
}

fn headlampBoxVisibilityAnalytic(pos: vec3f, ro: vec3f, lightDir: vec3f, distToLight: f32, lightAngularRadius: f32) -> f32 {
  var visibility = 1.0;
  for (var b = 0; b < boxCount(); b = b + 1) {
    let boxPrim = boxes[b];
    if (boxPrim.axisZReflectivity.w < 0.0) { continue; }
    let h = intersectBox(ro, lightDir, boxPrim);
    if (h.t <= 0.015 || h.t >= distToLight - 0.02) { continue; }

    let c = boxPrim.centerHalfX.xyz;
    let ax = normalize(boxPrim.axisXHalfY.xyz) * boxPrim.centerHalfX.w;
    let ay = normalize(boxPrim.axisYHalfZ.xyz) * boxPrim.axisXHalfY.w;
    let az = normalize(boxPrim.axisZReflectivity.xyz) * boxPrim.axisYHalfZ.w;
    let boxExtent = max(max(length(ax), length(ay)), length(az));
    let toBox = c - pos;
    let boxDist = length(toBox);
    if (boxDist < boxExtent * 0.5) { return 0.0; }
    let boxDir = toBox / boxDist;
    let forward = dot(boxDir, lightDir);
    if (forward <= 0.0) { continue; }
    let blockerRadius = boxExtent * 1.15 / max(boxDist, boxExtent + 0.0001);
    let separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
    let inner = abs(blockerRadius - lightAngularRadius);
    let outer = blockerRadius + lightAngularRadius;
    let covered = 1.0 - smoothstep(inner, outer, separation);
    visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
    if (visibility <= 0.001) { return 0.0; }
  }
  return visibility;
}

fn headlampShadow(pos: vec3f, normal: vec3f) -> f32 {
  if (u.flags0.y < 0.5) { return 1.0; }

  let lightPos = u.playerLightPosIntensity.xyz;
  let toLight = lightPos - pos;
  let distToLight = length(toLight);
  if (distToLight < 0.04) { return 1.0; }
  let lightDir = toLight / distToLight;
  let ro = shadowRayOrigin(pos, normal, lightDir);
  let lampRadius = max(uHeadlampRadius(), 0.01);

  if (u.flags0.z < 0.5) {
    if (headlampShadowBlocked(ro, lightDir, distToLight)) { return 0.0; }
    return 1.0;
  }

  if (u.flags0.z < 2.5) {
    var visibility = 0.0;
    let sampleCount = 4;
    let basis = diskBasis(lightDir);
    let diskRight = basis[0];
    let diskUp = basis[1];
    for (var i = 0; i < sampleCount; i = i + 1) {
      let ds = diskSample(i);
      let d = normalize(ds) * sqrt(length(ds));
      let lp = lightPos + (diskRight * d.x + diskUp * d.y) * lampRadius;
      let sampleL = lp - pos;
      let sampleDist = length(sampleL);
      let sampleDir = sampleL / sampleDist;
      let sampleRo = shadowRayOrigin(pos, normal, sampleDir);
      if (!headlampShadowBlocked(sampleRo, sampleDir, sampleDist)) {
        visibility = visibility + 1.0;
      }
    }
    return visibility / f32(sampleCount);
  }

  let lightAngularRadius = lampRadius / max(distToLight, lampRadius + 0.0001);
  var visibility = headlampSphereVisibilityAnalytic(pos, ro, lightDir, distToLight, lightAngularRadius);
  visibility = visibility * headlampBoxVisibilityAnalytic(pos, ro, lightDir, distToLight, lightAngularRadius);
  if (characterShadowBlocked(ro, lightDir, distToLight - 0.02)) { return 0.0; }
  if (useCharacterShadowFallback()) {
    let tChar = intersectSphere(ro, lightDir, u.characterShadow.xyz, u.characterShadow.w);
    if (tChar > 0.015 && tChar < distToLight - 0.02) { return 0.0; }
  }
  let tP = intersectGravityBody(ro, lightDir);
  if (tP > 0.015 && tP < distToLight - 0.02) { return 0.0; }
  return clamp(visibility, 0.0, 1.0);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayShadowLocalWGSL });
})();
