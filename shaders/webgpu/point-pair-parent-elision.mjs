const COHORT = '// pointPairReliefSource:v3-v4-parent1\n';
const RECEIPT = 'pointPairParentElision:exact-weight-one';
const PIN = 0x59e9b086;
const ORIGINAL = `fn globalReliefField(pos: vec3f) -> f32 {
  let ll = globalReliefLatLon(globalReliefDirection(pos));
  var height = globalReliefSampleHeight(ll.x, ll.y);
  if (globalRelief[0] >= 3.0) {
    let parentHeight = height;
    let sample = globalReliefPointSample(pos);
    height = mix(height, sample.x, sample.y);
    if (globalRelief[0] == 4.0) {
      let camera = globalReliefPointSampleAt(u32(globalRelief[u32(globalRelief[15]) + 37u]), pos);
      height += (camera.x - parentHeight) * camera.y * globalReliefPointActorMask(pos);
    }
  }
  return globalReliefRadialAltitude(pos) - height;
}`;

function maskComments(source) {
  let result = '', depth = 0, line = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i], next = source[i + 1], newline = c === '\n' || c === '\r';
    if (line) { if (newline) line = false; result += newline ? c : ' '; }
    else if (depth) {
      if (c === '/' && next === '*') { depth++; result += '  '; i++; }
      else if (c === '*' && next === '/') { depth--; result += '  '; i++; }
      else result += newline ? c : ' ';
    } else if (c === '/' && next === '/') { line = true; result += '  '; i++; }
    else if (c === '/' && next === '*') { depth = 1; result += '  '; i++; }
    else result += c;
  }
  if (depth) throw Error('Point-pair parent-elision unclosed comment');
  return result;
}

/** Explicit opt-in v3/v4 parent1 candidate; no registration or resource changes.
 * Callers must independently validate the immutable finite packet/cohort and
 * canonical point/mask helpers: exact sample weight one implies actor support,
 * where the v4 camera correction mask is zero. The receipt is not packet proof.
 * Only globalReliefField is edited. Non-one paths retain the complete original
 * parent/actor/camera expressions, using one cached actor sample before parent.
 * This ideal-algebra elimination still needs actual F32/FTZ/signed-zero and
 * GPU bit-exact qualification with finite parent/camera evaluations. It changes
 * evaluation order and is NOT a general compiler or runtime-support certificate.
 */
export function elideOpaquePairParent(source, functionRange) {
  if (typeof source !== 'string' || source.length > 4 * 1024 * 1024 || typeof functionRange !== 'function'
    || !source.startsWith(COHORT) || source.split('pointPairReliefSource:').length !== 2
    || source.includes('pointPairParentElision:') || source.includes('pointParentElision:')
    || source.includes('singlePointReliefSource:'))
    throw TypeError('Fresh point-pair v3/v4 parent1 source required');
  const declarations = [...maskComments(source).matchAll(/\bfn\s+globalReliefField\s*\(/g)];
  if (declarations.length !== 1) throw Error('Unique point-pair field required');
  const range = functionRange(source, 'globalReliefField');
  if (!range || !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)
    || range.start < 0 || range.end <= range.start || range.end > source.length
    || range.start !== declarations[0].index || source.slice(range.start, range.end) !== range.text)
    throw Error('Point-pair parent-elision range drift');
  let hash = 2166136261;
  for (const c of range.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash !== PIN || range.text !== ORIGINAL) throw Error('Point-pair parent-elision field policy drift');
  const signature = 'fn globalReliefField(pos: vec3f) -> f32 {\n';
  const fallback = range.text.replace('    let sample = globalReliefPointSample(pos);\n', '');
  const text = signature + `  // ${RECEIPT}
  let sample = globalReliefPointSample(pos);
  if (sample.y == 1.0) {
    return globalReliefRadialAltitude(pos) - sample.x;
  }
` + fallback.slice(signature.length);
  return source.slice(0, range.start) + text + source.slice(range.end);
}
