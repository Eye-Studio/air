// Exact runtime RGB + sunless-policy core. An intentional source evolution must
// be reviewed here, not silently admitted by matching a few call-site strings.
const CORE = `fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool) -> AtmosphereTransport {
  if (u.atmosphereParams.z < 0.5) {
    return AtmosphereTransport(vec3f(0.0), vec3f(1.0));
  }
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let atmosphereThickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let atmosphereRadius = uGravityBodyRadius() + atmosphereThickness;
  let scaleHeight = BODY_ATMOSPHERE_SCALE_HEIGHT;
  let range = intersectGravityBodyShellRange(uCamPos(), rd, atmosphereRadius);
  let pathStart = max(range.x, 0.0);
  var pathEnd = range.y;
  if (maxDist > 0.0) {
    pathEnd = min(pathEnd, maxDist);
  }
  if (pathEnd <= pathStart) { return AtmosphereTransport(vec3f(0.0), vec3f(1.0)); }
  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }
  let path = max(pathEnd - pathStart, 0.0);
  if (path <= 0.0001) {
    return AtmosphereTransport(vec3f(0.0), vec3f(1.0));
  }

  let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
  let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
  let extinction = betaR + betaM;
  let mu = clamp(dot(rd, sunDir), -1.0, 1.0);
  let phaseR = 0.0596831 * (1.0 + mu * mu);
  let g = 0.76;
  let phaseM = 0.0795775 * ((1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * mu, 0.001), 1.5));

  let stepLen = path / 12.0;
  var transView = vec3f(1.0);
  var scatter = vec3f(0.0);
  for (var i = 0; i < 12; i = i + 1) {
    let fi = (f32(i) + 0.5) / 12.0;
    let samplePos = uCamPos() + rd * (pathStart + path * fi);
    let density = atmosphereDensity(samplePos, scaleHeight);
    let segmentTransmittance = exp(-extinction * density * stepLen);
    var odSun = -1.0;
    // A zero source cannot scatter; the ordered view-extinction loop still runs.
    if (solarIrradiance(u.sunDirIntensity.w) > 0.0) {
      odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
    }
    if (odSun >= 0.0) {
      let transSun = exp(-extinction * odSun);
      let scatterCoeff = betaR * phaseR + betaM * phaseM;
      // Exact constant-source integration within this density sample. This
      // avoids left-endpoint over-scattering on optically thick segments.
      let segmentScatter = scatterCoeff / max(extinction, vec3f(1.0e-12)) * (vec3f(1.0) - segmentTransmittance);
      scatter = scatter + transView * transSun * segmentScatter * solarIrradiance(u.sunDirIntensity.w);
    }
    transView = transView * segmentTransmittance;
  }
  return AtmosphereTransport(scatter, transView);
}`;
const OPTICAL = `fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32 {
  let up = normalize(pos - uBodyCenter());
  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);
  if (blocked > 0.0) {
    return -1.0;
  }
  let range = intersectGravityBodyShellRange(pos, sunDir, atmosphereRadius);
  if (range.y <= 0.0) {
    return 0.0;
  }
  let rayLen = max(range.y, 0.0);
  let stepLen = rayLen / 4.0;
  var od = 0.0;
  for (var i = 0; i < 4; i = i + 1) {
    let fi = (f32(i) + 0.5) / 4.0;
    let samplePos = pos + sunDir * rayLen * fi;
    od = od + atmosphereDensity(samplePos, scaleHeight) * stepLen;
  }
  return od;
}`;
const DENSITY = `fn atmosphereDensity(pos: vec3f, scaleHeight: f32) -> f32 {
  let h = max(heightAboveGravityBody(pos), 0.0);
  return exp(-h / scaleHeight);
}`;
const BODY_TRACE = `  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }
`;
const SOLAR = CORE.slice(CORE.indexOf('    var odSun = -1.0;'), CORE.indexOf('    transView = transView * segmentTransmittance;'));
const IDENTITY = 'AtmosphereTransport(vec3f(0.0), vec3f(1.0))';
const STRUCT = 'struct AtmosphereSolarEstimate { value: AtmosphereTransport, phaseValid: bool, }';

/** OFF finite-primary prototype; caller supplies a finite resolved path and a
 * conditionally uniform independent phase in 0..11. In real arithmetic its
 * expectation is the fixed 12-term quadrature, NOT the continuous integral or
 * bit-exact rounded production sum. No RNG, history, HDR-range, motion, quality,
 * performance or registration policy is supplied. Invalid phases require an
 * explicit caller fallback; the appended helper never calls the canonical core.
 */
export function createAtmosphereSolarEstimatorWGSL(source, selector) {
  if (typeof source !== 'string' || typeof selector?.functionRange !== 'function')
    throw TypeError('Actual RGB atmosphere source and function selector required');
  if (/AtmosphereSolarEstimate|integrateAtmosphereSolarStratum/.test(source)) throw Error('Fresh estimator source required');
  if (!/struct\s+AtmosphereTransport\s*\{/.test(source)) throw Error('Actual RGB transport required');
  for (const [name, expected] of [['integrateAtmosphereSegment',CORE],['opticalDepthToSun',OPTICAL],['atmosphereDensity',DENSITY]]) {
    const range=selector.functionRange(source,name);
    if (!Number.isInteger(range.start)||!Number.isInteger(range.end)||source.slice(range.start,range.end)!==expected
      ||range.text!==expected) throw Error('Canonical RGB/sunless atmosphere source drift: '+name);
  }
  const once=(text,a,b)=>{
    if(text.split(a).length!==2)throw Error('Estimator source anchor drift');return text.replace(a,b);
  };
  let helper=once(CORE,'fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool) -> AtmosphereTransport {',
    `fn integrateAtmosphereSolarStratum(rd: vec3f, maxDist: f32, solarStratum: u32) -> AtmosphereSolarEstimate {
  if (solarStratum >= 12u) { return AtmosphereSolarEstimate(${IDENTITY}, false); }`);
  helper=once(helper,'  let localUp = normalize(uCamPos() - uBodyCenter());\n','');
  helper=once(helper,BODY_TRACE,'');
  helper=helper.replaceAll('return '+IDENTITY+';', 'return AtmosphereSolarEstimate('+IDENTITY+', true);');
  helper=once(helper,'  var scatter = vec3f(0.0);',`  var scatter = vec3f(0.0);
  var selectedPosition = vec3f(0.0);
  var selectedTransView = vec3f(1.0);
  var selectedSegmentScatter = vec3f(0.0);`);
  helper=once(helper,SOLAR,`    if (u32(i) == solarStratum) {
      selectedPosition = samplePos;
      selectedTransView = transView;
      let scatterCoeff = betaR * phaseR + betaM * phaseM;
      // Preserve the original segmentScatter expression and association.
      let segmentScatter = scatterCoeff / max(extinction, vec3f(1.0e-12)) * (vec3f(1.0) - segmentTransmittance);
      selectedSegmentScatter = segmentScatter;
    }
`);
  helper=once(helper,'  return AtmosphereTransport(scatter, transView);',`  var odSun = -1.0;
  if (solarIrradiance(u.sunDirIntensity.w) > 0.0) {
    odSun = opticalDepthToSun(selectedPosition, sunDir, atmosphereRadius, scaleHeight);
  }
  if (odSun >= 0.0) {
    let transSun = exp(-extinction * odSun);
    let contribution = selectedTransView * transSun * selectedSegmentScatter * solarIrradiance(u.sunDirIntensity.w);
    scatter = contribution * 12.0;
  }
  return AtmosphereSolarEstimate(AtmosphereTransport(scatter, transView), true);`);
  return source+'\n'+STRUCT+'\n'+helper+'\n';
}
