import { createHash } from 'node:crypto';

const pin = '69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc';
const fail = message => { throw Error(`Body query range stage: ${message}`); };
const originalEntry = `fn bodyQueryMain(@builtin(global_invocation_id) gid: vec3u) {
  let count = min(arrayLength(&bodyQueries), arrayLength(&bodyQueryResults));
  if (gid.x >= count) { return; }
  let query = bodyQueries[gid.x];
  bodyQueryResults[gid.x] = intersectGravityBody(query.origin, query.direction);
}`;
const rangeEntry = `fn bodyQueryMain(@builtin(global_invocation_id) gid: vec3u) {
  let total = min(qaBodyRange.total, min(arrayLength(&bodyQueries), arrayLength(&bodyQueryResults)));
  if (qaBodyRange.reserved != 0u) { return; }
  if (qaBodyRange.first > total) { return; }
  if (qaBodyRange.count > total - qaBodyRange.first) { return; }
  if (gid.x >= qaBodyRange.count) { return; }
  let id = qaBodyRange.first + gid.x;
  let query = bodyQueries[id];
  bodyQueryResults[id] = intersectGravityBody(query.origin, query.direction);
}`;
const declaration = `
struct QaBodyRange { first: u32, count: u32, total: u32, reserved: u32, }
@group(3) @binding(2) var<uniform> qaBodyRange: QaBodyRange;
`;

/** Profiling-only range view of the pinned, otherwise unmodified query kernel. */
export function buildBodyQueryRangeStage(stage, selector) {
  if (arguments.length !== 2 || !stage || typeof stage.code !== 'string' || stage.code.length > 16 * 1024 * 1024
    || stage.entryPoint !== 'bodyQueryMain' || !Array.isArray(stage.bindGroups) || stage.bindGroups.length !== 4
    || !Array.from(stage.bindGroups).every(g => Array.isArray(g?.entries)
      && Array.from(g.entries).every(e => e && Number.isInteger(e.binding) && e.binding >= 0)
      && new Set(g.entries.map(e => e.binding)).size === g.entries.length)
    || typeof selector?.maskStageComments !== 'function' || typeof selector?.functionRange !== 'function') {
    fail('canonical bodyQueryMain stage and selector required; no options');
  }
  const code = stage.code, mask = selector.maskStageComments(code), entries = stage.bindGroups[3].entries;
  if (mask.length !== code.length) fail('comment mask drift');
  if (/\b(?:QaBodyRange|qaBodyRange)\b/.test(mask)) fail('range namespace collision');
  if (entries.some(e => e.binding === 2) || /@group\(3\)\s*@binding\(2\)/.test(mask)) fail('range binding collision');
  const sourceSHA256 = createHash('sha256').update(code).digest('hex');
  if (sourceSHA256 !== pin) fail('audited full-stage source drift');
  if (entries.length !== 2) fail('canonical query group layout required');
  for (const [binding, type, size] of [[0, 'read-only-storage', 32], [1, 'storage', 4]]) {
    const found = entries.filter(e => e.binding === binding);
    if (found.length !== 1 || found[0].visibility !== 4 || found[0].buffer?.type !== type
      || found[0].buffer.minBindingSize !== size || found[0].texture || found[0].storageTexture || found[0].sampler
      || ![undefined, false].includes(found[0].buffer.hasDynamicOffset)) fail('canonical query/result layout required');
  }
  const range = selector.functionRange(code, 'bodyQueryMain');
  const matches = [...mask.matchAll(/\bfn\s+bodyQueryMain\s*\(/g)];
  if (matches.length !== 1 || !range || !Number.isInteger(range.start) || !Number.isInteger(range.end)
    || range.start < 0 || range.end <= range.start || range.end > code.length || matches[0].index !== range.start
    || code.slice(range.start, range.end) !== range.text || range.text !== originalEntry) fail('canonical entry range drift');
  const candidate = structuredClone(stage);
  candidate.code = code.slice(0, range.start) + rangeEntry + code.slice(range.end) + declaration;
  candidate.bindGroups[3].entries.push({ binding: 2, visibility: 4, buffer: { type: 'uniform', minBindingSize: 16 } });
  candidate.manifest = { ...candidate.manifest, qaOnly: true, profilingOnly: true, sourceSHA256,
    activation: 'Fixed-reference query-range profiling only; no ordinary activation',
    rangeGroup: 3, rangeBinding: 2, rangeBytes: 16, rangeName: 'qaBodyRange',
    rangeFields: ['first', 'count', 'total', 'reserved'], reservedMustBeZero: true,
    queryStride: 32, resultStride: 4, workgroupSize: [64, 1, 1], cpuPerRayBounds: false,
    qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false, fullSceneAccepted: false };
  return candidate;
}
