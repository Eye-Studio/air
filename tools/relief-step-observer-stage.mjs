import { createHash } from 'node:crypto';

const pins = new Set([
  '69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc',
  'b70c26077588dc1df6c5d0eb3aadc077c65e6b315209ea58bb0fb5e526b485c5',
]);
const fail = message => { throw Error(`Relief step observer: ${message}`); };
function once(text, before, after) {
  if (text.split(before).length !== 2) fail('source boundary drift');
  return text.replace(before, after);
}

/** Fixed-source QA instrumentation; the caller limits the diagnostic batch to 12 queries. */
export function buildReliefStepObserverStage(stage, selector) {
  if (arguments.length !== 2 || !stage || typeof stage.code !== 'string' || stage.code.length > 16 * 1024 * 1024
    || stage.entryPoint !== 'bodyQueryMain' || !Array.isArray(stage.bindGroups) || stage.bindGroups.length !== 4
    || !stage.bindGroups.every(group => Array.isArray(group?.entries))
    || typeof selector?.maskStageComments !== 'function' || typeof selector?.functionRange !== 'function') {
    fail('complete canonical bodyQueryMain stage and selector required; no options');
  }
  const code = stage.code, masked = selector.maskStageComments(code);
  if (masked.length !== code.length) fail('comment mask drift');
  if (/\b(?:qaStepId|qaStepRecords|qaStepStats|qaStoreStep)\b/.test(masked)) fail('namespace collision');
  const entries = stage.bindGroups[3].entries;
  if (entries.some(entry => [4, 5].includes(entry?.binding))
    || /@group\(3\)\s*@binding\([45]\)/.test(masked)) fail('binding collision');
  const sourceSHA256 = createHash('sha256').update(code).digest('hex');
  if (!pins.has(sourceSHA256)) fail('canonical full-stage source drift');
  if (entries.length !== 2) fail('canonical query group layout required');
  for (const [binding, type] of [[0, 'read-only-storage'], [1, 'storage']]) {
    const matches = entries.filter(entry => entry?.binding === binding);
    if (matches.length !== 1 || matches[0].buffer?.type !== type || matches[0].visibility !== 4
      || matches[0].texture || matches[0].storageTexture || matches[0].sampler
      || (matches[0].buffer.hasDynamicOffset !== undefined && matches[0].buffer.hasDynamicOffset !== false)) {
      fail('canonical query/result layout required');
    }
  }
  const get = name => {
    const matches = [...masked.matchAll(new RegExp('\\bfn\\s+' + name + '\\s*\\(', 'g'))];
    const range = selector.functionRange(code, name);
    if (matches.length !== 1 || !range || !Number.isInteger(range.start) || !Number.isInteger(range.end)
      || range.start < 0 || range.end <= range.start || range.end > code.length || matches[0].index !== range.start
      || code.slice(range.start, range.end) !== range.text || !range.text.startsWith(`fn ${name}(`)) fail('function range drift');
    return range;
  };
  const root = get('intersectGlobalReliefDistance'), entry = get('bodyQueryMain');
  let rootText = once(root.text, '-> f32 {', '-> f32 {\n  qaStepStats[qaStepId].x += 1u;');
  rootText = once(rootText, 'for (var i = 0; i < stepLimit; i = i + 1) {',
    'for (var i = 0; i < stepLimit; i = i + 1) {\n    qaStepStats[qaStepId].y += 1u;');
  for (const [statement, call] of [
    ['var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);', 'qaStoreStep(t, trace.x, 0.0);'],
    ['let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);', 'qaStoreStep(tNext, nextTrace.x, 1.0);'],
  ]) rootText = once(rootText, statement, statement + '\n    ' + call);
  const entryText = once(entry.text, '  if (gid.x >= count) { return; }',
    `  if (gid.x >= count) { return; }
  if (gid.x >= min(arrayLength(&qaStepStats), arrayLength(&qaStepRecords) / 2048u)) { return; }
  qaStepId = gid.x;
  qaStepStats[qaStepId] = vec4u(0u);`);
  const edits = [{ ...root, text: rootText }, { ...entry, text: entryText }].sort((a, b) => b.start - a.start);
  if (edits[1].end > edits[0].start) fail('overlapping function ranges');
  const candidate = structuredClone(stage);
  for (const edit of edits) candidate.code = candidate.code.slice(0, edit.start) + edit.text + candidate.code.slice(edit.end);
  candidate.code += `
var<private> qaStepId: u32;
@group(3) @binding(4) var<storage, read_write> qaStepRecords: array<vec4f>;
@group(3) @binding(5) var<storage, read_write> qaStepStats: array<vec4u>;
fn qaStoreStep(t: f32, field: f32, kind: f32) {
  let eventIndex = qaStepStats[qaStepId].z;
  qaStepStats[qaStepId].z += 1u;
  if (eventIndex >= 2048u) {
    qaStepStats[qaStepId].w += 1u;
    return;
  }
  qaStepRecords[qaStepId * 2048u + eventIndex] = vec4f(t, field, kind, 0.0);
}
`;
  for (const binding of [4, 5]) candidate.bindGroups[3].entries.push({ binding, visibility: 4, buffer: { type: 'storage', minBindingSize: 16 } });
  candidate.manifest = { ...candidate.manifest, qaOnly: true, diagnosticOnly: true, sourceSHA256,
    activation: 'QA diagnostic only; no ordinary activation', slotsPerQuery: 2048, stepStride: 16, statsStride: 16,
    stepGroup: 3, stepBinding: 4, statsBinding: 5, stepName: 'qaStepRecords', statsName: 'qaStepStats',
    runtimeQueryLimit: 12, perInvocationPrivate: true,
    qualityAccepted: false, performanceAccepted: false, fullSceneAccepted: false };
  return candidate;
}
