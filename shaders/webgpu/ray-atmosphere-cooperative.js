/** Cooperative clear-air quadrature from the canonical atmosphere equations. */
(function () {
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

  function createAtmosphereCooperativeEntryWGSL() {
    return `
var<workgroup> atmospherePaths: array<vec2f, 4>;
var<workgroup> atmosphereSamples: array<AtmosphereSampleOptics, 48>;
// Host supplies queryCount/queryAt/storeResult; four rays share one64-lane
// group. No per-frame twelve-layer visibility buffer or nested terrain loop.
@compute @workgroup_size(16, 4, 1)
fn atmosphereCooperativeMain(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let index = group.x * 4u + local.y;
  let active = index < atmosphereCooperativeQueryCount();
  var query = vec4f(0.0);
  if (active) { query = atmosphereCooperativeQueryAt(index); }
  if (local.x == 12u) {
    var path = vec2f(0.0);
    if (active) {
      path = atmosphereQuadratureRange(query.xyz, query.w, -1.0);
      if (path.y > 0.0 && query.w <= 0.0) {
        let up = normalize(uCamPos() - uBodyCenter());
        let bodyHit = intersectGravityBody(uCamPos() + up * SURFACE_RAY_BIAS, query.xyz);
        path = atmosphereQuadratureRange(query.xyz, query.w, bodyHit);
      }
    }
    atmospherePaths[local.y] = path;
  }
  workgroupBarrier();
  let path = atmospherePaths[local.y];
  if (local.x < 12u && active && path.y > 0.0) {
    let rd = query.xyz;
    let sunDir = normalize(u.sunDirIntensity.xyz);
    let thickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
    let fi = (f32(local.x) + 0.5) / 12.0;
    let pos = uCamPos() + rd * (path.x + path.y * fi);
    let up = normalize(pos - uBodyCenter());
    let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);
    var od = -1.0;
    if (blocked <= 0.0) {
      od = atmosphereUnoccludedSunDepth(pos, sunDir, uGravityBodyRadius() + thickness, BODY_ATMOSPHERE_SCALE_HEIGHT);
    }
    atmosphereSamples[local.y * 12u + local.x] = atmosphereSampleOptics(
      atmosphereDensity(pos, BODY_ATMOSPHERE_SCALE_HEIGHT), path.y / 12.0, od, atmosphereQuadratureParameters(rd));
  }
  workgroupBarrier();
  if (local.x == 0u && active) {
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
      let alpha = 1.0 - clamp(dot(transView, vec3f(0.299, 0.587, 0.114)), 0.0, 1.0);
      color = vec4f(scatter, alpha);
    }
    atmosphereCooperativeStoreResult(index, color);
  }
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createAtmosphereQuadratureWGSL, createAtmosphereCooperativeEntryWGSL,
  });
})();
