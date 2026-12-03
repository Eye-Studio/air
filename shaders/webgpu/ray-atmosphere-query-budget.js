(function () {
  function once(source, before, after) {
    if (source.split(before).length !== 2) throw Error('Atmosphere query-budget policy drift: ' + before);
    return source.replace(before, after);
  }

  /** Opt-in finite primary segment only. No density/step/geometry change.
   * Real-arithmetic skipped visibility error is bounded by the spent positive
   * contribution. Fixed-point charges round up; a separate unoccluded bound
   * reserves accumulation error and most of the requested budget as headroom.
   * actual HDR/runtime gates still qualify finite-precision implementations.
   */
  function build(source, budget, { primaryMiss = false, finiteAllElevationsQA = false } = {}) {
    if (typeof source !== 'string' || !Number.isFinite(budget) || budget < 0 || budget > 1e-4)
      throw TypeError('Bounded atmosphere source and budget in 0..1e-4 required');
    if (budget === 0) return source;
    if (source.includes('integrateAtmosphereSegmentBounded')) throw Error('Atmosphere query budget already applied');
    const range = window.EngineWgslModuleSelector.functionRange;
    let optical = range(source, 'opticalDepthToSun').text;
    optical = once(optical, 'fn opticalDepthToSun(', 'fn opticalDepthToSunUnoccluded(');
    optical = once(optical, `  let up = normalize(pos - uBodyCenter());
  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);
  if (blocked > 0.0) {
    return -1.0;
  }
`, '');
    const originalSegment = range(source, 'integrateAtmosphereSegment').text;
    const unoccluded = once(once(originalSegment,
      'fn integrateAtmosphereSegment(', 'fn integrateAtmosphereSegmentUnoccluded('),
      'odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);',
      'odSun = opticalDepthToSunUnoccluded(samplePos, sunDir, atmosphereRadius, scaleHeight);');
    const rgb = originalSegment.startsWith('fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool) -> AtmosphereTransport');
    let segment = originalSegment;
    segment = once(segment, 'fn integrateAtmosphereSegment(', 'fn integrateAtmosphereSegmentBounded(');
    segment = once(segment, 'traceBody: bool)', 'traceBody: bool, errorBudget: vec3f)');
    segment = once(segment, '  var scatter = vec3f(0.0);',
      `  var scatter = vec3f(0.0);
  let unoccludedUpper = integrateAtmosphereSegmentUnoccluded(rd, maxDist, false).${rgb ? 'scatter' : 'rgb'};
  var remainingBudget = vec3u(0u);
  if (all(errorBudget >= vec3f(0.0)) && all(errorBudget <= vec3f(1e-4))
      && all(unoccludedUpper >= vec3f(0.0)) && all(unoccludedUpper <= vec3f(1e8))) {
    // Conditional F32 reserve exceeds 2*gamma12 plus ordinary product/compose
    // roundoff at normal finite radiometry. Runtime HDR gates remain required.
    let available = max(errorBudget - unoccludedUpper * 1e-5 - vec3f(1e-8), vec3f(0.0));
    remainingBudget = vec3u(max(floor(available * (0.25 * 4294967296.0)) - vec3f(1.0), vec3f(0.0)));
  }`);
    segment = once(segment, 'odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);',
      'odSun = opticalDepthToSunUnoccluded(samplePos, sunDir, atmosphereRadius, scaleHeight);');
    segment = once(segment,
      '      scatter = scatter + transView * transSun * segmentScatter * solarIrradiance(u.sunDirIntensity.w);',
      `      let potential = transView * transSun * segmentScatter * solarIrradiance(u.sunDirIntensity.w);
      var visible = false;
      if (all(potential >= vec3f(0.0)) && all(potential <= vec3f(remainingBudget) / 4294967296.0)) {
        let charge = vec3u(ceil(potential * 4294967296.0)) + vec3u(1u);
        if (all(charge <= remainingBudget)) {
          remainingBudget -= charge;
          visible = true;
        }
      }
      if (!visible) {
        let sunUp = normalize(samplePos - uBodyCenter());
        visible = !(intersectGravityBody(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir) > 0.0);
      }
      if (visible) { scatter = scatter + potential; }`);
    const helpers = '\n' + optical + '\n' + unoccluded + '\n' + segment;
    if (primaryMiss) {
      const sky = range(source, 'getPrimarySkyColorFromProMiss');
      const text = once(sky.text, 'integrateAtmosphereSegment(rd, bodyBlockRay, false)',
        `integrateAtmosphereSegmentBounded(rd, bodyBlockRay, false, vec3f(${budget.toExponential(8)}))`);
      return source.slice(0, sky.start) + text + source.slice(sky.end) + helpers;
    }
    const apply = range(source, 'applyProEffectsAtmos');
    const call = 'atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit1.t);';
    const gain = '1.0 + abs(u.params0.z) * max(max(abs(u.lightColor.x), abs(u.lightColor.y)), abs(u.lightColor.z))';
    const reserve = '(max(max(abs(baseColor.x), abs(baseColor.y)), abs(baseColor.z)) * 1e-5 + 1e-8)';
    const boundedCall = `atmosphereLayer = integrateAtmosphereSegmentBounded(rd, hit1.t, false, max(vec3f(0.0), vec3f(${budget.toExponential(8)} / (${gain}) - ${reserve})));`;
    const grazing = 'abs(dot(normalize(u.sunDirIntensity.xyz), normalize(uCamPos() - uBodyCenter()))) < 0.1';
    const eligible = finiteAllElevationsQA
      ? `(u.flags2.y >= 0.0 && u.flags2.y <= 1.0) || ${grazing}`
      : grazing;
    const text = once(apply.text, call,
      `if (${eligible}) {
        ${boundedCall}
      } else {
        ${call}
      }`);
    return source.slice(0, apply.start) + text + source.slice(apply.end) + helpers;
  }
  window.EngineAtmosphereQueryBudget = Object.freeze({ build, DEFAULT_ERROR: 1e-4 });
})();
