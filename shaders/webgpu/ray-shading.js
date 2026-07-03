(function () {
  function createRayShadingWGSL() {
    return `
fn shadeInternal(ro: vec3f, rd: vec3f, hit: Hit, allowMainShadows: f32, allowPlayerShadows: f32) -> vec3f {
  if (hit.emission > 0.001) { return hit.color * hit.emission; }
  let pos = ro + rd * hit.t;
  var groundSurface = 1.0 - smoothstep(2.0, 12.0, abs(heightAboveGravityBody(pos)));
  if (hit.isCharacter > 0.5) {
    groundSurface = 1.0 - smoothstep(0.5, 4.0, abs(heightAboveGravityBody(pos)));
  }
  var ambient = 0.0;
  if (u.flags2.x > 1.5) {
    ambient = 0.04 + 0.20 * max(hit.normal.y, 0.0);
  } else if (u.flags2.x > 0.5) {
    ambient = 0.18;
  }
  var outCol = hit.color * ambient;
  if (u.playerLightPosIntensity.w > 0.001) {
    let pL = u.playerLightPosIntensity.xyz - pos;
    let pDist = max(0.05, length(pL));
    let pDir = pL / pDist;
    let pDiff = max(dot(hit.normal, pDir), 0.0);
    var pShadow = 1.0;
    if (allowPlayerShadows > 0.5 && pDiff > 0.0001) {
      pShadow = softShadow(pos, u.playerLightPosIntensity.xyz, 0.8, 1.0);
    }
    let pAtt = 1.0 / (1.0 + 0.35 * pDist + 0.09 * pDist * pDist);
    let pLight = pDiff * pShadow * pAtt * u.playerLightPosIntensity.w * 2.4;
    outCol = outCol + hit.color * u.playerLightColor.xyz * pLight;
  }
  let sunDir = normalize(u.sunDirIntensity.xyz);
  if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001) {
    let sunDiff = softSunDiffuse(dot(hit.normal, sunDir));
    if (sunDiff > 0.0001) {
      var sunShadow = 1.0;
      if (allowMainShadows > 0.5) {
        sunShadow = directionalShadow(pos, hit.normal, sunDir, hit.isGravityBody);
      }
      if (u.atmosphereParams.z > 0.5 && hit.isGravityBody > 0.5 && hit.t > 500.0) {
        let cloudShadowView = smoothstep(5000.0, 50000.0, uCameraHeight());
        let cloudShadow = exp(-cloudOpticalDepth(pos + hit.normal * 8.0, sunDir, -1.0) * 0.00008);
        sunShadow = sunShadow * mix(1.0, cloudShadow, cloudShadowView);
      }
      var sunColor = vec3f(1.0);
      if (u.atmosphereParams.z > 0.5) {
        sunColor = sunAtmosphereColor(pos);
      }
      outCol = outCol + hit.color * sunColor * sunDiff * sunShadow * u.sunDirIntensity.w * 0.06;
    }
  }
  if (hit.isGravityBody > 0.5) {
    let ndotl = dot(hit.normal, sunDir);
    let nightSide = 1.0 - smoothstep(-0.08, 0.12, ndotl);
    let deepNight = 1.0 - smoothstep(-0.26, 0.02, ndotl);
    outCol = outCol * mix(1.0, 0.18, deepNight);
    let cityLights = sampleNightTexture(hit.normal);
    let cityLuma = dot(cityLights, vec3f(0.299, 0.587, 0.114));
    let cityMask = smoothstep(0.025, 0.22, cityLuma);
    let cityView = smoothstep(50000.0, 180000.0, uCameraHeight());
    let cityEmission = cityLights * vec3f(1.0, 0.78, 0.48) * cityMask * nightSide * cityView * 5.5;
    outCol = outCol + cityEmission;
  }
  return outCol;
}

fn shadeHit(ro: vec3f, rd: vec3f, hit: Hit) -> vec3f {
  return shadeInternal(ro, rd, hit, 1.0, 1.0);
}

fn shadeHitApprox(ro: vec3f, rd: vec3f, hit: Hit) -> vec3f {
  return shadeInternal(ro, rd, hit, 0.0, 0.0);
}

fn cosineHemisphere(normal: vec3f, seed: vec2f) -> vec3f {
  let r1 = hash(seed);
  let r2 = hash(seed + vec2f(37.2, 19.7));
  let phi = r1 * 6.2831853;
  let r = sqrt(r2);
  let local = vec3f(cos(phi) * r, sin(phi) * r, sqrt(max(1.0 - r2, 0.0)));
  let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(normal.y) > 0.92);
  let tangent = normalize(cross(helper, normal));
  let bitangent = cross(normal, tangent);
  return normalize(tangent * local.x + bitangent * local.y + normal * local.z);
}

fn indirectSunVisibility(pos: vec3f, normal: vec3f, sunDir: vec3f) -> f32 {
  let ro = pos + normal * 0.045 + sunDir * 0.02;
  for (var b = 0; b < boxCount(); b = b + 1) {
    let h = intersectBox(ro, sunDir, boxes[b]);
    if (h.t > 0.015) {
      return 0.0;
    }
  }
  let sunRadius = max(u.atmosphereParams.y * 2.25, 0.00001);
  var visibility = 1.0;
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let toSphere = s.centerRadius.xyz - ro;
    let dist = length(toSphere);
    let radius = s.centerRadius.w;
    if (dist <= radius * 1.001) { continue; }
    let sphereDir = toSphere / dist;
    let forward = dot(sphereDir, sunDir);
    if (forward <= 0.0) { continue; }
    let blockerRadius = radius / max(dist, radius + 0.0001);
    let separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
    let inner = abs(blockerRadius - sunRadius);
    let outer = blockerRadius + sunRadius;
    let covered = 1.0 - smoothstep(inner, outer, separation);
    visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
    if (visibility <= 0.001) { return 0.0; }
  }
  let tBody = intersectGravityBody(ro, sunDir);
  if (tBody > 0.0) {
    return 0.0;
  }
  if (u.characterShadow.w > 0.0) {
    let toChar = u.characterShadow.xyz - ro;
    let dist = length(toChar);
    let radius = u.characterShadow.w;
    if (dist > radius * 1.001) {
      let charDir = toChar / dist;
      let forward = dot(charDir, sunDir);
      if (forward > 0.0) {
        let blockerRadius = radius / max(dist, radius + 0.0001);
        let separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
        let inner = abs(blockerRadius - sunRadius);
        let outer = blockerRadius + sunRadius;
        let covered = 1.0 - smoothstep(inner, outer, separation);
        visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
      }
    }
  }
  return clamp(visibility, 0.0, 1.0);
}

fn secondaryBounceRadiance(ro: vec3f, rd: vec3f, h: Hit) -> vec3f {
  if (h.t < 0.0) {
    return getDiffuseSkyColor(rd) * 1.15;
  }
  if (h.emission > 0.001) {
    return h.color * h.emission;
  }
  let pos = ro + rd * h.t;
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let sunDiff = max(dot(h.normal, sunDir), 0.0);
  var sunColor = vec3f(1.0);
  if (u.atmosphereParams.z > 0.5) {
    sunColor = sunAtmosphereColor(pos);
  }
  var sunVisible = 0.0;
  if (sunDiff > 0.0001) {
    sunVisible = indirectSunVisibility(pos, h.normal, sunDir);
  }
  let direct = h.color * sunColor * sunDiff * sunVisible * u.sunDirIntensity.w * 0.055;
  let sky = h.color * getDiffuseSkyColor(normalize(h.normal + sunDir * 0.18)) * 0.030;
  return direct + sky;
}

fn fixedHemisphereDir(normal: vec3f, basis: mat3x3f, index: i32, frameJitter: f32) -> vec3f {
  let t = basis[0];
  let b = basis[1];
  if (index == 0) {
    return normal;
  }
  let disk = diskSample(index - 1) * 0.82;
  let ca = cos(frameJitter);
  let sa = sin(frameJitter);
  let rotated = vec2f(disk.x * ca - disk.y * sa, disk.x * sa + disk.y * ca);
  return normalize(normal + t * rotated.x + b * rotated.y);
}

fn pathIndirect(ro: vec3f, rd: vec3f, hit: Hit, uv: vec2f) -> vec3f {
  if (hit.emission > 0.001 || hit.t > 80.0) {
    return vec3f(0.0);
  }
  let pos = ro + rd * hit.t;
  let n = hit.normal;
  let diffuseSurface = hit.color * clamp(1.0 - hit.reflectivity * 0.82, 0.12, 1.0);
  let basis = diskBasis(n);
  let frameJitter = hash(vec2f(floor(uTime() * 60.0), dot(uv, vec2f(17.0, 31.0)))) * 6.2831853;
  var indirect = vec3f(0.0);
  var weightSum = 0.0;

  for (var i = 0; i < 4; i = i + 1) {
    let sampleDir = fixedHemisphereDir(n, basis, i, frameJitter);
    let w = max(dot(n, sampleDir), 0.0);
    if (w > 0.001) {
      let sampleRo = pos + n * 0.045 + sampleDir * 0.015;
      let h = traceScene(sampleRo, sampleDir);
      let incoming = secondaryBounceRadiance(sampleRo, sampleDir, h);
      let distanceFade = select(1.0 / (1.0 + h.t * h.t * 0.00018), 1.0, h.t < 0.0);
      indirect = indirect + incoming * w * distanceFade;
      weightSum = weightSum + w;
    }
  }

  if (weightSum <= 0.001) {
    return vec3f(0.0);
  }
  let wideSky = skyDiffuseLight(pos, n) * diffuseSurface * 0.20;
  return diffuseSurface * indirect / weightSum * 0.32 + wideSky;
}

fn reflectionHitColor(ro: vec3f, rd: vec3f, hit: Hit, useShaded: f32, useApprox: f32) -> vec3f {
  if (hit.t < 0.0) {
    return getSkyColor(rd);
  }
  if (hit.isGravityBody > 0.5) {
    return shadeHitApprox(ro, rd, hit) * 0.35;
  }
  if (useShaded > 0.5) {
    if (useApprox > 0.5) {
      return shadeHitApprox(ro, rd, hit);
    }
    return shadeHit(ro, rd, hit);
  }
  return hit.color;
}

fn blurDisk3(index: i32) -> vec2f {
  if (index == 0) { return vec2f(-0.326, -0.406); }
  if (index == 1) { return vec2f(0.473, -0.480); }
  return vec2f(0.519, 0.767);
}

fn blurredReflection(origin: vec3f, reflDir: vec3f, baseHit: Hit, uv: vec2f) -> vec3f {
  var t = normalize(cross(reflDir, vec3f(0.0, 1.0, 0.0)));
  if (abs(reflDir.y) >= 0.99) {
    t = normalize(cross(reflDir, vec3f(1.0, 0.0, 0.0)));
  }
  let b = cross(reflDir, t);
  var samples = 1;
  if (u.flags1.y > 0.5) {
    if (baseHit.roughness < 0.20) { samples = 3; }
    else if (baseHit.roughness < 0.45) { samples = 4; }
    else { samples = 5; }
  }
  var blurAmount = baseHit.roughness * 0.52;
  let maxReflDist = max(u.params0.x, 0.001);
  let hc = traceScene(origin, reflDir);
  let centerHitDist = hc.t;
  let centerIsEmissive = hc.emission > 0.001;
  let cc = reflectionHitColor(origin, reflDir, hc, u.flags1.z, 0.0);
  var acc = cc * 1.4;
  var wsum = 1.4;
  if (hc.t > 0.0) {
    let distScale = clamp(hc.t * 0.18, 0.35, 1.0);
    blurAmount = blurAmount * distScale;
    let farK = clamp(hc.t / maxReflDist, 0.0, 1.0);
    blurAmount = blurAmount * (1.0 + 1.2 * farK);
    if (hc.t > maxReflDist * 0.75) { samples = max(2, samples - 1); }
    if (hc.t > maxReflDist * 1.10) { samples = 1; }
  }

  for (var i = 0; i < 5; i = i + 1) {
    if (i >= samples || blurAmount < 0.001) { break; }
    var offsetDir: vec3f;
    if (u.flags1.y < 1.5) {
      let fi = f32(i);
      let p = uv * uResolution() + vec2f(fi * 13.1, fi * 7.7);
      let r1 = hash(p);
      let r2 = hash(p + vec2f(31.7, 19.3));
      let angle = r1 * 6.2831853;
      let radius = sqrt(r2) * blurAmount;
      offsetDir = normalize(reflDir + (cos(angle) * t + sin(angle) * b) * radius);
    } else {
      let d = blurDisk3(i);
      offsetDir = normalize(reflDir + (d.x * t + d.y * b) * blurAmount);
    }
    let h = traceScene(origin, offsetDir);
    var col = reflectionHitColor(origin, offsetDir, h, u.flags1.z, 1.0);
    if (h.t > 0.0) {
      let reflFade = 1.0 - smoothstep(maxReflDist * 0.70, maxReflDist * 1.15, h.t);
      col = col * reflFade;
    }
    var w = 0.85;
    if (u.flags1.y > 1.5) { w = 0.8; }
    let sampleIsEmissive = h.emission > 0.001;
    if (centerHitDist > 0.0 && h.t > 0.0 && !centerIsEmissive && !sampleIsEmissive) {
      let dd = abs(h.t - centerHitDist);
      let bilateral = 1.0 - smoothstep(centerHitDist * 0.18, centerHitDist * 1.20, dd);
      w = w * max(0.22, bilateral);
    }
    acc = acc + col * w;
    wsum = wsum + w;
  }
  return acc / max(wsum, 0.001);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayShadingWGSL });
})();
