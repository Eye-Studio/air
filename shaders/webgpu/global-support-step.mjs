/** Cross a local domain using the existing global bound. */
export function useGlobalSupportStep(source, range) {
  if (typeof source !== 'string' || typeof range !== 'function'
    || !source.includes('// pointSampleFusion:v3-single-invocation\n')
    || source.includes('globalSupportReach')) throw Error('Fresh fused v3 source required');
  const fn = range(source, 'intersectGlobalReliefDistance');
  const before = '    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);\n'
    + '    let stepT = min(abs(f) / rate * factor, trace.z / rdLen);';
  if (!fn || source.slice(fn.start, fn.end) !== fn.text || fn.text.split(before).length !== 2) {
    throw Error('Canonical global relief step required');
  }
  const after = `    var globalSupportReach = trace.z / rdLen;
    let globalSupportRate = max(rate, globalRelief[6] * rdLen);
    if (f > 0.05 && globalSupportRate >= rdLen && globalSupportRate < 1e20
      && abs(f) / globalSupportRate > globalSupportReach) {
      rate = globalSupportRate;
      globalSupportReach = 1e30;
    }
    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);
    let stepT = min(abs(f) / rate * factor, globalSupportReach);`;
  return source.slice(0, fn.start) + fn.text.replace(before, after) + source.slice(fn.end);
}

export function registerGlobalSupportStep(scope) {
  if (!scope || typeof scope !== 'object') throw TypeError('Global support step policy host required');
  if (scope.EngineGlobalSupportStep) throw Error('Global support step policy already registered');
  scope.EngineGlobalSupportStep = Object.freeze({ useGlobalSupportStep });
}
