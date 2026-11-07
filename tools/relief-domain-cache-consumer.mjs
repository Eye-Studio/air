import { createHash } from 'node:crypto';
import { RELIEF_DOMAIN_CACHE_ABI as ABI, reliefDomainCacheTypesWGSL } from './relief-domain-cache-abi.mjs';

const pin = '69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc';
const fail = text => { throw Error(`Domain cache consumer: ${text}`); };
function once(source, before, after) {
  if (source.split(before).length !== 2) fail('canonical source anchor drift');
  return source.replace(before, after);
}
function get(code, selector, name) {
  const mask = selector.maskStageComments(code), range = selector.functionRange(code, name);
  const matches = [...mask.matchAll(new RegExp('\\bfn\\s+' + name + '\\s*\\(', 'g'))];
  if (mask.length !== code.length || matches.length !== 1 || !range || !Number.isInteger(range.start)
    || !Number.isInteger(range.end) || range.start < 0 || range.end <= range.start || range.end > code.length
    || matches[0].index !== range.start || code.slice(range.start, range.end) !== range.text
    || !range.text.startsWith(`fn ${name}(`) || !range.text.endsWith('}')) fail('selector function range drift');
  return range;
}
const helpers = `
var<private> qaCacheId: u32;
var<private> qaCacheCounters: bool;
var<private> qaCacheEnabled: bool;
var<private> qaCacheHeader: QaDomainCacheHeader;
@group(3) @binding(6) var<storage,read> qaCacheRecords: array<QaDomainCacheRecord>;
@group(3) @binding(7) var<storage,read_write> qaCacheStats: array<vec4u>;
@group(3) @binding(8) var<storage,read_write> qaCacheRecovery: array<vec4u>;
fn qaCacheFinite(v: f32) -> bool {
  return (bitcast<u32>(v) & 0x7f800000u) != 0x7f800000u && abs(v) <= 1e30;
}
fn qaCacheFinite4(v: vec4f) -> bool {
  return qaCacheFinite(v.x) && qaCacheFinite(v.y) && qaCacheFinite(v.z) && qaCacheFinite(v.w);
}
fn qaCacheNormalOrZero(v: f32) -> bool {
  let magnitude = bitcast<u32>(v) & 0x7fffffffu;
  return magnitude == 0u || magnitude >= 0x00800000u;
}
fn qaCacheHeaderValid(ro: vec3f, rd: vec3f, queryCount: u32) -> bool {
  let a = qaDomainAdmission;
  if (a.frameTag == 0u || a.sourceTag == 0u || a.queryCount == 0u || a.queryCount > 65536u
    || a.queryCount != queryCount || a.slotsPerQuery == 0u || a.slotsPerQuery > 128u) { return false; }
  // Divide capacity before indexing; no multiply of unchecked admission values.
  if (qaCacheId >= a.queryCount || arrayLength(&qaDomainHeaders) < a.queryCount
    || arrayLength(&qaCacheRecords) / a.slotsPerQuery < a.queryCount) { return false; }
  let h = qaDomainHeaders[qaCacheId];
  if (!qaCacheFinite4(h.origin) || !qaCacheFinite4(h.direction) || !qaCacheFinite4(h.lattice)
    || any(abs(h.origin.xyz) > vec3f(1e9)) || any(abs(h.direction.xyz) > vec3f(1e9))
    || all(h.direction.xyz == vec3f(0.0))) { return false; }
  if (bitcast<u32>(h.origin.w) != 0u || bitcast<u32>(h.direction.w) != 0u
    || any(bitcast<vec3u>(h.origin.xyz) != bitcast<vec3u>(ro))
    || any(bitcast<vec3u>(h.direction.xyz) != bitcast<vec3u>(rd))
    || h.tags.x != a.frameTag || h.tags.y != a.sourceTag || h.tags.z != qaCacheId || h.tags.w != 1u) { return false; }
  if (h.lattice.x < 0.0 || h.lattice.y <= 0.0 || h.lattice.z <= h.lattice.x || h.lattice.z > 1e9
    || h.lattice.w < 1.0 || h.lattice.w > f32(a.slotsPerQuery) || h.lattice.w != floor(h.lattice.w)) { return false; }
  if (!qaCacheNormalOrZero(h.lattice.x) || !qaCacheNormalOrZero(h.lattice.y)
    || !qaCacheNormalOrZero(h.lattice.z)) { return false; }
  qaCacheHeader = h;
  return true;
}
fn qaCacheFind(t: f32) -> QaDomainCacheRecord {
  let empty = QaDomainCacheRecord(vec4f(0.0), vec4u(0u));
  let h = qaCacheHeader;
  if (!qaCacheEnabled || !qaCacheFinite(t) || !qaCacheNormalOrZero(t) || t < h.lattice.x || t >= h.lattice.z) { return empty; }
  let hint = floor((t - h.lattice.x) / h.lattice.y);
  if (!qaCacheFinite(hint) || hint < -1.0 || hint > h.lattice.w) { return empty; }
  let count = u32(h.lattice.w);
  let base = qaCacheId * qaDomainAdmission.slotsPerQuery;
  for (var delta = -1; delta <= 1; delta++) {
    let index = i32(hint) + delta;
    if (index < 0 || index >= i32(count)) { continue; }
    let r = qaCacheRecords[base + u32(index)];
    let v = r.intervalField;
    if (r.tags.x != qaDomainAdmission.frameTag || r.tags.y != qaDomainAdmission.sourceTag
      || r.tags.z != qaCacheId || r.tags.w != 1u || !qaCacheFinite4(v)) { continue; }
    if (!qaCacheNormalOrZero(v.x) || !qaCacheNormalOrZero(v.y)
      || v.x < h.lattice.x || v.y > h.lattice.z || v.x >= v.y || v.z > v.w) { continue; }
    // A lattice hint NEVER proves membership. The right endpoint is exclusive.
    if (t >= v.x && t < v.y) { return r; }
  }
  return empty;
}
`;
const loop = '  for (var i = 0; i < stepLimit; i = i + 1) {';
const injection = `
    if (qaCacheCounters) { qaCacheStats[qaCacheId].w += 1u; }
    if (qaCacheEnabled && !retryConservative && t >= qaCacheHeader.lattice.x && t < qaCacheHeader.lattice.z
      && f > max(0.05, abs(t) * 1e-6)) {
      qaCacheStats[qaCacheId].x += 1u;
      let cached = qaCacheFind(t);
      if (cached.tags.w == 1u) {
        let end = min(cached.intervalField.y, tExit);
        if (end > t && cached.intervalField.z > max(0.05, abs(end) * 1e-6)) {
          let endTrace = globalReliefTraceSample(ro + rd * end, rd, tangentSpeed);
          if (endTrace.x > max(0.05, abs(end) * 1e-6)) {
            qaCacheStats[qaCacheId].y += 1u;
            if (end >= tExit) { return miss; }
            t = end; f = endTrace.x; trace = endTrace;
            continue;
          }
        }
      }
      qaCacheStats[qaCacheId].z += 1u;
    }`;

/** Fixed-reference QA consumer. Producer owns the immutable certified bundle. */
export function buildReliefDomainCacheConsumer(stage, selector) {
  if (arguments.length !== 2 || !stage || typeof stage.code !== 'string' || stage.code.length > 16 * 1024 * 1024
    || stage.entryPoint !== 'bodyQueryMain' || !Array.isArray(stage.bindGroups) || stage.bindGroups.length !== 4
    || !stage.bindGroups.every(g => Array.isArray(g?.entries))
    || typeof selector?.functionRange !== 'function' || typeof selector?.maskStageComments !== 'function') fail('canonical bodyQuery stage and selector required');
  const mask = selector.maskStageComments(stage.code);
  if (/\b(?:qaCache\w*|QaDomainCache\w*|qaDomainHeaders|qaDomainAdmission)\b/.test(mask)) fail('cache namespace collision');
  const entries = stage.bindGroups[3].entries;
  if (entries.some(e => [6, 7, 8, 9, 10].includes(e?.binding))) fail('cache binding collision');
  if (createHash('sha256').update(stage.code).digest('hex') !== pin) fail('audited full-source drift');
  if (entries.length !== 2) fail('canonical query layout required');
  for (const [binding, type] of [[0, 'read-only-storage'], [1, 'storage']]) {
    const matches = entries.filter(e => e?.binding === binding);
    if (matches.length !== 1 || matches[0].buffer?.type !== type || matches[0].visibility !== 4
      || matches[0].texture || matches[0].storageTexture || matches[0].sampler
      || ![undefined, false].includes(matches[0].buffer.hasDynamicOffset)) fail('canonical query/result layout required');
  }
  const root = get(stage.code, selector, 'intersectGlobalReliefDistance'), entry = get(stage.code, selector, 'bodyQueryMain');
  let fast = once(root.text, loop, loop + injection);
  fast = once(fast, 'fn intersectGlobalReliefDistance(', 'fn qaCacheTryDistance(');
  fast = once(fast, '-> f32 {', '-> vec2f {');
  fast = fast.replaceAll('return miss;', 'return vec2f(miss,1.0);');
  for (const value of ['t', 'tNext', 'tHit']) fast = fast.replaceAll(`return ${value};`, `return vec2f(${value},0.0);`);
  fast = once(fast, '  return vec2f(miss,1.0);\n}', '  return vec2f(miss,0.0);\n}');
  let canonical = once(root.text, 'fn intersectGlobalReliefDistance(', 'fn qaCacheCanonicalDistance(');
  canonical = once(canonical, loop, loop + '\n    if (qaCacheCounters) { qaCacheRecovery[qaCacheId].y += 1u; }');
  const wrapper = `
fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  let attempt = qaCacheTryDistance(ro, rd, minT, maxT);
  if (attempt.y > 0.5 && attempt.x < 0.0) { return attempt.x; }
  if (qaCacheCounters) { qaCacheRecovery[qaCacheId].x += 1u; }
  return qaCacheCanonicalDistance(ro, rd, minT, maxT);
}
`;
  const entryText = once(entry.text, '  let query = bodyQueries[gid.x];', `  let query = bodyQueries[gid.x];
  qaCacheId = gid.x;
  qaCacheCounters = gid.x < arrayLength(&qaCacheStats) && gid.x < arrayLength(&qaCacheRecovery);
  qaCacheEnabled = false;
  if (qaCacheCounters) {
    qaCacheStats[gid.x] = vec4u(0u);
    qaCacheRecovery[gid.x] = vec4u(0u);
    qaCacheEnabled = qaCacheHeaderValid(query.origin, query.direction, count);
  }`);
  const edits = [{ ...root, text: fast + '\n' + canonical + wrapper }, { ...entry, text: entryText }].sort((a, b) => b.start - a.start);
  if (edits[1].end > edits[0].start) fail('overlapping function ranges');
  const candidate = structuredClone(stage);
  for (const edit of edits) candidate.code = candidate.code.slice(0, edit.start) + edit.text + candidate.code.slice(edit.end);
  candidate.code += reliefDomainCacheTypesWGSL + helpers;
  for (const [binding, type, minBindingSize] of [
    [ABI.consumerRecordsBinding, 'read-only-storage', ABI.recordStride], [ABI.statsBinding, 'storage', 16],
    [ABI.recoveryBinding, 'storage', 16], [ABI.headersBinding, 'read-only-storage', ABI.headerStride],
    [ABI.admissionBinding, 'uniform', ABI.admissionBytes],
  ]) candidate.bindGroups[3].entries.push({ binding, visibility: 4, buffer: { type, minBindingSize } });
  candidate.manifest = { ...candidate.manifest, qaOnly: true, sourceSHA256: pin, activation: 'QA cache consumer only; no ordinary activation',
    cacheABI: { ...ABI }, statsName: 'qaCacheStats', recoveryName: 'qaCacheRecovery',
    recordsBinding: ABI.consumerRecordsBinding, statsBinding: ABI.statsBinding, statsStride: 16,
    recoveryStatsBinding: ABI.recoveryBinding, headersBinding: ABI.headersBinding, admissionBinding: ABI.admissionBinding,
    rayIdentity: 'Dispatch-local gid.x, not original cohort query index',
    recordName: 'qaCacheRecords', headerName: 'qaDomainHeaders', admissionName: 'qaDomainAdmission',
    statLanes: ['attempts', 'skips', 'fallbacks', 'fastLoops'], recoveryLanes: ['calls', 'canonicalLoops', 'zero', 'zero'],
    recoverHits: true, missAcceptance: 'Completed misses only; hits and budget exhaustion rerun canonical root',
    invalidBundleBehavior: 'Disable cache; preserve canonical stepping and hit/exhaustion recovery',
    immutableSourceFrameBundleRequired: true, producerFieldProofRequired: true, cpuPerRayBounds: false,
    subnormalCacheEndpointFallback: true,
    fieldCertificate: false, portableWgslCertificate: false, canRejectRay: false,
    qualityAccepted: false, performanceAccepted: false, fullSceneAccepted: false };
  return candidate;
}
