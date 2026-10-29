// Isolated candidate only. Ordinary browser/native shader assembly is unchanged.
function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('One-sided relief policy changed: ' + before);
  return source.replace(before, after);
}

export function installOneSidedReliefStep(source) {
  let result = once(source,
    'fn globalReliefPointLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32) -> vec3f {',
    'fn globalReliefPointLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32, field: f32) -> vec3f {');
  result = once(result,
    'globalReliefPointLocalTrace(d, pos, rd, min(cameraDistance, abs(field) / rate * length(rd)))',
    'globalReliefPointLocalTrace(d, pos, rd, min(cameraDistance, abs(field) / rate * length(rd)), field)');
  result = once(result,
    'globalReliefPointLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd))',
    'globalReliefPointLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd), field)');
  result = once(result,
    '  return vec3f((max(abs(derivative.x), abs(derivative.y)) * 1.001 + 0.0001 * rdLen) / rdLen, reach, 1.0);',
    `  let magnitude = max(abs(derivative.x), abs(derivative.y));
  let margin = magnitude * 0.001 + 0.0001 * rdLen;
  if (field > 0.0 && globalReliefRadialAltitude(pos) >= globalRelief[4]
    && derivative.x > margin + 0.000001) {
    return vec3f(margin / rdLen, reach, 2.0);
  }
  return vec3f((magnitude * 1.001 + 0.0001 * rdLen) / rdLen, reach, 1.0);`);
  result = once(result,
    '    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);',
    '    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative || trace.w > 1.5);');
  result = once(result,
    'if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0',
    'if (!retryConservative && factor > 1.0');
  return result;
}
