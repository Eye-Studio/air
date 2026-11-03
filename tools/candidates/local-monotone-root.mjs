const MARKER = '// localMonotoneRoot:tools-only-v1\n';
const MARKERS = ['// pointParentElision:exact-weight-one\n',
  '// pointSampleFusion:v3-single-invocation\n', '// singlePointReliefSource:v3-parent1-no-camera\n'];
const PINS = Object.freeze({
  pointFusionLocalTrace: [0x585113d0, 0x148f0eba], intersectGlobalReliefDistance: [0xc33cc4b1],
  globalReliefTraceSample: [0x7b0f62b6, 0x20860f56],
  pointFusionField: [0xb292b3e7], globalReliefField: [0xe74f56b9],
});
const LOCAL_RETURN = '  return vec3f((max(abs(derivative.x), abs(derivative.y)) * 1.001 + 0.0001 * rdLen) / rdLen, reach, 1.0);';
const LOOP = '  for (var i = 0; i < stepLimit; i = i + 1) {\n';
const ATTEMPT = `    if (!triedLocalRoot && f > 0.0 && trace.w > 1.5) {
      triedLocalRoot = true;
      let localRootEnd = min(tExit, t + min(trace.z / rdLen * 0.99, 128.0));
      let localRoot = localMonotoneRefine(ro, rd, vec2f(t, localRootEnd));
      if (localRoot.x > t && localRoot.x <= localRootEnd) { return localRoot.x; }
    }
`;
function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Local-monotone anchor drift');
  return text.replace(before, after);
}

/** Tools-only geometric-zero candidate, not root-bit equivalence or all-GPU
 * certification. Existing directional f32 margins remain empirical. The caller
 * supplies the coordinator's point-validity field/refinement WGSL explicitly. */
export function applyLocalMonotoneRoot(source, functionRange, refinementSource) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
    || MARKERS.some(marker => source.split(marker).length !== 2)
    || /localMonotone|triedLocalRoot|localRootEnd/.test(source))
    throw TypeError('Fresh parent-elided fused single-v3 source required');
  if (typeof refinementSource !== 'string'
    || (refinementSource.match(/\bfn\s+localMonotoneRefine\s*\(/g) || []).length !== 1
    || !/\bfn\s+localMonotoneRefine\s*\(\s*ro:\s*vec3f\s*,\s*rd:\s*vec3f\s*,\s*bracket:\s*vec2f\s*\)\s*->\s*vec2f\s*\{/.test(refinementSource))
    throw TypeError('Explicit localMonotoneRefine WGSL helper required');
  // Appended helpers must not replace or shadow any existing function.
  const helperNames = new Set();
  for (const match of refinementSource.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (helperNames.has(match[1]) || new RegExp('\\bfn\\s+' + match[1] + '\\s*\\(').test(source))
      throw Error('Local-monotone helper collision');
    helperNames.add(match[1]);
  }
  const ranges = {};
  for (const [name, pins] of Object.entries(PINS)) {
    const token = 'fn ' + name + '(';
    if (source.indexOf(token) < 0 || source.indexOf(token) !== source.lastIndexOf(token))
      throw Error('Local-monotone missing/duplicate function: ' + name);
    const r = functionRange(source, name);
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end) || r.start < 0
      || r.end <= r.start || r.end > source.length || source.slice(r.start, r.end) !== r.text
      || source.indexOf(token) !== r.start || !r.text.startsWith(token))
      throw Error('Local-monotone range drift: ' + name);
    let hash = 2166136261;
    for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (!pins.includes(hash)) throw Error('Local-monotone policy drift: ' + name);
    ranges[name] = r;
  }
  const local = ranges.pointFusionLocalTrace, root = ranges.intersectGlobalReliefDistance;
  const edits = [
    { ...local, text: once(local.text, LOCAL_RETURN, LOCAL_RETURN.replace('reach, 1.0)',
      'reach, select(1.0, 2.0, derivative.y + max(abs(derivative.x), abs(derivative.y)) * 0.001 + 0.0001 * rdLen < -0.001 * rdLen))')) },
    { ...root, text: once(root.text, LOOP, '  var triedLocalRoot = false;\n' + LOOP + ATTEMPT) },
  ];
  let output = source;
  for (const r of edits.sort((a, b) => b.start - a.start)) output = output.slice(0, r.start) + r.text + output.slice(r.end);
  return MARKER + output + '\n' + refinementSource;
}
