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
  function build(source, budget, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)
        || Object.keys(options).some(key => key !== 'reuseQuadrature')
        || ('reuseQuadrature' in options && typeof options.reuseQuadrature !== 'boolean'))
      throw TypeError('Atmosphere reuseQuadrature must be boolean');
    const reuseQuadrature = options.reuseQuadrature === true;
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
    if (reuseQuadrature) {
      const loop = '  for (var i = 0; i < 12; i = i + 1) {';
      const advance = '    transView = transView * segmentTransmittance;\n  }';
      const potential = '      let potential = transView * transSun * segmentScatter * solarIrradiance(u.sunDirIntensity.w);';
      const samplePosition = `    let fi = (f32(i) + 0.5) / 12.0;
    let samplePos = uCamPos() + rd * (pathStart + path * fi);`;
      // Fail closed on quadrature drift, including its ordered extinction tail.
      for (const marker of [loop, advance, potential, samplePosition]) once(segment, marker, marker);
      const reserveStart = segment.indexOf('  let unoccludedUpper =');
      const loopStart = segment.indexOf(loop);
      const potentialEnd = segment.indexOf(potential) + potential.length;
      const advanceStart = segment.indexOf(advance);
      const reserve = once(segment.slice(reserveStart, loopStart),
        `  let unoccludedUpper = integrateAtmosphereSegmentUnoccluded(rd, maxDist, false).${rgb ? 'scatter' : 'rgb'};\n`, '');
      const prepare = segment.slice(loopStart, potentialEnd) + `
      potentialContributions[i] = potential;
      contributionEligible[i] = true;
      unoccludedUpper = unoccludedUpper + potential;
    }
${advance}`;
      const consume = `${loop}
${samplePosition}
    if (contributionEligible[i]) {
      let potential = potentialContributions[i];` + segment.slice(potentialEnd, advanceStart) + '  }';
      // Invocation-local values only: no new storage, bindings or pass dependency.
      // Eligibility is separate so zero, negative and NaN potentials retain the
      // original odSun >= 0.0 branch rather than a new radiometric predicate.
      segment = segment.slice(0, reserveStart) + `  var potentialContributions: array<vec3f, 12>;
  var contributionEligible: array<bool, 12>;
  var unoccludedUpper = vec3f(0.0);
` + prepare + `
  // The historical reserve never clips against the body, even when the
  // bounded transport does. Only that route needs a separate quadrature.
  if (traceBody) {
    unoccludedUpper = integrateAtmosphereSegmentUnoccluded(rd, maxDist, false).${rgb ? 'scatter' : 'rgb'};
  }
` + reserve + consume + segment.slice(advanceStart + advance.length);
    }
    const apply = range(source, 'applyProEffectsAtmos');
    const call = 'atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit1.t);';
    const gain = '1.0 + abs(u.params0.z) * max(max(abs(u.lightColor.x), abs(u.lightColor.y)), abs(u.lightColor.z))';
    const reserve = '(max(max(abs(baseColor.x), abs(baseColor.y)), abs(baseColor.z)) * 1e-5 + 1e-8)';
    const text = once(apply.text, call,
      `if (abs(dot(normalize(u.sunDirIntensity.xyz), normalize(uCamPos() - uBodyCenter()))) < 0.1) {
        atmosphereLayer = integrateAtmosphereSegmentBounded(rd, hit1.t, false, max(vec3f(0.0), vec3f(${budget.toExponential(8)} / (${gain}) - ${reserve})));
      } else {
        ${call}
      }`);
    return source.slice(0, apply.start) + text + source.slice(apply.end) + '\n' + optical + '\n' + unoccluded + '\n' + segment;
  }
  window.EngineAtmosphereQueryBudget = Object.freeze({ build, DEFAULT_ERROR: 1e-4 });
})();
