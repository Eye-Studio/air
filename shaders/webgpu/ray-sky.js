(function () {
  function createRaySkyWGSL({
    proPrimarySkyMiss = false,
    pointDiffuseSky = false,
    stellarRadiometry = false,
    primarySkyFootprint = false,
  } = {}) {
    if (typeof proPrimarySkyMiss !== 'boolean') throw TypeError('Pro primary sky must be boolean');
    if (typeof pointDiffuseSky !== 'boolean') throw TypeError('Point diffuse sky must be boolean');
    if (typeof stellarRadiometry !== 'boolean') throw TypeError('Stellar radiometry must be boolean');
    if (typeof primarySkyFootprint !== 'boolean') throw TypeError('Primary sky footprint must be boolean');
    if (proPrimarySkyMiss && !primarySkyFootprint) throw TypeError('Pro primary sky requires primary footprint');
    let source = primarySkyFootprint ? `
fn getSkyColorInternal(rd: vec3f, allowClouds: f32, stratifyUv: vec2f) -> vec3f {
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
  let skyVisible = select(1.0, 0.0, bodyBlockRay > 0.0);
  let sunMuSigned = dot(rd, sunDir);
  let sunVisible = sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir) * skyVisible;
  let cameraSunFade = 1.0 - sunVisible * 0.55;
  let stars = getStarField(rotateY(rd, uSkyRotation())) * skyVisible * cameraSunFade;
  let atmosphereThicknessForGlow = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let camHeight = max(heightAboveGravityBody(uCamPos()), 0.0);
  var cameraInAtmosphere = 0.0;
  if (u.atmosphereParams.z > 0.5) {
    cameraInAtmosphere = 1.0 - smoothstep(atmosphereThicknessForGlow * 0.85, atmosphereThicknessForGlow * 1.25, camHeight);
  }
  let atmosphereRadiusForSun = uGravityBodyRadius() + atmosphereThicknessForGlow;
  let scaleHeightForSun = BODY_ATMOSPHERE_SCALE_HEIGHT;
  var sunViewTransmittance = vec3f(1.0);
  if (u.atmosphereParams.z > 0.5) {
    let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);
    let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
    let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
    if (sunViewOd < 0.0) {
      sunViewTransmittance = vec3f(0.0);
    } else {
      sunViewTransmittance = exp(-(betaR + betaM * 0.35) * sunViewOd);
    }
  }
  let sunViewLuma = dot(sunViewTransmittance, vec3f(0.299, 0.587, 0.114));
  var disk = 0.0;
  if (u.atmosphereParams.x > 0.5 && sunVisible > 0.001) {
    let c0 = cos(max(u.atmosphereParams.y * 2.0, 0.001));
    let c1 = cos(max(u.atmosphereParams.y, 0.0005));
    disk = smoothstep(c0, c1, sunMuSigned) * sunVisible;
  }
  let sunAngle = acos(clamp(sunMuSigned, -1.0, 1.0));
  let sunAir = 1.0 / max(dot(sunDir, localUp) + 0.12, 0.08);
  let airGlowAttenuation = 1.0 / (1.0 + u.atmosphereParams.w * u.atmosphereColor.x * sunAir * 0.85);
  let apertureGlow = clamp(0.40 + uAperture() * 2.20, 0.40, 1.35);
  let glowSetting = clamp(0.28 + uGlowStrength() * 1.45, 0.28, 1.45);
  let frameGlow = sunInCameraFrame(sunDir);
  let visibilityGlow = pow(clamp(sunVisible * frameGlow, 0.0, 1.0), 0.90);
  let glareRadius = max(u.atmosphereParams.y * mix(18.0, 56.0, apertureGlow), 0.032);
  let core = exp(-pow(sunAngle / max(glareRadius * 0.50, 0.001), 2.0)) * 3.20;
  let veil = exp(-pow(sunAngle / max(glareRadius * 1.25, 0.001), 1.45)) * 1.10;
  let skirt = exp(-pow(sunAngle / max(glareRadius * 3.20, 0.001), 1.14)) * 0.18;
  let sunGlare = (core + veil + skirt) * visibilityGlow * apertureGlow * glowSetting * airGlowAttenuation * sunViewLuma;
  let rawSunDisk = sunViewTransmittance * (disk * 12.0 + sunGlare) * u.sunDirIntensity.w;
  if (u.atmosphereParams.z < 0.5) {
    return stars + rawSunDisk + orbitalRingSkyGlow(rd, uCamPos());
  }

  // Reuse the identical body query above; positive roots clip the same segment.
  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);
  let sunDisk = sunViewTransmittance * (disk * 12.0 + sunGlare) * u.sunDirIntensity.w;
  var sky = stars * (1.0 - atmosphere.a) + atmosphere.rgb + sunDisk;
  if (allowClouds > 0.5) {
    let clouds = integratePrimarySkyClouds(rd, stratifyUv, -1.0);
    sky = sky * (1.0 - clouds.a) + clouds.rgb;
  }
  sky = sky + orbitalRingSkyGlow(rd, uCamPos());
  return sky;
}

fn getSkyColor(rd: vec3f) -> vec3f {
  return getSkyColorInternal(rd, 0.0, vec2f(0.0));
}

fn getDiffuseSkyColor(rd: vec3f) -> vec3f {
  if (u.atmosphereParams.z < 0.5) {
    return vec3f(0.0);
  }
  let atmosphere = integrateAtmosphere(rd, -1.0);
  return atmosphere.rgb;
}

fn getPrimarySkyColor(rd: vec3f) -> vec3f {
  return getSkyColorInternal(rd, 1.0, cloudPrimaryStratifyUvFromRay(rd));
}

fn getPrimarySkyColorAt(rd: vec3f, baseUv: vec2f) -> vec3f {
  return getSkyColorInternal(rd, 1.0, baseUv);
}

fn atmosphereVolumeToSurface(rd: vec3f, maxDist: f32) -> vec4f {
  return integrateAtmosphere(rd, maxDist);
}
` : `
fn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
  let skyVisible = select(1.0, 0.0, bodyBlockRay > 0.0);
  let sunMuSigned = dot(rd, sunDir);
  let sunVisible = sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir) * skyVisible;
  let cameraSunFade = 1.0 - sunVisible * 0.55;
  let stars = getStarField(rotateY(rd, uSkyRotation())) * skyVisible * cameraSunFade;
  let atmosphereThicknessForGlow = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let camHeight = max(heightAboveGravityBody(uCamPos()), 0.0);
  var cameraInAtmosphere = 0.0;
  if (u.atmosphereParams.z > 0.5) {
    cameraInAtmosphere = 1.0 - smoothstep(atmosphereThicknessForGlow * 0.85, atmosphereThicknessForGlow * 1.25, camHeight);
  }
  let atmosphereRadiusForSun = uGravityBodyRadius() + atmosphereThicknessForGlow;
  let scaleHeightForSun = BODY_ATMOSPHERE_SCALE_HEIGHT;
  var sunViewTransmittance = vec3f(1.0);
  if (u.atmosphereParams.z > 0.5) {
    let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);
    let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
    let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
    if (sunViewOd < 0.0) {
      sunViewTransmittance = vec3f(0.0);
    } else {
      sunViewTransmittance = exp(-(betaR + betaM * 0.35) * sunViewOd);
    }
  }
  let sunViewLuma = dot(sunViewTransmittance, vec3f(0.299, 0.587, 0.114));
  var disk = 0.0;
  if (u.atmosphereParams.x > 0.5 && sunVisible > 0.001) {
    let c0 = cos(max(u.atmosphereParams.y * 2.0, 0.001));
    let c1 = cos(max(u.atmosphereParams.y, 0.0005));
    disk = smoothstep(c0, c1, sunMuSigned) * sunVisible;
  }
  let sunAngle = acos(clamp(sunMuSigned, -1.0, 1.0));
  let sunAir = 1.0 / max(dot(sunDir, localUp) + 0.12, 0.08);
  let airGlowAttenuation = 1.0 / (1.0 + u.atmosphereParams.w * u.atmosphereColor.x * sunAir * 0.85);
  let apertureGlow = clamp(0.40 + uAperture() * 2.20, 0.40, 1.35);
  let glowSetting = clamp(0.28 + uGlowStrength() * 1.45, 0.28, 1.45);
  let frameGlow = sunInCameraFrame(sunDir);
  let visibilityGlow = pow(clamp(sunVisible * frameGlow, 0.0, 1.0), 0.90);
  let glareRadius = max(u.atmosphereParams.y * mix(18.0, 56.0, apertureGlow), 0.032);
  let core = exp(-pow(sunAngle / max(glareRadius * 0.50, 0.001), 2.0)) * 3.20;
  let veil = exp(-pow(sunAngle / max(glareRadius * 1.25, 0.001), 1.45)) * 1.10;
  let skirt = exp(-pow(sunAngle / max(glareRadius * 3.20, 0.001), 1.14)) * 0.18;
  let sunGlare = (core + veil + skirt) * visibilityGlow * apertureGlow * glowSetting * airGlowAttenuation * sunViewLuma;
  let rawSunDisk = sunViewTransmittance * (disk * 12.0 + sunGlare) * u.sunDirIntensity.w;
  if (u.atmosphereParams.z < 0.5) {
    return stars + rawSunDisk + orbitalRingSkyGlow(rd, uCamPos());
  }

  // Reuse the identical body query above; positive roots clip the same segment.
  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);
  let sunDisk = sunViewTransmittance * (disk * 12.0 + sunGlare) * u.sunDirIntensity.w;
  var sky = stars * (1.0 - atmosphere.a) + atmosphere.rgb + sunDisk;
  if (allowClouds > 0.5) {
    let clouds = integrateClouds(rd, -1.0);
    sky = sky * (1.0 - clouds.a) + clouds.rgb;
  }
  sky = sky + orbitalRingSkyGlow(rd, uCamPos());
  return sky;
}

fn getSkyColor(rd: vec3f) -> vec3f {
  return getSkyColorInternal(rd, 0.0);
}

fn getDiffuseSkyColor(rd: vec3f) -> vec3f {
  if (u.atmosphereParams.z < 0.5) {
    return vec3f(0.0);
  }
  let atmosphere = integrateAtmosphere(rd, -1.0);
  return atmosphere.rgb;
}

fn getPrimarySkyColor(rd: vec3f) -> vec3f {
  return getSkyColorInternal(rd, 1.0);
}

fn atmosphereVolumeToSurface(rd: vec3f, maxDist: f32) -> vec4f {
  return integrateAtmosphere(rd, maxDist);
}
`;
    if (stellarRadiometry) {
      source = source.replace('  let cameraSunFade = 1.0 - sunVisible * 0.55;\n', '')
        .replace(' * skyVisible * cameraSunFade;', ' * skyVisible;');
    }
    if (pointDiffuseSky) {
      source += `
fn getDiffuseSkyColorAt(origin: vec3f, rd: vec3f) -> vec3f {
  if (u.atmosphereParams.z < 0.5) { return vec3f(0.0); }
  return integrateAtmosphereSegmentAt(origin, rd, -1.0, true).rgb;
}
`;
    }
    if (!proPrimarySkyMiss) return source;
    const signature = primarySkyFootprint
      ? 'fn getSkyColorInternal(rd: vec3f, allowClouds: f32, stratifyUv: vec2f) -> vec3f {'
      : 'fn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {';
    const bodyQuery = '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);';
    const start = source.indexOf(signature), end = source.indexOf('\nfn getSkyColor(rd:', start);
    if (start < 0 || end < 0 || source.split(bodyQuery).length !== 2) throw Error('Primary sky ray policy changed');
    const missHeader = primarySkyFootprint
      ? 'fn getPrimarySkyColorFromProMiss(rd: vec3f) -> vec3f {\n  let allowClouds = 1.0;\n  let stratifyUv = cloudPrimaryStratifyUvFromRay(rd);'
      : 'fn getPrimarySkyColorFromProMiss(rd: vec3f) -> vec3f {\n  let allowClouds = 1.0;';
    const resolved = source.slice(start, end).replace(signature, missHeader)
      .replace(bodyQuery, '  var bodyBlockRay = -1.0;\n  if (uGravityBodyRadius() <= 1.0) {\n    bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);\n  }');
    return source + resolved;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRaySkyWGSL });
})();