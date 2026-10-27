(function () {
  function createRayCloudsWGSL(cloudTransport = true) {
    if (typeof cloudTransport !== 'boolean') throw TypeError('cloudTransport must be boolean');
    if (!cloudTransport) return `
fn cloudDensityAt(pos: vec3f) -> f32 { return 0.0; }
fn cloudOpticalDepth(pos: vec3f, dir: vec3f, maxDist: f32) -> f32 { return 0.0; }
fn integrateClouds(rd: vec3f, maxDist: f32) -> vec4f { return vec4f(0.0); }
`;
    return `
fn cloudHash(p: vec3f) -> f32 {
  return fract(sin(dot(p, vec3f(17.17, 113.91, 271.43))) * 43758.5453);
}

fn cloudNoise(p: vec3f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec3f(3.0) - 2.0 * f);
  let n000 = cloudHash(i + vec3f(0.0, 0.0, 0.0));
  let n100 = cloudHash(i + vec3f(1.0, 0.0, 0.0));
  let n010 = cloudHash(i + vec3f(0.0, 1.0, 0.0));
  let n110 = cloudHash(i + vec3f(1.0, 1.0, 0.0));
  let n001 = cloudHash(i + vec3f(0.0, 0.0, 1.0));
  let n101 = cloudHash(i + vec3f(1.0, 0.0, 1.0));
  let n011 = cloudHash(i + vec3f(0.0, 1.0, 1.0));
  let n111 = cloudHash(i + vec3f(1.0, 1.0, 1.0));
  let nx00 = mix(n000, n100, f.x);
  let nx10 = mix(n010, n110, f.x);
  let nx01 = mix(n001, n101, f.x);
  let nx11 = mix(n011, n111, f.x);
  let nxy0 = mix(nx00, nx10, f.y);
  let nxy1 = mix(nx01, nx11, f.y);
  return mix(nxy0, nxy1, f.z);
}

fn cloudFbm(pIn: vec3f) -> f32 {
  var p = pIn;
  var v = 0.0;
  var amp = 0.55;
  for (var i = 0; i < 4; i = i + 1) {
    v = v + cloudNoise(p) * amp;
    p = p * 2.03 + vec3f(17.2, 9.4, 5.7);
    amp = amp * 0.52;
  }
  return v;
}

fn cloudDensityAt(pos: vec3f) -> f32 {
  if (u.cloudLayer.x < 0.5 || u.cloudLayer.w <= 0.0001) {
    return 0.0;
  }
  let up = normalize(pos - uBodyCenter());
  let h = heightAboveGravityBody(pos);
  let cloudBottom = u.cloudLayer.y;
  let cloudTop = max(u.cloudLayer.z, cloudBottom + 250.0);
  let heightMask = smoothstep(cloudBottom, cloudBottom + 1800.0, h) *
    (1.0 - smoothstep(cloudTop - 3200.0, cloudTop, h));
  if (heightMask <= 0.0) {
    return 0.0;
  }
  let worldPos = pos + uRenderOrigin();
  let wind = vec3f(uTime() * 0.0016, 0.0, -uTime() * 0.0009);
  let pLarge = up * 3.6 + wind;
  let pDetail = worldPos * 0.00016 + wind * 5.0;
  let coverage = cloudFbm(pLarge);
  let detail = cloudFbm(pDetail);
  let cells = smoothstep(0.72, 0.90, coverage);
  let edge = smoothstep(0.50, 0.88, detail);
  let wisps = smoothstep(0.84, 0.96, cloudFbm(up * 8.0 + wind * 1.7));
  let body = cells * mix(0.52, 0.88, edge);
  return clamp((body + wisps * 0.025) * heightMask * u.cloudLayer.w, 0.0, 1.0);
}

fn cloudOpticalDepth(pos: vec3f, dir: vec3f, maxDist: f32) -> f32 {
  if (u.cloudLayer.x < 0.5 || u.cloudLayer.w <= 0.0001) {
    return 0.0;
  }
  let cloudTop = max(u.cloudLayer.z, u.cloudLayer.y + 250.0);
  let outerRadius = uGravityBodyRadius() + cloudTop;
  let range = intersectGravityBodyShellRange(pos, dir, outerRadius);
  if (range.y <= 0.0) {
    return 0.0;
  }
  let pathStart = max(range.x, 0.0);
  var pathEnd = range.y;
  if (maxDist > 0.0) {
    pathEnd = min(pathEnd, maxDist);
  }
  let bodyHit = intersectGravityBody(pos + normalize(pos - uBodyCenter()) * SURFACE_RAY_BIAS, dir);
  if (bodyHit > 0.0) {
    pathEnd = min(pathEnd, bodyHit);
  }
  let path = max(pathEnd - pathStart, 0.0);
  if (path <= 0.0) {
    return 0.0;
  }
  let stepLen = path;
  var od = 0.0;
  od = od + cloudDensityAt(pos + dir * (pathStart + path * 0.5)) * stepLen;
  return od;
}

fn integrateClouds(rd: vec3f, maxDist: f32) -> vec4f {
  if (u.atmosphereParams.z < 0.5) {
    return vec4f(0.0);
  }
  if (u.cloudLayer.x < 0.5 || u.cloudLayer.w <= 0.0001) {
    return vec4f(0.0);
  }
  let camHeight = max(heightAboveGravityBody(uCamPos()), 0.0);
  let cloudBottom = u.cloudLayer.y;
  let cloudTop = max(u.cloudLayer.z, cloudBottom + 250.0);
  if (maxDist > 0.0 && camHeight < cloudBottom && maxDist < (cloudBottom - camHeight) * 0.75) {
    return vec4f(0.0);
  }
  let outerRadius = uGravityBodyRadius() + cloudTop;
  let range = intersectGravityBodyShellRange(uCamPos(), rd, outerRadius);
  if (range.y <= 0.0) {
    return vec4f(0.0);
  }
  let localUp = normalize(uCamPos() - uBodyCenter());
  let pathStart = max(range.x, 0.0);
  var pathEnd = range.y;
  if (maxDist > 0.0) {
    pathEnd = min(pathEnd, maxDist);
  }
  let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
  if (bodyHit > 0.0) {
    pathEnd = min(pathEnd, bodyHit);
  }
  let path = max(pathEnd - pathStart, 0.0);
  if (path <= 0.0001) {
    return vec4f(0.0);
  }

  let sunDir = normalize(u.sunDirIntensity.xyz);
  let stepLen = path / 3.0;
  var trans = 1.0;
  var scatter = vec3f(0.0);
  for (var i = 0; i < 3; i = i + 1) {
    let fi = (f32(i) + 0.5) / 3.0;
    let samplePos = uCamPos() + rd * (pathStart + path * fi);
    let density = cloudDensityAt(samplePos);
    if (density > 0.001) {
      let up = normalize(samplePos - uBodyCenter());
      let sunOd = opticalDepthToSun(samplePos + up * 4.0, sunDir, uGravityBodyRadius() + BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, BODY_ATMOSPHERE_SCALE_HEIGHT);
      var sunVisible = 1.0;
      if (sunOd < 0.0) {
        sunVisible = 0.0;
      }
      let sunTrans = sunVisible * exp(-cloudOpticalDepth(samplePos + up * 6.0, sunDir, -1.0) * 0.00008);
      let mu = clamp(dot(rd, sunDir), -1.0, 1.0);
      let forwardScatter = pow(max(mu, 0.0), 10.0) * 2.4 + 0.55;
      let dayLight = max(dot(up, sunDir), 0.0) * sunTrans;
      let dayCol = vec3f(1.0, 0.965, 0.90) * dayLight * forwardScatter * u.sunDirIntensity.w * 0.40;
      let ambientCol = vec3f(0.62, 0.69, 0.76) * (0.45 + 0.55 * max(dot(up, sunDir), 0.0));
      var cloudCol = mix(ambientCol * 0.70, ambientCol + dayCol, sunVisible);
      var sampleAlpha = 1.0 - exp(-density * stepLen * 0.000018);
      let daylightGuard = smoothstep(0.02, 0.18, max(dot(up, sunDir), 0.0) * sunVisible);
      cloudCol = max(cloudCol, vec3f(0.42, 0.48, 0.55) * daylightGuard);
      sampleAlpha = sampleAlpha * mix(0.42, 1.0, daylightGuard);
      scatter = scatter + trans * cloudCol * sampleAlpha;
      trans = trans * (1.0 - sampleAlpha);
      if (trans < 0.015) {
        break;
      }
    }
  }
  return vec4f(scatter, 1.0 - trans);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayCloudsWGSL });
})();
