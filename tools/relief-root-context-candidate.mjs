import { createHash } from 'node:crypto';

const pins = Object.freeze({
  intersectGlobalReliefDistance: 'cb6c751867d1f761e9fd4da8e241e811ab79cb20e1bb218844bc1b7040925b21',
  globalReliefTraceSample: '48e49a30602a9c909252aff27e0bec2dd7116c2d55eb6ea06c508ae401d3a658',
  pointFusionField: 'e6fc4cffd34e156980fa4a9fdb2717c5dceb3ade8847783559a2437b8a7278ef',
  pointFusionLocalTrace: '2ab8d8c6e29ac73b0c31a0ab0b184402d3f9e386e9d2080e7c26c80f3c8dc731',
  globalReliefPointFrameAt: '6496a43353933d846e23bef56aa62266ba3ee55a9f7520042997c079eb574f87',
  globalReliefPointDistanceAt: '4d748b0b01431e25d363c6b0ea53a7fab9815b1b68fb9c47d58274fb48ec9e39',
  globalReliefPointVector: '2b9ae1edd07dea7806d0bb9127b8d1f815e7060783d9eeb8af0a062e3586d715',
  globalReliefEnabled: 'ba7b647909d1835381e1d74333ec4e1e599c075563d914d44581c19361819da5',
  globalReliefHeaderOk: '815060b5f951405ece872a3a199c64f036e53640737fd1f69675297e19489086',
});
const rootName = 'intersectGlobalReliefDistance';
const fail = message => { throw Error(`Relief root context candidate: ${message}`); };
const hash = text => createHash('sha256').update(text).digest('hex');
function replace(text, before, after, count = 1) {
  if (text.split(before).length !== count + 1) fail('replacement boundary drift');
  return text.split(before).join(after);
}

/** Fixed-source QA experiment: immutable actor metadata lives in one root call. */
export function buildReliefRootContextCandidate(stage, selector) {
  if (!stage || typeof stage.code !== 'string' || stage.code.length > 16 * 1024 * 1024
    || !['bodyQueryMain', 'skyQueryColorMain'].includes(stage.entryPoint)
    || !Array.isArray(stage.bindGroups) || !Array.isArray(stage.bindGroups[0]?.entries)
    || typeof selector?.maskStageComments !== 'function' || typeof selector?.functionRange !== 'function') {
    fail('complete generated body-query or reference sky stage required');
  }
  if (stage.entryPoint === 'skyQueryColorMain' && stage.manifest?.reference !== true) fail('reference sky stage required');
  const code = stage.code, masked = selector.maskStageComments(code);
  if (masked.length !== code.length) fail('comment mask offset drift');
  if (/\b(?:QaReliefRootContext|qaRootTraceSample|qaRootField|qaRootLocalTrace|qaContext|qaDescriptor)\b/.test(masked)) {
    fail('namespace collision');
  }
  for (const marker of ['singlePointReliefSource:v3-parent1-no-camera',
    'pointSampleFusion:v3-single-invocation', 'pointParentElision:exact-weight-one']) {
    if (code.split(`// ${marker}\n`).length !== 2 || code.split(marker.split(':')[0] + ':').length !== 2) {
      fail('specialization marker drift');
    }
  }
  const get = name => {
    const matches = [...masked.matchAll(new RegExp('\\bfn\\s+' + name + '\\s*\\(', 'g'))];
    if (matches.length !== 1) fail(`function range drift: ${name}`);
    const range = selector.functionRange(code, name);
    if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)
      || range.start < 0 || range.end <= range.start || range.end > code.length
      || code.slice(range.start, range.end) !== range.text
      || matches.length !== 1 || matches[0].index !== range.start
      || !range.text.startsWith(`fn ${name}(`)) fail(`function range drift: ${name}`);
    if (pins[name] && hash(range.text) !== pins[name]) fail(`canonical function drift: ${name}`);
    return range;
  };
  get(stage.entryPoint);
  const functions = Object.fromEntries(Object.keys(pins).map(name => [name, get(name)]));
  const fields = stage.bindGroups[0].entries.filter(entry => entry?.binding === 18);
  if (fields.length !== 1 || fields[0].buffer?.type !== 'read-only-storage'
    || fields[0].texture || fields[0].storageTexture
    || !Number.isInteger(fields[0].visibility) || fields[0].visibility <= 0
    || fields[0].visibility > 7 || !(fields[0].visibility & 4)
    || (fields[0].buffer.hasDynamicOffset !== undefined && fields[0].buffer.hasDynamicOffset !== false)) {
    fail('readonly relief buffer layout required');
  }
  const declarations = [...masked.matchAll(/\bvar(?:<[^>]*>)?\s+globalRelief\s*:[^;]*;/g)];
  if (declarations.length !== 1 || declarations[0][0] !== 'var<storage, read> globalRelief: array<f32>;'
    || !masked.includes('@group(0) @binding(18) ' + declarations[0][0])) fail('canonical relief buffer declaration required');
  const frames = masked.match(/\bstruct\s+PointHeightFrame\s*\{[^{}]*\}/g);
  const expectedFrame = 'struct PointHeightFrame { anchor: vec4f, east: vec4f, north: vec4f, up: vec4f, grid: vec4f, projection: vec4f, gradient: vec4f, contract: vec4f, }';
  if (frames?.length !== 1 || frames[0].replace(/\s/g, '') !== expectedFrame.replace(/\s/g, '')) fail('canonical frame layout required');

  let trace = functions.globalReliefTraceSample.text;
  trace = replace(trace, 'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32)',
    'fn qaRootTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32, ctx: QaReliefRootContext)');
  trace = replace(trace, 'let d = u32(globalRelief[15]);', 'let d = ctx.descriptor;');
  trace = replace(trace, 'globalReliefPointDistanceAt(d, pos)', 'length(pos - ctx.frame.anchor.xyz) - ctx.broadRadius');
  trace = replace(trace, 'let frame = globalReliefPointFrameAt(d);', 'let frame = ctx.frame;');
  trace = replace(trace, 'globalRelief[u32(globalRelief[15]) + 3u]', 'ctx.parentBound', 2);
  trace = replace(trace, 'pointFusionField(pos, d, frame, coordinate)', 'qaRootField(pos, d, frame, coordinate, ctx)');
  trace = replace(trace, 'pointFusionLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd), frame, coordinate)',
    'qaRootLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd), frame, coordinate, ctx)');
  let field = replace(functions.pointFusionField.text,
    'fn pointFusionField(pos: vec3f, d: u32, frame: PointHeightFrame, coordinate: vec2f)',
    'fn qaRootField(pos: vec3f, d: u32, frame: PointHeightFrame, coordinate: vec2f, ctx: QaReliefRootContext)');
  field = replace(field, 'u32(globalRelief[d + 2u])', 'ctx.data');
  let local = replace(functions.pointFusionLocalTrace.text,
    'fn pointFusionLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32, frame: PointHeightFrame, coordinate: vec2f)',
    'fn qaRootLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32, frame: PointHeightFrame, coordinate: vec2f, ctx: QaReliefRootContext)');
  local = replace(local, 'u32(globalRelief[d + 2u])', 'ctx.data');
  local = replace(local, 'globalRelief[d + 3u]', 'ctx.parentBound', 2);

  const root = functions[rootName];
  let replacement = replace(root.text, '  if (!(rdLen > 1.0e-12)) { return miss; }',
    `  if (!(rdLen > 1.0e-12)) { return miss; }
  let qaDescriptor = u32(globalRelief[15]);
  let qaContext = QaReliefRootContext(qaDescriptor, u32(globalRelief[qaDescriptor + 2u]),
    globalRelief[qaDescriptor + 3u], globalRelief[qaDescriptor + 36u], globalReliefPointFrameAt(qaDescriptor));`);
  for (const t of ['t', 'tNext']) replacement = replace(replacement,
    `globalReliefTraceSample(ro + rd * ${t}, rd, tangentSpeed)`,
    `qaRootTraceSample(ro + rd * ${t}, rd, tangentSpeed, qaContext)`);
  const candidate = structuredClone(stage);
  candidate.code = code.slice(0, root.start) + replacement + code.slice(root.end) + `
struct QaReliefRootContext {
  descriptor: u32, data: u32, parentBound: f32, broadRadius: f32, frame: PointHeightFrame,
}
${field}
${local}
${trace}
`;
  candidate.manifest = { ...candidate.manifest, activation: 'QA candidate only; no ordinary activation',
    qaOnly: true, immutableSource: true, rootLocal: true, requiresImmutableFieldDuringRoot: true,
    contextType: 'QaReliefRootContext', rootFunction: rootName, traceFunction: 'qaRootTraceSample',
    fieldFunction: 'qaRootField', localTraceFunction: 'qaRootLocalTrace',
    changesBindings: false, preservesHeaderValidation: true,
    sourceFunctionHashes: { ...pins }, performanceAccepted: false, fullSceneAccepted: false };
  return candidate;
}
