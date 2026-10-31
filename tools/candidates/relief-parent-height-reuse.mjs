// Tools-only same-position dataflow experiment; no host/default installation.
export const RELIEF_PARENT_HEIGHT_REUSE_REVISION = 'same-position-parent-height-v1';
const FILE = 'specular-expand.wgsl';
const PINS = Object.freeze({
  globalReliefField: 0x59e9b086,
  globalReliefPointLocalTrace: 0xce791548,
  globalReliefTraceSample: 0xbf21c50d,
  globalReliefSampleHeight: 0x11ae358e,
  globalReliefDirection: 0xb05833af,
  globalReliefLatLon: 0xd27bec75,
  globalReliefRadialAltitude: 0x162c8fef,
  globalReliefHeaderOk: 0xf61438b1,
  intersectGlobalReliefDistance: 0xb3525c92,
});
function replaceCount(text, before, after, count = 1) {
  if (text.split(before).length !== count + 1) throw Error('Parent height reuse anchor drift');
  return text.split(before).join(after);
}

/** Published directional-bound Expand only, before replay instrumentation.
 * Original scalar Field, local helper, solver, normal and storage ABI stay exact.
 * Cloned helpers retain identical field/bound expressions; only a repeated
 * read-only same-position parent-height evaluation is supplied as a parameter.
 * Caller may reselect entry closure to prune the unused original local helper.
 * Compiler inlining/CSE may already perform this reuse; no cost win is claimed.
 */
export function applyReliefParentHeightReuseSource(source, functionRange) {
  if (typeof source !== 'string' || source.length > 2 * 1024 * 1024
      || typeof functionRange !== 'function' || /\breliefParentHeight/.test(source)) {
    throw TypeError('Unmodified directional relief source required');
  }
  const functions = {};
  for (const [name, pin] of Object.entries(PINS)) {
    const token = `fn ${name}(`, r = functionRange(source, name);
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)
        || r.start < 0 || r.end <= r.start || r.end > source.length
        || source.slice(r.start, r.end) !== r.text || !r.text.startsWith(token)
        || source.indexOf(token) !== r.start || source.indexOf(token, r.start + 1) !== -1) {
      throw Error('Parent height reuse range drift: ' + name);
    }
    let hash = 2166136261;
    for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (hash !== pin) throw Error('Parent height reuse policy drift: ' + name);
    functions[name] = r;
  }
  let paired = replaceCount(functions.globalReliefField.text,
    'fn globalReliefField(pos: vec3f) -> f32', 'fn reliefParentHeightField(pos: vec3f) -> vec2f');
  paired = replaceCount(paired, '  var height = globalReliefSampleHeight(ll.x, ll.y);',
    '  let parentHeight = globalReliefSampleHeight(ll.x, ll.y);\n  var height = parentHeight;');
  paired = replaceCount(paired, '    let parentHeight = height;\n', '');
  paired = replaceCount(paired, '  return globalReliefRadialAltitude(pos) - height;',
    '  return vec2f(globalReliefRadialAltitude(pos) - height, parentHeight);');

  let local = replaceCount(functions.globalReliefPointLocalTrace.text,
    'fn globalReliefPointLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32)',
    'fn reliefParentHeightLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32, parentHeight: f32)');
  local = replaceCount(local, '    let parentHeight = globalReliefSampleHeight(ll.x, ll.y);\n', '');

  const target = functions.globalReliefTraceSample;
  let trace = replaceCount(target.text, '\n      let field = globalReliefField(pos);',
    '\n      let fieldAndParent = reliefParentHeightField(pos);\n      let field = fieldAndParent.x;', 1);
  trace = replaceCount(trace, '\n        let field = globalReliefField(pos);',
    '\n        let fieldAndParent = reliefParentHeightField(pos);\n        let field = fieldAndParent.x;', 1);
  trace = replaceCount(trace,
    'globalReliefPointLocalTrace(d, pos, rd, min(cameraDistance, abs(field) / rate * length(rd)))',
    'reliefParentHeightLocalTrace(d, pos, rd, min(cameraDistance, abs(field) / rate * length(rd)), fieldAndParent.y)');
  trace = replaceCount(trace,
    'globalReliefPointLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd))',
    'reliefParentHeightLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd), fieldAndParent.y)');
  return paired + '\n\n' + local + '\n\n' + source.slice(0, target.start) + trace + source.slice(target.end);
}

export function applyReliefParentHeightReuseGraph(graph, functionRange) {
  if (graph?.manifest?.entryPoint !== 'specularMain' || typeof graph?.files?.[FILE] !== 'string') {
    throw TypeError('SpecularExpand graph required');
  }
  return { ...graph, files: { ...graph.files,
    [FILE]: applyReliefParentHeightReuseSource(graph.files[FILE], functionRange) } };
}
