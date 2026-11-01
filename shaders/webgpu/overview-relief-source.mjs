// Shared source capability. Host must reject incompatible publications;
// returning false from HeaderOk is NOT a streaming downgrade policy.
const MARKER = '// overviewReliefSource:overview-v1-no-fine-no-point\n';
const FINE_MARKER = '// parentFineReliefSource:parent-v1-one-fine-no-point\n';
const PINS = Object.freeze({
  globalReliefHeaderOk: 0xf61438b1,
  globalReliefSampleHeight: 0x11ae358e,
  globalReliefField: 0x59e9b086,
  // Independent exact pins: canonical, and published positive-grazing-v3 /
  // composition-v1. Both retain the identical v1 final return; all directional
  // additions are inside the existing version>=3 branch.
  globalReliefTraceSample: Object.freeze([0xca82fedf, 0xbf21c50d]),
  globalReliefNormal: 0x8c530961,
  intersectGlobalReliefDistance: 0xb3525c92,
  globalReliefCoarseHeight: 0xb92376aa,
  globalReliefRadialAltitude: 0x162c8fef,
});
function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Overview relief anchor drift');
  return text.replace(before, after);
}
function between(text, first, last, replacement) {
  if (text.split(first).length !== 2 || text.split(last).length !== 2) throw Error('Overview relief block drift');
  const start = text.indexOf(first), end = text.indexOf(last, start);
  if (end < start) throw Error('Overview relief block order');
  return text.slice(0, start) + replacement + text.slice(end);
}

/** Shared version1 parent specialization; wrappers select no-fine or one-fine.
 * Existing bindings/coarse wrap/poles/radial precision and v1 solver policy stay.
 * Does not prune newly unreachable functions: caller may reselect its entry
 * closure after this transform. Optional functions may already be stage-pruned.
 */
function specializeParentReliefSource(source, functionRange, fine) {
  if (typeof source !== 'string' || source.length > 4 * 1024 * 1024
      || typeof functionRange !== 'function' || source.includes('overviewReliefSource:')
      || source.includes('parentFineReliefSource:')) {
    throw TypeError('Unmodified canonical overview relief source required');
  }
  if (!source.includes('fn globalReliefHeaderOk(')) throw Error('Canonical globalReliefHeaderOk required');
  const ranges = new Map();
  for (const [name, pin] of Object.entries(PINS)) {
    const token = `fn ${name}(`;
    if (!source.includes(token)) continue;
    const r = functionRange(source, name);
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)
        || r.start < 0 || r.end <= r.start || r.end > source.length
        || source.slice(r.start, r.end) !== r.text || !r.text.startsWith(token)
        || source.indexOf(token) !== r.start || source.indexOf(token, r.start + 1) !== -1) {
      throw Error('Overview relief range drift: ' + name);
    }
    let hash = 2166136261;
    for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (Array.isArray(pin) ? !pin.includes(hash) : hash !== pin) {
      throw Error('Overview relief canonical policy drift: ' + name);
    }
    ranges.set(name, r);
  }
  const changes = [];
  for (const [name, r] of ranges) {
    let text = r.text;
    if (name === 'globalReliefHeaderOk') {
      text = once(text,
        '(version != 1.0 && version != 2.0 && version != 3.0 && version != 4.0)', 'version != 1.0');
      const prefix = text.slice(0, text.indexOf('  var parentVersion = version;'));
      text = fine ? prefix + '  let fineOffset = globalRelief[9];\n'
        + text.slice(text.indexOf('  let primaryOk ='), text.indexOf('  if (!primaryOk)'))
        + '  return primaryOk && globalRelief[15] == 0.0;\n}'
        : prefix + '  return globalRelief[9] == 0.0 && globalRelief[15] == 0.0;\n}';
    } else if (name === 'globalReliefSampleHeight') {
      text = 'fn globalReliefSampleHeight(lat: f32, lon: f32) -> f32 {\n  return '
        + (fine ? 'globalReliefPrimaryHeight' : 'globalReliefCoarseHeight') + '(lat, lon);\n}';
    } else if (name === 'globalReliefField') {
      text = between(text, '  if (globalRelief[0] >= 3.0) {',
        '  return globalReliefRadialAltitude(pos) - height;', '');
    } else if (name === 'globalReliefTraceSample') {
      text = 'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {\n'
        + '  return vec4f(globalReliefField(pos), globalRelief[6], 1e30, 0.0);\n}';
    } else if (name === 'globalReliefNormal') {
      if (fine) {
        text = between(text, '  if (globalReliefParentVersion() == 2.0', '  let gridHeight = select(', '');
        text = between(text, '  if (globalRelief[0] >= 3.0 && globalReliefPointDistance(pos)', '  var east = cross(', '');
      } else text = between(text, '  let ll = globalReliefLatLon(dir);', '  var east = cross(',
        '  let gridHeight = globalRelief[3];\n'
        + '  let cellAng = 3.14159265 / max(gridHeight, 2.0);\n'
        + '  var eps = max(R * cellAng, 1.0);\n');
    } else if (name === 'intersectGlobalReliefDistance') {
      text = between(text, '  var tangentSpeed = 0.0;', '  var t = tEnter;',
        '  var tangentSpeed = 0.0;\n  let stepLimit = GLOBAL_RELIEF_MAX_STEPS;\n');
      text = once(text, '    if (globalRelief[0] >= 3.0 && trace.w < 0.5) {\n'
        + '      rate = min(rate, rdLen + sqrt(max(0.0, trace.y * trace.y - 1.0)) * tangentSpeed);\n    }\n', '');
    }
    if (text !== r.text) changes.push({ ...r, text });
  }
  let result = source;
  for (const r of changes.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, r.start) + r.text + result.slice(r.end);
  }
  return (fine ? FINE_MARKER : MARKER) + result;
}

export function specializeOverviewReliefSource(source, functionRange) {
  return specializeParentReliefSource(source, functionRange, false);
}

/** Exact version1 parent plus one canonical602-square fine window, no camera
 * descriptor or point insertions. Keeps fine sampling/blending/normal stencil,
 * original192-step solver and all bindings. Requires owned host admission;
 * this transform alone must never select a renderer bank or drop new detail.
 */
export function specializeParentFineReliefSource(source, functionRange) {
  return specializeParentReliefSource(source, functionRange, true);
}
