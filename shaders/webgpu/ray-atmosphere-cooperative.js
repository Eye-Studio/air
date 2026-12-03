/** Cooperative clear-air quadrature from the canonical atmosphere equations. */
(function () {
  function getAtmosphereCooperativeDispatch(width, height, maxGroups = 65535) {
    if (![width, height, maxGroups].every(value => Number.isSafeInteger(value) && value > 0)) {
      throw RangeError('Positive integer atmosphere dimensions/device limit required');
    }
    const queryCount = width * height;
    if (!Number.isSafeInteger(queryCount) || queryCount > 0xffffffff) throw RangeError('Atmosphere query index overflow');
    const groupsX = Math.ceil(width / 4);
    const groupsY = Math.ceil(Math.ceil(queryCount / 4) / groupsX);
    if (groupsX > maxGroups || groupsY > maxGroups) throw RangeError('Atmosphere dispatch exceeds device group limit');
    return Object.freeze({ groupsX, groupsY, groupsZ: 1, queryCount });
  }

  function splitOnce(source, marker) {
    const index = source.indexOf(marker);
    if (index < 0 || source.indexOf(marker, index + marker.length) >= 0) {
      throw Error(`Atmosphere quadrature policy changed: ${marker}`);
    }
    return [source.slice(0, index), source.slice(index + marker.length)];
  }

  function createAtmosphereQuadratureWGSL() {
    const root = window.EngineShaderChunks.webgpuRay;
    const range = window.EngineWgslModuleSelector.functionRange;
    const source = root.createRayAtmosphereWGSL();
    const solar = range(source, 'opticalDepthToSun').text;
    const integration = range(source, 'integrateAtmosphereSegment').text;
    const solarBody = splitOnce(solar, '  let range = intersectGravityBodyShellRange')[1];
    const prefix = splitOnce(integration, '  let atmosphereThickness =')[1];
    const [path, rest] = splitOnce(prefix, '  let betaR =');
    const [coefficients] = splitOnce(rest, '  let stepLen = path / 12.0;');
    const traceBlock = `  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }`;
    const [beforeTrace, afterTrace] = splitOnce(path, traceBlock);
    const clippedPath = (beforeTrace + `  if (bodyHit > 0.0) { pathEnd = min(pathEnd, bodyHit); }` + afterTrace)
      .replaceAll('return vec4f(0.0);', 'return vec2f(0.0);');
    const sample = splitOnce(integration, '    let segmentTransmittance =')[1];
    const [sampleBody] = splitOnce(sample, '      scatter = scatter +');
    const [transmission, scatter] = splitOnce(sampleBody, '      let transSun =');
    const [transmissionExpression] = splitOnce(transmission, '\n    let odSun =');
    const [scatterExpression] = splitOnce(scatter, '      let scatterCoeff = betaR * phaseR + betaM * phaseM;');
    const segmentScatter = splitOnce(scatter, '      let segmentScatter =')[1];
    return `${range(source, 'atmosphereDensity').text}
fn atmosphereUnoccludedSunDepth(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32 {
  let range = intersectGravityBodyShellRange${solarBody}
struct AtmosphereQuadratureParameters {
  extinction: vec3f, scatterCoefficient: vec3f, irradiance: f32,
}
struct AtmosphereSampleOptics {
  transmittance: vec3f, sunTransmittance: vec3f, segmentScatter: vec3f, illuminated: u32,
}
fn atmosphereQuadratureRange(rd: vec3f, maxDist: f32, bodyHit: f32) -> vec2f {
  if (u.atmosphereParams.z < 0.5) { return vec2f(0.0); }
  let atmosphereThickness =${clippedPath}
  return vec2f(pathStart, path);
}
fn atmosphereQuadratureParameters(rd: vec3f) -> AtmosphereQuadratureParameters {
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let betaR =${coefficients}
  return AtmosphereQuadratureParameters(extinction, betaR * phaseR + betaM * phaseM, solarIrradiance(u.sunDirIntensity.w));
}
fn atmosphereSampleOptics(density: f32, stepLen: f32, odSun: f32, parameters: AtmosphereQuadratureParameters) -> AtmosphereSampleOptics {
  let extinction = parameters.extinction;
  let scatterCoeff = parameters.scatterCoefficient;
  let segmentTransmittance =${transmissionExpression}
  var optics = AtmosphereSampleOptics(segmentTransmittance, vec3f(0.0), vec3f(0.0), 0u);
  if (odSun >= 0.0) {
    let transSun =${scatterExpression}
    let segmentScatter =${segmentScatter}
    optics.sunTransmittance = transSun;
    optics.segmentScatter = segmentScatter;
    optics.illuminated = 1u;
  }
  return optics;
}
`;
  }

  function createAtmosphereCooperativeEntryWGSL({ skyQueries = false } = {}) {
    if (typeof skyQueries !== 'boolean') throw TypeError('skyQueries must be boolean');
    const integration = window.EngineWgslModuleSelector.functionRange(
      window.EngineShaderChunks.webgpuRay.createRayAtmosphereWGSL(), 'integrateAtmosphereSegment').text;
    const [, afterAlpha] = splitOnce(integration, '  let alpha =');
    const [alphaExpression] = splitOnce(afterAlpha, '\n  return vec4f(scatter, alpha);');
    return `
var<workgroup> atmospherePaths: array<vec2f, 4>;
var<workgroup> atmosphereSamples: array<AtmosphereSampleOptics, 48>;
${skyQueries ? 'var<workgroup> atmosphereBodyHits: array<f32, 4>;\nvar<workgroup> atmosphereSunDepths: array<f32, 4>;\n' : ''}
// Host supplies queryCount/groupWidth/queryAt/storeResult; four rays share one64-lane
// group. No per-frame twelve-layer visibility buffer or nested terrain loop.
@compute @workgroup_size(16, 4, 1)
fn atmosphereCooperativeMain(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let groupsPerRow = max(1u, atmosphereCooperativeGroupWidth());
  let index = (group.y * groupsPerRow + group.x) * 4u + local.y;
  let inBounds = index < atmosphereCooperativeQueryCount();
  var query = vec4f(0.0);
  if (inBounds) { query = atmosphereCooperativeQueryAt(index); }
  if (local.x == 12u) {
    var path = vec2f(0.0);
    var bodyHit = -1.0;
    if (inBounds && query.w != -2.0) {
      path = atmosphereQuadratureRange(query.xyz, query.w, -1.0);
      if (${skyQueries ? 'query.w < 0.0' : 'path.y > 0.0 && query.w <= 0.0'}) {
        let up = normalize(uCamPos() - uBodyCenter());
        bodyHit = intersectGravityBody(uCamPos() + up * SURFACE_RAY_BIAS, query.xyz);
        path = atmosphereQuadratureRange(query.xyz, query.w, bodyHit);
      }
    }
    atmospherePaths[local.y] = path;
${skyQueries ? '    atmosphereBodyHits[local.y] = bodyHit;\n' : ''}
  }
${skyQueries ? '  if (local.x == 13u) { atmosphereSunDepths[local.y] = 0.0; }\n' : ''}
  workgroupBarrier();
  let path = atmospherePaths[local.y];
${skyQueries ? '  let cameraSunTask = local.x == 13u && inBounds && query.w < 0.0 && query.w != -2.0 && u.atmosphereParams.z > 0.5;\n' : ''}
  if ((local.x < 12u && inBounds && path.y > 0.0)${skyQueries ? ' || cameraSunTask' : ''}) {
    let rd = query.xyz;
    let sunDir = normalize(u.sunDirIntensity.xyz);
    let thickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
    let fi = (f32(local.x) + 0.5) / 12.0;
    var pos = uCamPos() + rd * (path.x + path.y * fi);
${skyQueries ? '    if (cameraSunTask) { pos = uCamPos() + normalize(uCamPos() - uBodyCenter()) * SURFACE_RAY_BIAS; }\n' : ''}
    let up = normalize(pos - uBodyCenter());
    let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);
    var od = -1.0;
    if (blocked <= 0.0) {
      od = atmosphereUnoccludedSunDepth(pos, sunDir, uGravityBodyRadius() + thickness, BODY_ATMOSPHERE_SCALE_HEIGHT);
    }
${skyQueries ? '    if (cameraSunTask) { atmosphereSunDepths[local.y] = od; } else {\n' : ''}
    atmosphereSamples[local.y * 12u + local.x] = atmosphereSampleOptics(
      atmosphereDensity(pos, BODY_ATMOSPHERE_SCALE_HEIGHT), path.y / 12.0, od, atmosphereQuadratureParameters(rd));
${skyQueries ? '    }\n' : ''}
  }
  workgroupBarrier();
  if (local.x == 0u && inBounds) {
    var color = vec4f(0.0);
    if (path.y > 0.0) {
      var transView = vec3f(1.0);
      var scatter = vec3f(0.0);
      let parameters = atmosphereQuadratureParameters(query.xyz);
      for (var i = 0u; i < 12u; i++) {
        let optics = atmosphereSamples[local.y * 12u + i];
        if (optics.illuminated != 0u) {
          scatter = scatter + transView * optics.sunTransmittance * optics.segmentScatter * parameters.irradiance;
        }
        transView = transView * optics.transmittance;
      }
      let alpha =${alphaExpression}
      color = vec4f(scatter, alpha);
    }
    atmosphereCooperativeStoreResult(index, color);
  }
}
`;
  }

  // Shared browser/native segment module. This writes scattering/transmission,
  // not the final lit scene; a host must not replace its compositor with it.
  function assembleCooperativePass(baseSource, capabilities, composite = null) {
    const selector = window.EngineWgslModuleSelector;
    if (typeof baseSource !== 'string') throw TypeError('Atmosphere base module required');
    if (capabilities?.worldGeometry !== true || capabilities?.primaryWater !== false) {
      throw TypeError('Cooperative primary atmosphere requires explicit dry-world capabilities');
    }
    for (const name of ['atmosphereMain', 'loadPrimaryHit', 'proCameraRay', 'proPixelCoord']) {
      selector.functionRange(baseSource, name);
    }
    let quadrature = createAtmosphereQuadratureWGSL();
    const density = selector.functionRange(quadrature, 'atmosphereDensity');
    quadrature = quadrature.slice(0, density.start) + quadrature.slice(density.end);
    const callbacks = `
fn atmosphereCooperativeQueryCount() -> u32 {
  return u32(uResolution().x) * u32(uResolution().y);
}
fn atmosphereCooperativeGroupWidth() -> u32 {
  return max(1u, (u32(uResolution().x) + 3u) / 4u);
}
fn atmosphereCooperativePixel(index: u32) -> vec2i {
  let width = u32(uResolution().x);
  return proPixelCoord(vec3u(index % width, index / width, 0u));
}
fn atmosphereCooperativeQueryAt(index: u32) -> vec4f {
  let pixel = atmosphereCooperativePixel(index);
  let hit = loadPrimaryHit(pixel);
  let rd = proCameraRay(proScreenUv(pixel, textureDimensions(gbufHit0)), vec2f(0.0), 0.0);
  return vec4f(rd, select(hit.t, -2.0, hit.isRing > 0.5));
}
`;
    const store = composite?.store || `fn atmosphereCooperativeStoreResult(index: u32, color: vec4f) {
  textureStore(fxColor, atmosphereCooperativePixel(index), color);
}`;
    let entry = createAtmosphereCooperativeEntryWGSL({ skyQueries: composite !== null });
    let entryPoint = 'atmosphereCooperativeMain';
    if (composite) {
      const original = selector.functionRange(baseSource, 'atmosphereMain');
      baseSource = baseSource.slice(0, original.start) + original.text.replace('fn atmosphereMain(', 'fn atmosphereLegacyMain(')
        + baseSource.slice(original.end);
      entry = entry.replace('fn atmosphereCooperativeMain(', 'fn atmosphereMain(');
      entryPoint = 'atmosphereMain';
    }
    return selector.selectStageModuleSource(baseSource + quadrature + callbacks + store
      + (composite?.helpers || '') + entry, entryPoint);
  }

  function createAtmosphereCooperativeSegmentPassWGSL(baseSource, capabilities) {
    return assembleCooperativePass(baseSource, capabilities);
  }

  function createAtmosphereResolvedSkyWGSL(functionName = 'getPrimarySkyColorResolved', { stellarRadiometry = false } = {}) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(functionName)) throw TypeError('Resolved sky function name');
    if (typeof stellarRadiometry !== 'boolean') throw TypeError('Stellar radiometry must be boolean');
    const root = window.EngineShaderChunks.webgpuRay;
    const range = window.EngineWgslModuleSelector.functionRange;
    let sky = range(root.createRaySkyWGSL({ stellarRadiometry, primarySkyFootprint: false }), 'getSkyColorInternal').text;
    const signature = sky.includes('stratifyUv: vec2f')
      ? 'fn getSkyColorInternal(rd: vec3f, allowClouds: f32, stratifyUv: vec2f) -> vec3f {'
      : 'fn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {';
    const [beforeSky, afterSky] = splitOnce(sky, signature);
    sky = beforeSky + `fn ${functionName}(rd: vec3f, atmosphere: vec4f, skyQueries: vec2f) -> vec3f {` + afterSky;
    const [beforeBody, afterBody] = splitOnce(sky, '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);');
    sky = beforeBody + '  let bodyBlockRay = skyQueries.x;' + afterBody;
    const [beforeSun, afterSun] = splitOnce(sky, '    let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);');
    sky = beforeSun + '    let sunViewOd = skyQueries.y;' + afterSun;
    const [beforeAtmosphere, afterAtmosphere] = splitOnce(sky, '  // Reuse the identical body query above; positive roots clip the same segment.\n  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);\n');
    sky = beforeAtmosphere + afterAtmosphere;
    const primaryCloudBlock = `  if (allowClouds > 0.5) {
    let clouds = integratePrimarySkyClouds(rd, stratifyUv, -1.0);
    sky = sky * (1.0 - clouds.a) + clouds.rgb;
  }`;
    const legacyCloudBlock = `  if (allowClouds > 0.5) {
    let clouds = integrateClouds(rd, -1.0);
    sky = sky * (1.0 - clouds.a) + clouds.rgb;
  }`;
    const cloudBlock = sky.includes('integratePrimarySkyClouds(rd, stratifyUv') ? primaryCloudBlock : legacyCloudBlock;
    const [beforeClouds, afterClouds] = splitOnce(sky, cloudBlock);
    sky = beforeClouds + afterClouds;
    return sky;
  }

  function createAtmosphereCooperativeCompositePassWGSL(baseSource, capabilities) {
    if (capabilities?.clouds !== false || capabilities?.primarySkyDeferred !== true) {
      throw TypeError('Clear-air compositor requires explicit clouds=false and deferred primary sky');
    }
    const root = window.EngineShaderChunks.webgpuRay;
    const range = window.EngineWgslModuleSelector.functionRange;
    const sky = createAtmosphereResolvedSkyWGSL('getPrimarySkyColorResolved',
      {stellarRadiometry:capabilities.stellarRadiometry === true});
    const effects = range(root.createRayProEffectsAtmosWGSL(), 'applyProEffectsAtmos').text;
    const [, glow] = splitOnce(effects, '  let lum =');
    const helpers = sky + `
fn applyCooperativeAtmosphereEffects(rd: vec3f, hit1: Hit, baseColor: vec3f, atmosphereLayer: vec4f) -> vec3f {
  var color = baseColor;
  if (hit1.t > 0.0 && u.atmosphereParams.z > 0.5 && hit1.isRing < 0.5) {
    color = color * (1.0 - atmosphereLayer.a) + atmosphereLayer.rgb;
  }
  let lum =${glow}
`;
    const store = `
fn atmosphereCooperativeStoreResult(index: u32, atmosphereLayer: vec4f) {
  let pixel = atmosphereCooperativePixel(index);
  let hit = loadPrimaryHit(pixel);
  let rd = proCameraRay(proScreenUv(pixel, textureDimensions(gbufHit0)), vec2f(0.0), 0.0);
  var color = textureLoad(fxTemp, pixel).rgb;
  let skyQueries = vec2f(atmosphereBodyHits[index % 4u], atmosphereSunDepths[index % 4u]);
  if (hit.t < 0.0) { color = quantizeToF16(getPrimarySkyColorResolved(rd, atmosphereLayer, skyQueries)); }
  // This module requires a dry-world capability, not a runtime water bypass.
  color = applyCooperativeAtmosphereEffects(rd, hit, color, atmosphereLayer);
  textureStore(fxColor, pixel, vec4f(color, 1.0));
}
`;
    return assembleCooperativePass(baseSource, capabilities, { store, helpers });
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createAtmosphereQuadratureWGSL, createAtmosphereCooperativeEntryWGSL,
    createAtmosphereCooperativeSegmentPassWGSL, getAtmosphereCooperativeDispatch,
    createAtmosphereCooperativeCompositePassWGSL,
    createAtmosphereResolvedSkyWGSL,
  });
})();
