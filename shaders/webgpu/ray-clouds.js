(function () {
  const CLOUD_PRIMARY_PIXEL_LAYER_FRAC = 0.42;
  const CLOUD_PRIMARY_PIXEL_INTERIOR_MU = 0.82;
  const CLOUD_PRIMARY_PIXEL_LIMB_MU = 0.38;
  const CLOUD_PRIMARY_PIXEL_INTERIOR_FOOTPRINT_FRAC = 0.25;
  const CLOUD_PRIMARY_PIXEL_COVERAGE_MIN = 0.35;

  function rayPrimaryAngularSpread(fovYRadians, resolutionY) {
    const resY = Math.max(Number.isFinite(resolutionY) ? resolutionY : 0, 1);
    const half = 0.5 * (Number.isFinite(fovYRadians) ? fovYRadians : 0);
    if (half <= 0 || half >= Math.PI / 2) return 0;
    return (2 * Math.tan(half)) / resY;
  }

  function cloudPrimaryPixelFilterGate({
    camHeightM,
    cloudBottomM,
    cloudTopM,
    fovDeg,
    resY,
    rayMuUp,
    cloudPathM,
    cloudMidDistM,
  }) {
    if (!(cloudPathM > 0) || !(cloudMidDistM > 0)) {
      return { filterActive: false, pixelCoverage: 1, footprintM: 0 };
    }
    const spread = rayPrimaryAngularSpread((fovDeg * Math.PI) / 180, resY);
    const footprintM = cloudMidDistM * spread;
    const layerThickness = Math.max(cloudTopM - cloudBottomM, 250);
    const footprintGate = footprintM > layerThickness * CLOUD_PRIMARY_PIXEL_LAYER_FRAC;
    const limbContext = camHeightM > cloudBottomM * 0.5 || Math.abs(rayMuUp) < CLOUD_PRIMARY_PIXEL_LIMB_MU;
    const interiorNadir = camHeightM < cloudTopM
      && rayMuUp > CLOUD_PRIMARY_PIXEL_INTERIOR_MU
      && footprintM < layerThickness * CLOUD_PRIMARY_PIXEL_INTERIOR_FOOTPRINT_FRAC;
    const filterActive = footprintGate && limbContext && !interiorNadir;
    const gateFootprint = layerThickness * CLOUD_PRIMARY_PIXEL_LAYER_FRAC;
    const pixelCoverage = filterActive
      ? Math.min(1, Math.max(
        CLOUD_PRIMARY_PIXEL_COVERAGE_MIN,
        gateFootprint / Math.max(footprintM, gateFootprint * 0.25),
      ))
      : 1;
    return {
      filterActive,
      pixelCoverage,
      footprintM,
      spread,
      layerThickness,
      limbContext,
      interiorNadir,
      footprintGate,
    };
  }

  function cloudPrimaryGateGoldenCases() {
    const cloudBottom = 2000;
    const cloudTop = 12_000;
    const camHeight = 800_000;
    const fovDeg = 120;
    const res400 = cloudPrimaryPixelFilterGate({
      camHeightM: camHeight,
      cloudBottomM: cloudBottom,
      cloudTopM: cloudTop,
      fovDeg,
      resY: 400,
      rayMuUp: 0.12,
      cloudPathM: 18_000,
      cloudMidDistM: 750_000,
    });
    const res1600 = cloudPrimaryPixelFilterGate({
      camHeightM: camHeight,
      cloudBottomM: cloudBottom,
      cloudTopM: cloudTop,
      fovDeg,
      resY: 1600,
      rayMuUp: 0.12,
      cloudPathM: 18_000,
      cloudMidDistM: 750_000,
    });
    return {
      orbital800kmRes400: res400,
      orbital800kmRes1600: res1600,
      branchBudgetMaxIntegrationsPerPixel: 1,
      depthSamplesPerIntegration: 3,
    };
  }

  function resolveCloudOptions(cloudTransportOrOptions) {
    if (typeof cloudTransportOrOptions === 'boolean') {
      return { cloudTransport: cloudTransportOrOptions, primarySkyFootprint: true };
    }
    if (!cloudTransportOrOptions || typeof cloudTransportOrOptions !== 'object') {
      throw TypeError('cloudTransport must be boolean');
    }
    if (!Object.hasOwn(cloudTransportOrOptions, 'cloudTransport')) {
      throw TypeError('cloudTransport must be boolean');
    }
    const cloudTransport = cloudTransportOrOptions.cloudTransport;
    if (typeof cloudTransport !== 'boolean') throw TypeError('cloudTransport must be boolean');
    if (!Object.hasOwn(cloudTransportOrOptions, 'primarySkyFootprint')) {
      throw TypeError('Primary sky footprint must be boolean');
    }
    const primarySkyFootprint = cloudTransportOrOptions.primarySkyFootprint;
    if (typeof primarySkyFootprint !== 'boolean') throw TypeError('Primary sky footprint must be boolean');
    return { cloudTransport, primarySkyFootprint };
  }

  function createRayCloudsWGSL(cloudTransportOrOptions = true) {
    const { cloudTransport, primarySkyFootprint } = resolveCloudOptions(cloudTransportOrOptions);
    if (!cloudTransport) {
      return primarySkyFootprint ? `
fn cloudDensityAt(pos: vec3f) -> f32 { return 0.0; }
fn cloudOpticalDepth(pos: vec3f, dir: vec3f, maxDist: f32) -> f32 { return 0.0; }
fn integrateCloudsAlongRay(rd: vec3f, maxDist: f32) -> vec4f { return vec4f(0.0); }
fn integratePrimarySkyClouds(rd: vec3f, stratifyUv: vec2f, maxDist: f32) -> vec4f { return vec4f(0.0); }
fn integrateClouds(rd: vec3f, maxDist: f32) -> vec4f { return vec4f(0.0); }
fn cloudPrimaryStratifyUvFromRay(rd: vec3f) -> vec2f { return vec2f(0.0); }
` : `
fn cloudDensityAt(pos: vec3f) -> f32 { return 0.0; }
fn cloudOpticalDepth(pos: vec3f, dir: vec3f, maxDist: f32) -> f32 { return 0.0; }
fn integrateClouds(rd: vec3f, maxDist: f32) -> vec4f { return vec4f(0.0); }
`;
    }
    if (!primarySkyFootprint) {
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
    return `
const CLOUD_PRIMARY_PIXEL_LAYER_FRAC: f32 = ${CLOUD_PRIMARY_PIXEL_LAYER_FRAC};
const CLOUD_PRIMARY_PIXEL_INTERIOR_MU: f32 = ${CLOUD_PRIMARY_PIXEL_INTERIOR_MU};
const CLOUD_PRIMARY_PIXEL_LIMB_MU: f32 = ${CLOUD_PRIMARY_PIXEL_LIMB_MU};
const CLOUD_PRIMARY_PIXEL_INTERIOR_FOOTPRINT_FRAC: f32 = ${CLOUD_PRIMARY_PIXEL_INTERIOR_FOOTPRINT_FRAC};
const CLOUD_PRIMARY_PIXEL_COVERAGE_MIN: f32 = ${CLOUD_PRIMARY_PIXEL_COVERAGE_MIN};

fn cloudRadialFiniteOr(value: f32, fallback: f32) -> f32 {
  return select(fallback, value, (value == value) && (abs(value) < 1.0e30));
}

fn rayPrimaryAngularSpread(fovYRadians: f32, resolutionY: f32) -> f32 {
  let resY = max(cloudRadialFiniteOr(resolutionY, 0.0), 1.0);
  let half = 0.5 * cloudRadialFiniteOr(fovYRadians, 0.0);
  if (half <= 0.0 || half >= 1.5707963267948966) {
    return 0.0;
  }
  return 2.0 * tan(half) / resY;
}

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

fn cloudPrimaryShellPath(rd: vec3f, maxDist: f32) -> vec3f {
  let cloudBottom = u.cloudLayer.y;
  let cloudTop = max(u.cloudLayer.z, cloudBottom + 250.0);
  let outerRadius = uGravityBodyRadius() + cloudTop;
  let range = intersectGravityBodyShellRange(uCamPos(), rd, outerRadius);
  if (range.y <= 0.0) {
    return vec3f(0.0);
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
  return vec3f(pathStart, path, pathStart + 0.5 * path);
}

fn cloudPrimaryStratifyUvFromRay(rd: vec3f) -> vec2f {
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let tangents = uEyeProjectionTangents();
  let legacy = max(abs(tangents.x), max(abs(tangents.y), max(abs(tangents.z), abs(tangents.w)))) < 1.0e-8;
  if (legacy) {
    let fovScale = max(tan(radians(uFov()) * 0.5), 1.0e-6);
    let x = dot(rd - forward, right) / fovScale;
    let y = dot(rd - forward, up) / fovScale;
    return vec2f(x, -y);
  }
  let res = uResolution();
  let denom = max(dot(forward, rd) * res.y, 1.0e-4);
  let x = dot(rd - forward, right) * res.x / denom;
  let y = dot(rd - forward, up) * res.y / denom;
  return vec2f(x, -y);
}

fn cloudPrimaryPixelFilterActiveFromShell(rd: vec3f, shell: vec3f) -> bool {
  if (u.atmosphereParams.z < 0.5 || u.cloudLayer.x < 0.5 || u.cloudLayer.w <= 0.0001) {
    return false;
  }
  let path = shell.y;
  if (path <= 0.0001) {
    return false;
  }
  let cloudBottom = u.cloudLayer.y;
  let cloudTop = max(u.cloudLayer.z, cloudBottom + 250.0);
  let layerThickness = max(cloudTop - cloudBottom, 250.0);
  let spread = rayPrimaryAngularSpread(radians(uFov()), uResolution().y);
  let footprintMeters = shell.z * spread;
  let camHeight = max(heightAboveGravityBody(uCamPos()), 0.0);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let rayMuUp = dot(rd, localUp);
  let footprintGate = footprintMeters > layerThickness * CLOUD_PRIMARY_PIXEL_LAYER_FRAC;
  let limbContext = camHeight > cloudBottom * 0.5 || abs(rayMuUp) < CLOUD_PRIMARY_PIXEL_LIMB_MU;
  let interiorNadir = camHeight < cloudTop
    && rayMuUp > CLOUD_PRIMARY_PIXEL_INTERIOR_MU
    && footprintMeters < layerThickness * CLOUD_PRIMARY_PIXEL_INTERIOR_FOOTPRINT_FRAC;
  return footprintGate && limbContext && !interiorNadir;
}

fn cloudPrimaryRadialPixelCoverage(footprintMeters: f32, layerThickness: f32) -> f32 {
  let gateFootprint = layerThickness * CLOUD_PRIMARY_PIXEL_LAYER_FRAC;
  return clamp(
    gateFootprint / max(footprintMeters, gateFootprint * 0.25),
    CLOUD_PRIMARY_PIXEL_COVERAGE_MIN,
    1.0,
  );
}

fn cloudPrimaryRepresentativeDirection(rd: vec3f, stratifyUv: vec2f, maxDist: f32) -> vec3f {
  let spread = rayPrimaryAngularSpread(radians(uFov()), uResolution().y);
  let delta = (uCamRight() * stratifyUv.x + uCamUp() * stratifyUv.y) * spread * 0.5;
  return normalize(rd + delta);
}

fn cloudPremultipliedPixelCoverage(layer: vec4f, coverage: f32) -> vec4f {
  let cover = clamp(coverage, 0.0, 1.0);
  return vec4f(layer.rgb * cover, layer.a * cover);
}

fn integrateCloudsAlongRayWithShell(rd: vec3f, shell: vec3f, maxDist: f32) -> vec4f {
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
  let pathStart = shell.x;
  let path = shell.y;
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

fn integrateCloudsAlongRay(rd: vec3f, maxDist: f32) -> vec4f {
  let shell = cloudPrimaryShellPath(rd, maxDist);
  return integrateCloudsAlongRayWithShell(rd, shell, maxDist);
}

fn integratePrimarySkyClouds(rd: vec3f, stratifyUv: vec2f, maxDist: f32) -> vec4f {
  let shell = cloudPrimaryShellPath(rd, maxDist);
  if (!cloudPrimaryPixelFilterActiveFromShell(rd, shell)) {
    return integrateCloudsAlongRayWithShell(rd, shell, maxDist);
  }
  let cloudBottom = u.cloudLayer.y;
  let cloudTop = max(u.cloudLayer.z, cloudBottom + 250.0);
  let layerThickness = max(cloudTop - cloudBottom, 250.0);
  let spread = rayPrimaryAngularSpread(radians(uFov()), uResolution().y);
  let footprintMeters = shell.z * spread;
  let marchRd = cloudPrimaryRepresentativeDirection(rd, stratifyUv, maxDist);
  let marchShell = cloudPrimaryShellPath(marchRd, maxDist);
  let layer = integrateCloudsAlongRayWithShell(marchRd, marchShell, maxDist);
  let coverage = cloudPrimaryRadialPixelCoverage(footprintMeters, layerThickness);
  return cloudPremultipliedPixelCoverage(layer, coverage);
}

fn integrateClouds(rd: vec3f, maxDist: f32) -> vec4f {
  return integrateCloudsAlongRay(rd, maxDist);
}
`;
  }

  const api = {
    rayPrimaryAngularSpread,
    cloudPrimaryPixelFilterGate,
    cloudPrimaryGateGoldenCases,
    CLOUD_PRIMARY_PIXEL_LAYER_FRAC,
    CLOUD_PRIMARY_PIXEL_COVERAGE_MIN,
    createRayCloudsWGSL,
  };

  window.EngineRayClouds = api;
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayCloudsWGSL });
})();