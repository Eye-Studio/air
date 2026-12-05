(function () {
  function createRayLineLightsWGSL() {
    return `
const LINE_LIGHT_MIN_DIAMETER_PX = 2.0;

fn lineLightMinPixelRadius(dist: f32) -> f32 {
  let fovScale = tan(radians(uFov()) * 0.5);
  return dist * fovScale * LINE_LIGHT_MIN_DIAMETER_PX / max(uResolution().y, 1.0) * 0.5;
}

fn intersectCapsuleRange(ro: vec3f, rd: vec3f, a: vec3f, b: vec3f, r: f32) -> vec2f {
  let ba = b - a;
  let oa = ro - a;
  let baba = dot(ba, ba);
  let bard = dot(ba, rd);
  let baoa = dot(ba, oa);
  let rdoa = dot(rd, oa);
  let oaoa = dot(oa, oa);
  let aa = baba - bard * bard;
  let bb = baba * rdoa - baoa * bard;
  let cc = baba * oaoa - baoa * baoa - r * r * baba;
  let h = bb * bb - aa * cc;
  if (h < 0.0) {
    return vec2f(-1.0);
  }
  let hs = sqrt(h);
  let invAa = 1.0 / max(aa, 1.0e-8);
  return vec2f((-bb - hs) * invAa, (-bb + hs) * invAa);
}

fn intersectCapsule(ro: vec3f, rd: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
  let ba = b - a;
  let baba = dot(ba, ba);
  if (baba < 1.0e-8) {
    let tS = intersectSphere(ro, rd, a, r);
    if (tS > 0.001) { return tS; }
    return -1.0;
  }

  var best = 1.0e20;
  let range = intersectCapsuleRange(ro, rd, a, b, r);
  for (var i = 0; i < 2; i = i + 1) {
    let t = select(range.y, range.x, i == 0);
    if (t < 0.001) { continue; }
    let p = ro + rd * t;
    let u = dot(p - a, ba) / baba;
    if (u >= -0.001 && u <= 1.001) { best = min(best, t); }
  }

  let tA = intersectSphere(ro, rd, a, r);
  if (tA > 0.001) { best = min(best, tA); }
  let tB = intersectSphere(ro, rd, b, r);
  if (tB > 0.001) { best = min(best, tB); }

  if (best > 1.0e19) { return -1.0; }
  return best;
}

fn capsuleNormal(pos: vec3f, a: vec3f, b: vec3f) -> vec3f {
  let ba = b - a;
  let t = clamp(dot(pos - a, ba) / max(dot(ba, ba), 1.0e-8), 0.0, 1.0);
  let closest = a + ba * t;
  let n = pos - closest;
  let lenN = length(n);
  if (lenN < 1.0e-5) {
    return vec3f(0.0, -1.0, 0.0);
  }
  return n / lenN;
}

fn intersectLineLight(ro: vec3f, rd: vec3f, light: LineLightPrim) -> Hit {
  var hit = makeHit();
  let a = light.p0Radius.xyz;
  let b = light.p1Emission.xyz;
  let physicalRadius = light.p0Radius.w;
  let emission = light.p1Emission.w;
  let t = intersectCapsule(ro, rd, a, b, physicalRadius);
  if (t < 0.001) {
    return hit;
  }
  let pos = ro + rd * t;
  hit.t = t;
  hit.normal = capsuleNormal(pos, a, b);
  hit.color = light.colorPad.xyz;
  hit.emission = emission;
  hit.roughness = 0.04;
  hit.isRing = 0.0;
  hit.isCharacter = 0.0;
  return hit;
}

fn intersectLineLightDistance(ro: vec3f, rd: vec3f, light: LineLightPrim) -> f32 {
  let a = light.p0Radius.xyz;
  let b = light.p1Emission.xyz;
  let physicalRadius = light.p0Radius.w;
  return intersectCapsule(ro, rd, a, b, physicalRadius);
}
`;
  }

  function createRayLineLightShadingWGSL(lineLighting = true, rocketPairedLineLoop = false) {
    if (typeof lineLighting !== 'boolean') throw new TypeError('lineLighting must be boolean');
    if (typeof rocketPairedLineLoop !== 'boolean') throw new TypeError('rocketPairedLineLoop must be boolean');
    if (!lineLighting) return `
fn shadeLineLights(pos: vec3f, normal: vec3f, surfColor: vec3f, allowShadows: f32) -> vec3f {
  return vec3f(0.0);
}
`;
    const lineShadowVisibility = rocketPairedLineLoop ? `
      } else {
        let multiSample = u.flags0.z > 1.5;
        let sampleCount = select(1u, 3u, multiSample);
        var visSum = 0.0;
        for (var si = 0u; si < sampleCount; si = si + 1u) {
          let t = select(0.82, select(0.50, 0.18, si == 0u), si <= 1u);
          let samplePos = select(closest, a + ba * t, multiSample);
          visSum = visSum + lineLightSampleVisibility(pos, normal, samplePos);
        }
        visibility = visSum / f32(sampleCount);
      }` : `
      } else if (u.flags0.z > 1.5) {
      let q0 = a + ba * 0.18;
      let q1 = a + ba * 0.50;
      let q2 = a + ba * 0.82;
      visibility = (lineLightSampleVisibility(pos, normal, q0) +
        lineLightSampleVisibility(pos, normal, q1) +
        lineLightSampleVisibility(pos, normal, q2)) / 3.0;
    } else {
      visibility = lineLightSampleVisibility(pos, normal, closest);
    }`;
    return `
fn closestPointOnLineSegment(p: vec3f, a: vec3f, b: vec3f) -> vec3f {
  let ab = b - a;
  let denom = dot(ab, ab);
  if (denom < 1.0e-8) { return a; }
  let t = clamp(dot(p - a, ab) / denom, 0.0, 1.0);
  return a + ab * t;
}

fn characterBlocksLineLight(pos: vec3f, normal: vec3f, lightPos: vec3f) -> f32 {
  let toLight = lightPos - pos;
  let distToLight = length(toLight);
  if (distToLight <= 0.04) { return 1.0; }
  let dir = toLight / distToLight;
  let ro = shadowRayOrigin(pos, normal, dir);
  if (characterShadowBlocked(ro, dir, distToLight - 0.02)) { return 0.0; }
  return 1.0;
}

fn characterLineLightVisibilityAnalytic(pos: vec3f, normal: vec3f, a: vec3f, b: vec3f) -> f32 {
  let ba = b - a;
  let t0 = 0.05;
  let t1 = 0.25;
  let t2 = 0.50;
  let t3 = 0.75;
  let t4 = 0.95;
  let p0 = a + ba * t0;
  let p1 = a + ba * t1;
  let p2 = a + ba * t2;
  let p3 = a + ba * t3;
  let p4 = a + ba * t4;
  return (
    characterBlocksLineLight(pos, normal, p0) +
    characterBlocksLineLight(pos, normal, p1) +
    characterBlocksLineLight(pos, normal, p2) +
    characterBlocksLineLight(pos, normal, p3) +
    characterBlocksLineLight(pos, normal, p4)
  ) / 5.0;
}

fn lineLightSampleVisibility(pos: vec3f, normal: vec3f, lightPos: vec3f) -> f32 {
  if (u.flags0.y < 0.5) { return 1.0; }

  let toLight = lightPos - pos;
  let distToLight = length(toLight);
  if (distToLight <= 0.04) { return 1.0; }
  let dir = toLight / distToLight;
  let ro = shadowRayOrigin(pos, normal, dir);

  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let tS = intersectSphere(ro, dir, s.centerRadius.xyz, s.centerRadius.w);
    if (tS > 0.015 && tS < distToLight - 0.02) { return 0.0; }
  }
  for (var b = 0; b < boxCount(); b = b + 1) {
    if (boxes[b].axisZReflectivity.w < 0.0) { continue; }
    let h = intersectBox(ro, dir, boxes[b]);
    if (h.t > 0.015 && h.t < distToLight - 0.02) { return 0.0; }
  }
  let tP = intersectGravityBody(ro, dir);
  if (tP > 0.015 && tP < distToLight - 0.02) { return 0.0; }
  return characterBlocksLineLight(pos, normal, lightPos);
}

fn sphereLineLightVisibilityAnalytic(pos: vec3f, a: vec3f, b: vec3f) -> f32 {
  let ba = b - a;
  let segLen2 = max(dot(ba, ba), 1.0e-8);
  var visibility = 1.0;
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let rel = s.centerRadius.xyz - pos;
    let t = clamp(dot(rel - (a - pos), ba) / segLen2, 0.0, 1.0);
    let lp = a + ba * t;
    let toLight = lp - pos;
    let toSphere = s.centerRadius.xyz - pos;
    let lightDist = length(toLight);
    let sphereDist = length(toSphere);
    if (sphereDist <= s.centerRadius.w * 1.01 || sphereDist >= lightDist) { continue; }
    let sep = length(cross(normalize(toLight), normalize(toSphere)));
    let angularRadius = s.centerRadius.w / max(sphereDist, s.centerRadius.w + 0.0001);
    let covered = 1.0 - smoothstep(angularRadius * 0.65, angularRadius * 1.35, sep);
    visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
  }
  return visibility;
}

fn rayLineSegmentParam(ro: vec3f, rd: vec3f, a: vec3f, b: vec3f) -> f32 {
  let ab = b - a;
  let w = ro - a;
  let aa = max(dot(rd, rd), 1.0e-8);
  let bb = dot(rd, ab);
  let cc = max(dot(ab, ab), 1.0e-8);
  let dd = dot(rd, w);
  let ee = dot(ab, w);
  let denom = aa * cc - bb * bb;
  if (abs(denom) < 1.0e-7) {
    return clamp(dot(ro + rd - a, ab) / cc, 0.0, 1.0);
  }
  return clamp((aa * ee - bb * dd) / denom, 0.0, 1.0);
}

fn boxCornerParam(pos: vec3f, a: vec3f, b: vec3f, corner: vec3f) -> f32 {
  let dir = normalize(corner - pos);
  return rayLineSegmentParam(pos, dir, a, b);
}

fn boxLineLightVisibilityAnalytic(pos: vec3f, normal: vec3f, a: vec3f, b: vec3f, physicalRadius: f32) -> f32 {
  let ba = b - a;
  let segLen = max(length(ba), 1.0e-5);
  let closest = closestPointOnLineSegment(pos, a, b);
  let toClosest = closest - pos;
  let closestDist = length(toClosest);
  if (closestDist < 0.04) { return 1.0; }
  var visibility = 1.0;

  for (var i = 0; i < boxCount(); i = i + 1) {
    let boxPrim = boxes[i];
    if (boxPrim.axisZReflectivity.w < 0.0) { continue; }
    let dirCenter = toClosest / closestDist;
    let ro = shadowRayOrigin(pos, normal, dirCenter);
    let boxHit = intersectBox(ro, dirCenter, boxPrim);
    if (boxHit.t <= 0.015 || boxHit.t >= closestDist - 0.02) { continue; }

    let c = boxPrim.centerHalfX.xyz;
    let ax = normalize(boxPrim.axisXHalfY.xyz) * boxPrim.centerHalfX.w;
    let ay = normalize(boxPrim.axisYHalfZ.xyz) * boxPrim.axisXHalfY.w;
    let az = normalize(boxPrim.axisZReflectivity.xyz) * boxPrim.axisYHalfZ.w;
    var tMin = 1.0;
    var tMax = 0.0;

    let c000 = c - ax - ay - az;
    let c001 = c - ax - ay + az;
    let c010 = c - ax + ay - az;
    let c011 = c - ax + ay + az;
    let c100 = c + ax - ay - az;
    let c101 = c + ax - ay + az;
    let c110 = c + ax + ay - az;
    let c111 = c + ax + ay + az;
    let t000 = boxCornerParam(pos, a, b, c000);
    let t001 = boxCornerParam(pos, a, b, c001);
    let t010 = boxCornerParam(pos, a, b, c010);
    let t011 = boxCornerParam(pos, a, b, c011);
    let t100 = boxCornerParam(pos, a, b, c100);
    let t101 = boxCornerParam(pos, a, b, c101);
    let t110 = boxCornerParam(pos, a, b, c110);
    let t111 = boxCornerParam(pos, a, b, c111);
    tMin = min(min(min(t000, t001), min(t010, t011)), min(min(t100, t101), min(t110, t111)));
    tMax = max(max(max(t000, t001), max(t010, t011)), max(max(t100, t101), max(t110, t111)));

    let pad = clamp(physicalRadius / segLen * 1.5, 0.0, 0.18);
    let covered = clamp((tMax + pad) - (tMin - pad), 0.0, 1.0);
    visibility = visibility * (1.0 - covered);
  }
  return visibility;
}

fn lineLightIrradiance(pos: vec3f, normal: vec3f, a: vec3f, b: vec3f, lampCol: vec3f, physicalRadius: f32, allowShadows: f32) -> vec3f {
  let ba = b - a;
  let segLen = length(ba);
  if (segLen < 0.0001) { return vec3f(0.0); }

  let axis = ba / segLen;
  let ap = a - pos;
  let x0 = dot(ap, axis);
  let x1 = x0 + segLen;
  let perp = ap - axis * x0;
  let d = sqrt(max(dot(perp, perp), physicalRadius * physicalRadius));
  let integral = (atan(x1 / d) - atan(x0 / d)) / d;
  let closest = closestPointOnLineSegment(pos, a, b);
  let toClosest = closest - pos;
  let dist = length(toClosest);
  if (dist < 0.04) { return vec3f(0.0); }
  let ndotl = max(dot(normal, toClosest / dist), 0.0);
  if (ndotl <= 0.0) { return vec3f(0.0); }

  var visibility = 1.0;
    if (allowShadows > 0.5 && u.flags0.y >= 0.5) {
      if (u.flags0.z > 2.5) {
        visibility = sphereLineLightVisibilityAnalytic(pos, a, b);
        if (visibility > 0.0) {
          visibility = visibility * boxLineLightVisibilityAnalytic(pos, normal, a, b, physicalRadius);
        }
        if (visibility > 0.0) {
          visibility = visibility * characterLineLightVisibilityAnalytic(pos, normal, a, b);
        }
      ${lineShadowVisibility}
  }

  // Projected emitter width and Lambert's 1/pi convert radiance to diffuse
  // outgoing radiance. The line approximation cannot subtend more than a hemisphere.
  let viewFactor = min(2.0 * physicalRadius * ndotl * integral / 3.14159265359, 1.0);
  return lampCol * viewFactor * visibility;
}

fn shadeLineLights(pos: vec3f, normal: vec3f, surfColor: vec3f, allowShadows: f32) -> vec3f {
  var sum = vec3f(0.0);
  for (var i = 0; i < lineLightCount(); i = i + 1) {
    let light = lineLights[i];
    let a = light.p0Radius.xyz;
    let b = light.p1Emission.xyz;
    let physicalRadius = light.p0Radius.w;
    let emission = light.p1Emission.w;
    let lampCol = light.colorPad.xyz;
    let irr = lineLightIrradiance(pos, normal, a, b, lampCol, physicalRadius, allowShadows);
    // Keep the continuous tail: a pre-emission cutoff becomes a visible contour.
    let energy = emission;
    sum = sum + surfColor * irr * energy;
  }
  return sum;
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayLineLightsWGSL,
    createRayLineLightShadingWGSL,
  });
})();
