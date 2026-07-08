(function () {
  function createRayReflectionSkyWGSL() {
    return `
fn reflectionSkyColor(rd: vec3f) -> vec3f {
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let skyVisible = select(1.0, 0.0, intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd) > 0.0);
  let stars = getStarField(rotateY(rd, uSkyRotation())) * skyVisible;
  let sunMu = dot(rd, sunDir);
  let disk = smoothstep(0.9995, 0.9999, sunMu) * u.sunDirIntensity.w * skyVisible;
  return stars + vec3f(1.0, 0.98, 0.92) * disk * 8.0;
}
`;
  }

  function createRayShadingSpecularWGSL() {
    return `
fn reflectionRadiance(ro: vec3f, rd: vec3f, hit: Hit) -> vec3f {
  if (hit.emission > 0.001) {
    return hit.color * hit.emission;
  }
  if (hit.isGravityBody > 0.5) {
    let sunDir = normalize(u.sunDirIntensity.xyz);
    let diff = max(dot(hit.normal, sunDir), 0.0);
    return hit.color * (0.08 + diff * u.sunDirIntensity.w * 0.04);
  }
  return hit.color;
}

fn reflectionHitColor(ro: vec3f, rd: vec3f, hit: Hit, useShaded: f32) -> vec3f {
  if (hit.t < 0.0) {
    return reflectionSkyColor(rd);
  }
  if (useShaded > 0.5) {
    return reflectionRadiance(ro, rd, hit);
  }
  return hit.color;
}

fn specularReflectionMix(camPos: vec3f, rd: vec3f, hit: Hit, baseColor: vec3f) -> vec3f {
  if (hit.reflectivity < 0.01 || u.flags0.w < 0.5) {
    return baseColor;
  }
  let maxDist = max(u.params0.x, 0.001);
  let reflectionFade = 1.0 - smoothstep(maxDist * 0.65, maxDist, hit.t);
  if (reflectionFade < 0.001) {
    return baseColor;
  }
  let reflDir = reflect(rd, hit.normal);
  let reflOrigin = camPos + rd * hit.t + hit.normal * 0.01;
  let h2 = traceScene(reflOrigin, reflDir);
  let reflColor = reflectionHitColor(reflOrigin, reflDir, h2, u.flags1.z);
  let cosTheta = clamp(dot(-rd, hit.normal), 0.0, 1.0);
  var mixFactor: f32;
  if (u.flags1.x > 0.5) {
    let f0 = mix(0.04, 1.0, clamp(hit.reflectivity, 0.0, 1.0));
    mixFactor = f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);
  } else {
    mixFactor = clamp(hit.reflectivity, 0.0, 1.0);
  }
  return mix(baseColor, reflColor, mixFactor * 0.9 * reflectionFade);
}
`;
  }

  function createRayShadingGlossyWGSL() {
    return `
fn blurDisk3(index: i32) -> vec2f {
  if (index == 0) { return vec2f(-0.326, -0.406); }
  if (index == 1) { return vec2f(0.473, -0.480); }
  return vec2f(0.519, 0.767);
}

fn glossyReflection(camPos: vec3f, rd: vec3f, uv: vec2f, hit: Hit, baseColor: vec3f) -> vec3f {
  if (hit.reflectivity < 0.01 || u.flags0.w < 0.5 || u.flags1.y < 0.5) {
    return baseColor;
  }
  if (hit.roughness < 0.02 || hit.roughness >= 0.5) {
    return baseColor;
  }
  let maxDist = max(u.params0.x, 0.001);
  let reflectionFade = 1.0 - smoothstep(maxDist * 0.65, maxDist, hit.t);
  if (reflectionFade < 0.001) {
    return baseColor;
  }
  let reflDir = reflect(rd, hit.normal);
  let reflOrigin = camPos + rd * hit.t + hit.normal * 0.01;
  var t = normalize(cross(reflDir, vec3f(0.0, 1.0, 0.0)));
  if (abs(reflDir.y) >= 0.99) {
    t = normalize(cross(reflDir, vec3f(1.0, 0.0, 0.0)));
  }
  let b = cross(reflDir, t);
  var samples = 3;
  if (hit.roughness < 0.20) { samples = 3; }
  else if (hit.roughness < 0.45) { samples = 4; }
  else { samples = 5; }
  var blurAmount = hit.roughness * 0.52;
  let hc = traceScene(reflOrigin, reflDir);
  let centerHitDist = hc.t;
  let centerIsEmissive = hc.emission > 0.001;
  let cc = reflectionHitColor(reflOrigin, reflDir, hc, u.flags1.z);
  var acc = cc * 1.4;
  var wsum = 1.4;
  if (hc.t > 0.0) {
    let distScale = clamp(hc.t * 0.18, 0.35, 1.0);
    blurAmount = blurAmount * distScale;
    let farK = clamp(hc.t / maxDist, 0.0, 1.0);
    blurAmount = blurAmount * (1.0 + 1.2 * farK);
    if (hc.t > maxDist * 0.75) { samples = max(2, samples - 1); }
    if (hc.t > maxDist * 1.10) { samples = 1; }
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
    let h = traceScene(reflOrigin, offsetDir);
    var col = reflectionHitColor(reflOrigin, offsetDir, h, u.flags1.z);
    if (h.t > 0.0) {
      let reflFade = 1.0 - smoothstep(maxDist * 0.70, maxDist * 1.15, h.t);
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
  let reflColor = acc / max(wsum, 0.001);
  let cosTheta = clamp(dot(-rd, hit.normal), 0.0, 1.0);
  var mixFactor: f32;
  if (u.flags1.x > 0.5) {
    let f0 = mix(0.04, 1.0, clamp(hit.reflectivity, 0.0, 1.0));
    mixFactor = f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);
  } else {
    mixFactor = clamp(hit.reflectivity, 0.0, 1.0);
  }
  return mix(baseColor, reflColor, mixFactor * 0.9 * reflectionFade);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayReflectionSkyWGSL,
    createRayShadingSpecularWGSL,
    createRayShadingGlossyWGSL,
  });
})();
