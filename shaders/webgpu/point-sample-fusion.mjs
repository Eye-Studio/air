import { elideOpaquePointParent } from './point-parent-elision.mjs';

const marker = '// pointSampleFusion:v3-single-invocation\n';
const pins = Object.freeze({globalReliefTraceSample:[0xf515408f,0xa585910d],
  globalReliefPointTraceDistance:[0xc5af8e4d],globalReliefPointLocalTrace:[0x4a256062,0xce791548],
  globalReliefField:[0xd78aa646]});
function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Point sample fusion source boundary changed');
  return text.replace(before, after);
}

/** Shared exact fusion: one current position/descriptor, never history or ray-step
 * reuse. Caller must first apply the canonical v3/parent1 source specializer. */
export function fuseSinglePointTraceSample(source, functionRange, { parentElision = true } = {}) {
  if (typeof parentElision !== 'boolean') throw TypeError('Point parent elision must be boolean');
  if (typeof source !== 'string' || typeof functionRange !== 'function'
      || source.split('// singlePointReliefSource:v3-parent1-no-camera\n').length!==2
      || source.includes('pointSampleFusion:') || source.includes('pointFusion')) {
    throw TypeError('Fresh canonical single-point source required');
  }
  const get = name => {
    const range = functionRange(source, name);
    if (!range || source.slice(range.start, range.end) !== range.text
        || !range.text.startsWith('fn ' + name + '(')) throw Error('Point fusion function range changed');
    let hash=2166136261;
    for(const character of range.text)hash=Math.imul(hash^character.charCodeAt(0),16777619)>>>0;
    if(!pins[name].includes(hash))throw Error('Point fusion canonical function drift: '+name);
    return range;
  };
  const trace = get('globalReliefTraceSample');
  let distance = get('globalReliefPointTraceDistance').text;
  distance = once(distance, 'fn globalReliefPointTraceDistance(d: u32, pos: vec3f)',
    'fn pointFusionDistance(frame: PointHeightFrame, coordinate: vec2f)');
  distance = once(distance, `  let broad = globalReliefPointDistanceAt(d, pos);
  if (broad > 1.0) { return broad; }
  let frame = globalReliefPointFrameAt(d);
  let coordinate = pointHeightCoordinate(frame, pos);
`, '');
  let local = get('globalReliefPointLocalTrace').text;
  local = once(local, 'fn globalReliefPointLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32)',
    'fn pointFusionLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32, frame: PointHeightFrame, coordinate: vec2f)');
  local = once(local, `  let frame = globalReliefPointFrameAt(d);
  let coordinate = pointHeightCoordinate(frame, pos);
`, '');
  let field = get('globalReliefField').text;
  field = once(field, 'fn globalReliefField(pos: vec3f)',
    'fn pointFusionField(pos: vec3f, d: u32, frame: PointHeightFrame, coordinate: vec2f)');
  field = once(field, 'globalReliefPointSample(pos)',
    'pointHeightSample(u32(globalRelief[d + 2u]), frame, coordinate)');
  if (field.includes('globalRelief[0]') || trace.text.includes('globalRelief[0] == 4.0')) {
    throw Error('Point fusion requires canonical single-v3 specialization');
  }
  const branch=trace.text.indexOf('if (distance > 1.0) {');
  if(branch<0)throw Error('Point fusion parent branch missing');
  const open=trace.text.indexOf('{',branch);let end=open+1,depth=1;
  while(end<trace.text.length&&depth){if(trace.text[end]==='{')depth++;if(trace.text[end]==='}')depth--;end++;}
  if(depth)throw Error('Point fusion parent branch unclosed');
  const parent=trace.text.slice(open+1,end-1);
  // Whole-function pins above also guard the duplicated parent early return.
  for (const text of ['var localDescriptor = d;',
    'let field = globalReliefField(pos);', 'let bound = globalRelief[6];',
    'let rate = min(bound * length(rd), length(rd) + sqrt(max(0.0, bound * bound - 1.0)) * tangentSpeed);',
    'let local = globalReliefPointLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd));',
    'if (local.x > 0.0 && local.y > 1.0) { return vec4f(field, min(bound, local.x), local.y, local.z); }',
    'return vec4f(field, bound, 1e30, 0.0);']) {
    if (trace.text.split(text).length !== 2) throw Error('Point fusion caller policy changed');
  }
  let fused = trace.text;
  fused = once(fused, 'var distance = globalReliefPointTraceDistance(d, pos);', `let broad = globalReliefPointDistanceAt(d, pos);
    if (broad > 1.0) {
      let distance = broad;
${parent}
    }
    let frame = globalReliefPointFrameAt(d);
    let coordinate = pointHeightCoordinate(frame, pos);
    var distance = pointFusionDistance(frame, coordinate);`);
  fused = once(fused, 'let field = globalReliefField(pos);',
    'let field = pointFusionField(pos, d, frame, coordinate);');
  fused = once(fused, 'globalReliefPointLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd))',
    'pointFusionLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd), frame, coordinate)');
  const result = marker + source.slice(0, trace.start) + distance + '\n' + field + '\n' + local + '\n'
    + fused + source.slice(trace.end);
  return parentElision ? elideOpaquePointParent(result, functionRange) : result;
}
