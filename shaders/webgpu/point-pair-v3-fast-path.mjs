import {fuseSinglePointTraceSample} from './point-sample-fusion.mjs';

const marker = '// pointPairV3FastPath:exact-single-fusion\n';
const pairMarker = '// pointPairReliefSource:v3-v4-parent1\n';
const pins = Object.freeze({
  globalReliefHeaderOk:0x10025c90, globalReliefField:0x59e9b086,
  globalReliefTraceSample:[0xca82fedf,0xbf21c50d], globalReliefPointTraceDistance:0xc5af8e4d,
  globalReliefPointLocalTrace:[0x4a256062,0xce791548], intersectGlobalReliefDistance:0xb3525c92,
  globalReliefSampleHeight:0x4abc1896, globalReliefPointFrameAt:0x279f48f8,
  globalReliefPointFrame:0xd3cbac27, globalReliefPointVector:0x0d761739,
  globalReliefPointDistanceAt:0xa22c2b87, globalReliefRadialAltitude:0x162c8fef,
  pointHeightCoordinate:0x9f3f7bda, pointHeightSample:0x20504069,
  globalReliefPrimaryHeight:0xa9e06902, globalReliefDirection:0xb05833af,
  globalReliefLatLon:0xd27bec75, globalReliefPointSample:0xb2fe1cc2,
  globalReliefPointSampleAt:0xde81704b,
});
function once(text, before, after) {
  if (!before || text.split(before).length !== 2) throw Error('Pair v3 fast-path boundary drift');
  return text.replace(before, after);
}
// These removals operate only on whole-function-pinned inputs. They mirror the
// canonical single-v3 specializer, but NEVER specialize the live pair closure.
function v3Projection(text) {
  for (const [anchor, unwrap] of [['if (globalRelief[0] == 4.0)',false],
    ['if (globalRelief[0] >= 3.0)',true]]) {
    if (text.split(anchor).length !== 2) throw Error('Pair v3 projection guard drift');
    const start = text.indexOf(anchor), open = text.indexOf('{',start);
    let end = open + 1, depth = 1;
    while (end < text.length && depth) {
      if (text[end] === '{') depth++;
      if (text[end] === '}') depth--;
      end++;
    }
    if (depth) throw Error('Pair v3 projection block drift');
    text = text.slice(0,start) + (unwrap ? text.slice(open+1,end-1) : '') + text.slice(end);
  }
  return text;
}

/** OFF pure candidate, no registration or host policy changes.
 * Runtime v3 uses the EXISTING single-v3 fusion (including exact-weight-one
 * parent elision); all other versions retain the original pair sample body.
 * Root/steps/bounds and the shared v4 field/sample dependencies are untouched.
 * Immutable compatible finite packets remain a caller/qualification contract.
 */
export function addPointPairV3FastPath(source, selector) {
  const range = selector?.functionRange;
  if (typeof source !== 'string' || source.length > 4 * 1024 * 1024 || typeof range !== 'function'
      || !source.startsWith(pairMarker) || source.split(pairMarker).length !== 2
      || /pointPairV3|pointPairV4TraceSample|pointFusion|pointSampleFusion:|singlePointReliefSource:|pointParentElision:|pointPairParentElision:|globalSupportReach/.test(source))
    throw TypeError('Fresh canonical point-pair source required');
  const functions = {};
  for (const [name,pin] of Object.entries(pins)) {
    const token = `fn ${name}(`;
    if (source.indexOf(token) < 0 || source.indexOf(token) !== source.lastIndexOf(token))
      throw Error('Pair v3 unique canonical function required: ' + name);
    const r = range(source,name);
    if (!r || !Number.isSafeInteger(r.start) || !Number.isSafeInteger(r.end)
        || r.start !== source.indexOf(token) || r.end <= r.start || r.end > source.length
        || source.slice(r.start,r.end) !== r.text || !r.text.startsWith(token))
      throw Error('Pair v3 function range drift: ' + name);
    let hash = 2166136261;
    for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0),16777619) >>> 0;
    if (!(Array.isArray(pin) ? pin : [pin]).includes(hash))
      throw Error('Pair v3 canonical function drift: ' + name);
    functions[name] = r.text;
  }
  // A private, independently pinned v3-only projection is the input to the
  // existing fusion. Its specialization marker is NOT applied to the live pair.
  const projection = '// singlePointReliefSource:v3-parent1-no-camera\n'
    + ['globalReliefTraceSample','globalReliefField'].map(name=>v3Projection(functions[name])).join('\n')
    + '\n' + functions.globalReliefPointTraceDistance + '\n' + functions.globalReliefPointLocalTrace;
  const fused = fuseSinglePointTraceSample(projection,range);
  const names = {
    globalReliefTraceSample:'pointPairV3TraceSample', globalReliefField:'pointPairV3Field',
    pointFusionDistance:'pointPairV3Distance', pointFusionField:'pointPairV3FusionField',
    pointFusionLocalTrace:'pointPairV3LocalTrace',
  };
  const helpers = Object.keys(names).map(name => {
    let text = range(fused,name).text;
    for (const [from,to] of Object.entries(names)) text = text.replace(new RegExp(`\\b${from}(?=\\s*\\()`, 'g'),to);
    return text;
  }).join('\n');
  const fallback = once(functions.globalReliefTraceSample, 'fn globalReliefTraceSample(', 'fn pointPairV4TraceSample(');
  const wrapper = `fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {
  if (globalRelief[0] == 3.0) {
    return pointPairV3TraceSample(pos, rd, tangentSpeed);
  }
  return pointPairV4TraceSample(pos, rd, tangentSpeed);
}`;
  return marker + once(source,functions.globalReliefTraceSample,wrapper) + '\n' + fallback + '\n' + helpers;
}
