const MARKER='// parentZeroLongitudeSource:v1\n';
const NAME='globalReliefLongitudeFinite';
const ORIGINAL=`fn globalReliefLatLon(dir: vec3f) -> vec2f {
  return vec2f(degrees(asin(clamp(dir.y, -1.0, 1.0))), degrees(atan2(dir.x, dir.z)));
}`;
const HELPER=`fn globalReliefLongitudeFinite(y: f32, x: f32) -> f32 {
  if (x >= 0.5 && abs(y) <= x * 0.000244140625) { return y / x; }
  return atan2(y, x);
}`;

/** OFF changed-source policy only. Latitude and all other field math unchanged.
 * Real quotient/atan difference <=2^-36/3 inside the guarded angular domain;
 * rounded predicate/division/error propagation require separate qualification.
 */
export function buildParentZeroLongitudeSource(source,selector){
  if(typeof source!=='string'||source.length>4*1024*1024
    ||!source.startsWith('// pointPairReliefSource:v3-v4-parent1\n')
    ||typeof selector?.functionRange!=='function'||typeof selector?.maskStageComments!=='function')
    throw TypeError('Pinned source and WGSL selector required');
  const code=selector.maskStageComments(source);
  if(source.includes('parentZeroLongitudeSource:')||new RegExp(`\\b${NAME}\\b`).test(code))
    throw Error('Parent longitude collision or repeated transformation');
  const declarations=[...code.matchAll(/\bfn\s+globalReliefLatLon\s*\(/g)];
  const r=selector.functionRange(source,'globalReliefLatLon');
  if(declarations.length!==1||!r||!Number.isSafeInteger(r.start)||!Number.isSafeInteger(r.end)
    ||r.start!==declarations[0].index||r.end<=r.start||r.end>source.length
    ||source.slice(r.start,r.end)!==r.text||r.text!==ORIGINAL)
    throw Error('Parent longitude body/range drift');
  const body=ORIGINAL.replace('atan2(dir.x, dir.z)',`${NAME}(dir.x, dir.z)`);
  return source.slice(0,r.start)+MARKER+HELPER+'\n'+body+source.slice(r.end);
}
