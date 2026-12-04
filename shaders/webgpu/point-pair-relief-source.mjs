// Source capability: v3 OR v4, parent1, no camera ERP descriptor.
// Both point windows and their exact version-dependent composition remain.
// The host must admit/publish compatible immutable packet/source cohorts.
const MARKER = '// pointPairReliefSource:v3-v4-parent1\n';
const TRACE_ACTOR_COORDINATE_QA_MARKER = '// pointPairReliefTraceActorCoordinateQA:v1\n';
/** Exact inner block of fn globalReliefField after pair specialization; fail closed on drift. */
const GLOBAL_RELIEF_FIELD_POINT_BLOCK = `  if (globalRelief[0] >= 3.0) {
    let parentHeight = height;
    let sample = globalReliefPointSample(pos);
    height = mix(height, sample.x, sample.y);
    if (globalRelief[0] == 4.0) {
      let camera = globalReliefPointSampleAt(u32(globalRelief[u32(globalRelief[15]) + 37u]), pos);
      height += (camera.x - parentHeight) * camera.y * globalReliefPointActorMask(pos);
    }
  }`;
const GLOBAL_RELIEF_FIELD_ACTOR_COORDINATE_REUSE = `  if (globalRelief[0] >= 3.0) {
    let parentHeight = height;
    let actorDescriptor = u32(globalRelief[15]);
    let actorFrame = globalReliefPointFrameAt(actorDescriptor);
    let actorCoordinate = pointHeightCoordinate(actorFrame, pos);
    let sample = pointHeightSample(u32(globalRelief[actorDescriptor + 2u]), actorFrame, actorCoordinate);
    height = mix(height, sample.x, sample.y);
    if (globalRelief[0] == 4.0) {
      let camera = globalReliefPointSampleAt(u32(globalRelief[u32(globalRelief[15]) + 37u]), pos);
      let last = vec2f(actorFrame.east.w, actorFrame.north.w) - vec2f(1.0);
      let moat = globalRelief[u32(globalRelief[15]) + 38u];
      let outside = min(max(max(-actorCoordinate, actorCoordinate - last), vec2f(0.0)), vec2f(moat));
      let actorMask = smoothstep(0.0, moat, length(outside));
      height += (camera.x - parentHeight) * camera.y * actorMask;
    }
  }`;
const PINS = Object.freeze({
  globalReliefHeaderOk: 0xf61438b1,
  globalReliefParentVersion: 0x053830b7,
  globalReliefSampleHeight: 0x11ae358e,
  globalReliefNormal: 0x8c530961,
});
function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Point pair relief anchor drift');
  return text.replace(before, after);
}
function block(text, anchor, unwrap = false) {
  const start = text.indexOf(anchor);
  if (start < 0 || text.indexOf(anchor, start + 1) !== -1) throw Error('Point pair relief block drift');
  const open = text.indexOf('{', start);
  let depth = 1, end = open + 1;
  while (end < text.length && depth) {
    if (text[end] === '{') depth++;
    if (text[end] === '}') depth--;
    end++;
  }
  if (depth) throw Error('Point pair relief block range');
  return text.slice(0, start) + (unwrap ? text.slice(open + 1, end - 1) : '') + text.slice(end);
}

function applyTraceActorCoordinateReuse(pairSource, functionRange) {
  if (typeof pairSource !== 'string' || typeof functionRange !== 'function'
      || !pairSource.startsWith(MARKER) || pairSource.includes('pointPairReliefTraceActorCoordinateQA:')) {
    throw TypeError('Fresh point-pair relief source required for trace actor coordinate QA');
  }
  const fieldRange = functionRange(pairSource, 'globalReliefField');
  if (!fieldRange?.text || fieldRange.text.split(GLOBAL_RELIEF_FIELD_POINT_BLOCK).length !== 2) {
    throw Error('Point pair trace actor coordinate anchor drift');
  }
  const patchedField = fieldRange.text.replace(GLOBAL_RELIEF_FIELD_POINT_BLOCK, GLOBAL_RELIEF_FIELD_ACTOR_COORDINATE_REUSE);
  return MARKER + TRACE_ACTOR_COORDINATE_QA_MARKER + pairSource.slice(MARKER.length).replace(fieldRange.text, patchedField);
}

export function specializePointPairReliefSource(source, functionRange, { traceActorCoordinateQA = false } = {}) {
  if (typeof source !== 'string' || source.length > 4 * 1024 * 1024
      || typeof functionRange !== 'function' || source.includes('pointPairReliefSource:')) {
    throw TypeError('Unmodified canonical point pair relief source required');
  }
  if (!source.includes('fn globalReliefHeaderOk(')) throw Error('Canonical globalReliefHeaderOk required');
  const changes = [];
  for (const [name, pin] of Object.entries(PINS)) {
    const token = `fn ${name}(`;
    if (!source.includes(token)) continue; // Entry selection can prune unused functions.
    const start = source.indexOf(token);
    if (source.indexOf(token, start + 1) !== -1) throw Error('Point pair relief range drift: ' + name);
    const r = functionRange(source, name);
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)
        || r.start !== start || r.start < 0 || r.end <= r.start || r.end > source.length
        || source.slice(r.start, r.end) !== r.text || !r.text.startsWith(token)) {
      throw Error('Point pair relief range drift: ' + name);
    }
    let hash = 2166136261;
    for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (hash !== pin) throw Error('Point pair relief policy drift: ' + name);
    let text = r.text;
    if (name === 'globalReliefHeaderOk') {
      text = once(text, '(version != 1.0 && version != 2.0 && version != 3.0 && version != 4.0)',
        '(version != 3.0 && version != 4.0)');
      text = block(text, 'if (version == 3.0 || version == 4.0)', true);
      text = once(text, 'if (parentVersion != 1.0 && parentVersion != 2.0)',
        'if (parentVersion != 1.0 || cameraPointer != 0.0)');
      text = once(text, 'parentVersion == 1.0 && cameraPointer == 0.0 && (version < 3.0 || parentEnd == need)',
        'parentEnd == need');
      const tail = text.indexOf('  if (parentVersion == 1.0)');
      if (tail < 0) throw Error('Point pair relief parent tail drift');
      text = text.slice(0, tail) + '  return parentEnd == need + 602u * 602u;\n}';
    } else if (name === 'globalReliefParentVersion') {
      text = 'fn globalReliefParentVersion() -> f32 {\n  return 1.0;\n}';
    } else if (name === 'globalReliefSampleHeight') {
      text = 'fn globalReliefSampleHeight(lat: f32, lon: f32) -> f32 {\n  return globalReliefPrimaryHeight(lat, lon);\n}';
    } else {
      text = block(text, 'if (globalReliefParentVersion() == 2.0');
    }
    changes.push({ ...r, text });
  }
  let result = source;
  for (const r of changes.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, r.start) + r.text + result.slice(r.end);
  }
  result = MARKER + result;
  return traceActorCoordinateQA === true ? applyTraceActorCoordinateReuse(result, functionRange) : result;
}
