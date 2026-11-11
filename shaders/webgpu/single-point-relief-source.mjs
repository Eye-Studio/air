// Explicit source capability: enabled v3, parent1, one point descriptor.
// Host admission/publication must pair an immutable compatible packet cohort.
// Header rejection is NOT permission to drop streaming geometry. No f32 math
// is rewritten; callers may reselect the entry closure to prune dead helpers.
const MARKER = '// singlePointReliefSource:v3-parent1-no-camera\n';
const PINS = Object.freeze({
  globalReliefHeaderOk: [0xf61438b1],
  globalReliefSampleHeight: [0x11ae358e],
  globalReliefParentVersion: [0x053830b7],
  globalReliefField: [0x59e9b086],
  globalReliefTraceSample: [0xca82fedf, 0xbf21c50d, 0x5f0d80db, 0xde03ca59],
  globalReliefNormal: [0x8c530961],
  intersectGlobalReliefDistance: [0xb3525c92],
});
function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Single point relief anchor drift');
  return text.replace(before, after);
}
// Operates only after an independent whole-function pin has matched.
function block(text, anchor, unwrap = false) {
  const start = text.indexOf(anchor);
  if (start < 0 || text.indexOf(anchor, start + 1) !== -1) throw Error('Single point relief block drift');
  const open = text.indexOf('{', start);
  let depth = 1, end = open + 1;
  while (end < text.length && depth) {
    if (text[end] === '{') depth++;
    if (text[end] === '}') depth--;
    end++;
  }
  if (depth) throw Error('Single point relief block range');
  return text.slice(0, start) + (unwrap ? text.slice(open + 1, end - 1) : '') + text.slice(end);
}

export function specializeSinglePointReliefSource(source, functionRange) {
  if (typeof source !== 'string' || source.length > 4 * 1024 * 1024
      || typeof functionRange !== 'function' || source.includes('singlePointReliefSource:')) {
    throw TypeError('Unmodified canonical single point relief source required');
  }
  if (!source.includes('fn globalReliefHeaderOk(')) throw Error('Canonical globalReliefHeaderOk required');
  const changes = [];
  for (const [name, pins] of Object.entries(PINS)) {
    const token = `fn ${name}(`;
    if (!source.includes(token)) continue; // Selected stages may already prune functions.
    if (source.indexOf(token, source.indexOf(token) + 1) !== -1) {
      throw Error('Single point relief range drift: ' + name);
    }
    const r = functionRange(source, name);
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)
        || r.start < 0 || r.end <= r.start || r.end > source.length
        || source.slice(r.start, r.end) !== r.text || !r.text.startsWith(token)
        || source.indexOf(token) !== r.start || source.indexOf(token, r.start + 1) !== -1) {
      throw Error('Single point relief range drift: ' + name);
    }
    let hash = 2166136261;
    for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (!pins.includes(hash)) throw Error('Single point relief policy drift: ' + name);
    let text = r.text;
    if (name === 'globalReliefHeaderOk') {
      text = once(text, '(version != 1.0 && version != 2.0 && version != 3.0 && version != 4.0)', 'version != 3.0');
      text = block(text, 'if (version == 4.0)');
      text = block(text, 'if (version == 3.0 || version == 4.0)', true);
      text = once(text, 'if (parentVersion != 1.0 && parentVersion != 2.0)',
        'if (parentVersion != 1.0 || cameraPointer != 0.0)');
      text = once(text, 'parentVersion == 1.0 && cameraPointer == 0.0 && (version < 3.0 || parentEnd == need)', 'parentEnd == need');
      const tail = text.indexOf('  if (parentVersion == 1.0)');
      if (tail < 0) throw Error('Single point relief parent tail drift');
      text = text.slice(0, tail) + '  return parentEnd == need + 602u * 602u;\n}';
    } else if (name === 'globalReliefParentVersion') {
      text = 'fn globalReliefParentVersion() -> f32 {\n  return 1.0;\n}';
    } else if (name === 'globalReliefSampleHeight') {
      text = 'fn globalReliefSampleHeight(lat: f32, lon: f32) -> f32 {\n  return globalReliefPrimaryHeight(lat, lon);\n}';
    } else if (name === 'globalReliefField' || name === 'globalReliefTraceSample') {
      text = block(text, 'if (globalRelief[0] == 4.0)');
      text = block(text, 'if (globalRelief[0] >= 3.0)', true);
    } else if (name === 'globalReliefNormal') {
      text = block(text, 'if (globalReliefParentVersion() == 2.0');
      text = block(text, 'if (globalRelief[0] == 4.0)');
      text = once(text, 'globalRelief[0] >= 3.0 && globalReliefPointDistance(pos) <= 1.0', 'globalReliefPointDistance(pos) <= 1.0');
    } else if (name === 'intersectGlobalReliefDistance') {
      text = block(text, 'if (globalRelief[0] >= 3.0)', true);
      text = once(text, 'select(GLOBAL_RELIEF_MAX_STEPS, 1024, globalRelief[0] >= 3.0)', '1024');
      text = once(text, 'globalRelief[0] >= 3.0 && trace.w < 0.5', 'trace.w < 0.5');
    }
    changes.push({ ...r, text });
  }
  let result = source;
  for (const r of changes.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, r.start) + r.text + result.slice(r.end);
  }
  return MARKER + result;
}
