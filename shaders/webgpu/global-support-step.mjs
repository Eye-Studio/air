const stepBefore = '    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);\n'
  + '    let stepT = min(abs(f) / rate * factor, trace.z / rdLen);';
const stepAfter = `    var globalSupportReach = trace.z / rdLen;
    let globalSupportRate = max(rate, globalRelief[6] * rdLen);
    if (f > 0.05 && globalSupportRate >= rdLen && globalSupportRate < 1e20
      && abs(f) / globalSupportRate > globalSupportReach) {
      rate = globalSupportRate;
      globalSupportReach = 1e30;
    }
    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);
    let stepT = min(abs(f) / rate * factor, globalSupportReach);`;

/** Positive-exterior mixed-field support step inside intersectGlobalReliefDistance. */
export function applyPositiveExteriorSupportStep(source, range, certificate) {
  if (typeof source !== 'string' || typeof range !== 'function') {
    throw TypeError('Relief distance source required');
  }
  if (certificate === 'fused-v3' && !source.includes('// pointSampleFusion:v3-single-invocation\n')) {
    throw Error('Fresh fused v3 source required');
  }
  if (source.includes('globalSupportReach')) {
    throw Error(certificate === 'fused-v3'
      ? 'Fresh fused v3 source required' : 'Fresh relief distance source required');
  }
  if (certificate === 'unfused-v3') {
    const unfusedMarker = source.includes('// singlePointReliefSource:v3-parent1-no-camera\n')
      || source.includes('// overviewReliefSource:overview-v1-no-fine-no-point\n');
    if (!unfusedMarker) {
      throw Error('Fresh unfused dry relief distance source required');
    }
    if (source.includes('// pointSampleFusion:v3-single-invocation\n')) {
      throw Error('Fused relief source not eligible for unfused interval certificate');
    }
  }
  const fn = range(source, 'intersectGlobalReliefDistance');
  if (!fn || source.slice(fn.start, fn.end) !== fn.text || fn.text.split(stepBefore).length !== 2) {
    throw Error('Canonical global relief step required');
  }
  return source.slice(0, fn.start) + fn.text.replace(stepBefore, stepAfter) + source.slice(fn.end);
}

/** Cross a local domain using the existing global bound (fused dry v3 certificate). */
export function useGlobalSupportStep(source, range) {
  return applyPositiveExteriorSupportStep(source, range, 'fused-v3');
}

export function registerGlobalSupportStep(scope) {
  if (!scope || typeof scope !== 'object') throw TypeError('Global support step policy host required');
  if (scope.EngineGlobalSupportStep) throw Error('Global support step policy already registered');
  scope.EngineGlobalSupportStep = Object.freeze({ useGlobalSupportStep, applyPositiveExteriorSupportStep });
}