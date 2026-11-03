const MARKER = '// pointParentReuse:exact-live-parent\n';
const PINS = Object.freeze({
  globalReliefField: [0xe74f56b9],
  pointFusionField: [0xb292b3e7],
  pointFusionLocalTrace: [0x148f0eba, 0x585113d0],
  globalReliefTraceSample: [0x20860f56, 0x7b0f62b6],
});

function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Parent reuse source boundary drift');
  return text.replace(before, after);
}

/** Tools-only, invocation-local reuse of a parent actually evaluated by the field. */
export function reusePointParent(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
    || source.includes('pointParentReuse:') || source.includes('parentResult')
    || ['// pointParentElision:exact-weight-one\n',
      '// pointSampleFusion:v3-single-invocation\n',
      '// singlePointReliefSource:v3-parent1-no-camera\n']
      .some(marker => source.split(marker).length !== 2)) {
    throw TypeError('Fresh elided old fused single-point source required');
  }
  const ranges = {};
  for (const [name, pins] of Object.entries(PINS)) {
    const token = 'fn ' + name + '(';
    const start = source.indexOf(token);
    if (start < 0 || start !== source.lastIndexOf(token)) throw Error('Parent reuse function missing/duplicate: ' + name);
    const r = functionRange(source, name);
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)
      || r.start !== start || r.end <= r.start || r.end > source.length
      || source.slice(r.start, r.end) !== r.text || !r.text.startsWith(token)) {
      throw Error('Parent reuse function range drift: ' + name);
    }
    let hash = 2166136261;
    for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (!pins.includes(hash)) throw Error('Parent reuse function policy drift: ' + name);
    ranges[name] = r;
  }
  const edits = [];
  let field = ranges.pointFusionField.text;
  field = once(field, ') -> f32 {', ') -> vec3f {');
  field = once(field, 'return globalReliefRadialAltitude(pos) - sample.x;',
    'return vec3f(globalReliefRadialAltitude(pos) - sample.x, 0.0, 0.0);');
  field = once(field, 'return globalReliefRadialAltitude(pos) - mix(height, sample.x, sample.y);',
    'return vec3f(globalReliefRadialAltitude(pos) - mix(height, sample.x, sample.y), height, 1.0);');
  edits.push({ ...ranges.pointFusionField, text: field });
  let local = ranges.pointFusionLocalTrace.text;
  local = once(local, 'coordinate: vec2f) -> vec3f {',
    'coordinate: vec2f, parentResult: vec3f) -> vec3f {');
  const latLon = '    let ll = globalReliefLatLon(globalReliefDirection(pos));\n';
  const needsLatLon = local.includes('parentERPDirectionalTrace(pos, rd, ll,');
  const parent = '    let parentHeight = globalReliefSampleHeight(ll.x, ll.y);';
  // Only the directional variant has a subsequent ll consumer.
  local = once(local, (needsLatLon ? '' : latLon) + parent,
    `    var parentHeight = 0.0;
    if (parentResult.z == 1.0) {
      parentHeight = parentResult.y;
    } else {
${needsLatLon ? '' : '  ' + latLon}      parentHeight = globalReliefSampleHeight(ll.x, ll.y);
    }`);
  edits.push({ ...ranges.pointFusionLocalTrace, text: local });
  let trace = ranges.globalReliefTraceSample.text;
  trace = once(trace, 'let field = pointFusionField(pos, d, frame, coordinate);',
    'let parentResult = pointFusionField(pos, d, frame, coordinate);\n      let field = parentResult.x;');
  trace = once(trace, 'pointFusionLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd), frame, coordinate)',
    'pointFusionLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd), frame, coordinate, parentResult)');
  edits.push({ ...ranges.globalReliefTraceSample, text: trace });
  let result = source;
  for (const r of edits.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, r.start) + r.text + result.slice(r.end);
  }
  return MARKER + result;
}
