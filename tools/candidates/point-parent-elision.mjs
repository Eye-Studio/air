const MARKER = '// pointParentElision:exact-weight-one\n';
const PINS = Object.freeze({ globalReliefField: 0xd78aa646, pointFusionField: 0xef1b7a64 });

/** Tools-only: skip an unused finite parent at exact point weight one.
 * This does not infer pure-domain coverage or change the root algorithm. */
export function elideOpaquePointParent(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
    || source.split('// pointSampleFusion:v3-single-invocation\n').length !== 2
    || source.split('// singlePointReliefSource:v3-parent1-no-camera\n').length !== 2
    || source.includes('pointParentElision:')) throw TypeError('Fresh fused single-point source required');
  const edits = [];
  for (const [name, pin] of Object.entries(PINS)) {
    const token = 'fn ' + name + '(';
    if (!source.includes(token)) continue;
    if (source.indexOf(token) !== source.lastIndexOf(token)) throw Error('Duplicate parent-elision field: ' + name);
    const r = functionRange(source, name);
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end) || r.start < 0
      || r.end <= r.start || r.end > source.length || source.slice(r.start, r.end) !== r.text
      || source.indexOf(token) !== r.start || !r.text.startsWith(token)) throw Error('Parent-elision range drift: ' + name);
    let hash = 2166136261;
    for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (hash !== pin) throw Error('Parent-elision field policy drift: ' + name);
    const sample = name === 'globalReliefField' ? 'globalReliefPointSample(pos)'
      : 'pointHeightSample(u32(globalRelief[d + 2u]), frame, coordinate)';
    const signature = r.text.slice(0, r.text.indexOf('{') + 1);
    edits.push({ ...r, text: signature + `
  let sample = ${sample};
  if (sample.y == 1.0) {
    return globalReliefRadialAltitude(pos) - sample.x;
  }
  let ll = globalReliefLatLon(globalReliefDirection(pos));
  let height = globalReliefSampleHeight(ll.x, ll.y);
  return globalReliefRadialAltitude(pos) - mix(height, sample.x, sample.y);
}` });
  }
  if (!edits.length) throw Error('Parent-elision field required');
  let result = source;
  for (const r of edits.sort((a, b) => b.start - a.start)) result = result.slice(0, r.start) + r.text + result.slice(r.end);
  return MARKER + result;
}
