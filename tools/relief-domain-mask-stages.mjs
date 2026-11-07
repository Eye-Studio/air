import { buildReliefDomainCacheConsumer } from './relief-domain-cache-consumer.mjs';
import { RELIEF_DOMAIN_CACHE_ABI as ABI } from './relief-domain-cache-abi.mjs';

const fail = message => { throw Error(`Domain mask stages: ${message}`); };
function once(code, before, after) {
  if (code.split(before).length !== 2) fail('source anchor drift');
  return code.replace(before, after);
}
function get(code, selector, name) {
  const mask = selector.maskStageComments(code), range = selector.functionRange(code, name);
  const matches = [...mask.matchAll(new RegExp('\\bfn\\s+' + name + '\\s*\\(', 'g'))];
  if (mask.length !== code.length || matches.length !== 1 || !range || !Number.isInteger(range.start)
    || !Number.isInteger(range.end) || range.start < 0 || range.end <= range.start || range.end > code.length
    || range.start !== matches[0].index || code.slice(range.start, range.end) !== range.text
    || !range.text.startsWith(`fn ${name}(`) || !range.text.endsWith('}')) fail('selector function range drift');
  return range;
}
function replaceFunction(code, selector, name, text) {
  const r = get(code, selector, name);
  return code.slice(0, r.start) + text + code.slice(r.end);
}
const admissionGuard = `
fn qaMaskAdmissionValid(count: u32) -> bool {
  return qaDomainAdmission.frameTag != 0u && qaDomainAdmission.sourceTag != 0u
    && count > 0u && count <= 65536u && qaDomainAdmission.queryCount == count;
}
`;
const completionBinding = 12;
const layout = (binding, type, minBindingSize) => ({ binding, visibility: 4, buffer: { type, minBindingSize } });

/** Split QA graph only. Caller serializes producer -> fast -> fallback passes. */
export function buildReliefDomainMaskStages(reference, selector) {
  if (arguments.length !== 2) fail('reference and selector only; no options');
  // This also pins the whole canonical source and checks the original layouts.
  const fast = buildReliefDomainCacheConsumer(reference, selector);
  let code = replaceFunction(fast.code, selector, 'qaCacheCanonicalDistance', '');
  code = replaceFunction(code, selector, 'intersectGlobalReliefDistance', `fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  let attempt = qaCacheTryDistance(ro, rd, minT, maxT);
  if (attempt.y > 0.5 && attempt.x < 0.0) { return attempt.x; }
  qaCacheDeferred = true;
  return -1.0;
}`);
  code = once(code, '@group(3) @binding(8) var<storage,read_write> qaCacheRecovery: array<vec4u>;\n', '');
  code = once(code, 'qaCacheCounters = gid.x < arrayLength(&qaCacheStats) && gid.x < arrayLength(&qaCacheRecovery);',
    'qaCacheCounters = gid.x < arrayLength(&qaCacheStats);');
  code = once(code, '    qaCacheRecovery[gid.x] = vec4u(0u);\n', '');
  let entry = get(code, selector, 'bodyQueryMain').text;
  entry = once(entry, '  if (gid.x >= count) { return; }', `  if (gid.x >= count) { return; }
  if (!qaMaskAdmissionValid(count) || arrayLength(&qaMaskCompletions) < count) { return; }
  qaCacheDeferred = false;`);
  entry = once(entry, '  bodyQueryResults[gid.x] = intersectGravityBody(query.origin, query.direction);',
    `  let qaMaskResult = intersectGravityBody(query.origin, query.direction);
  if (!qaCacheDeferred) { bodyQueryResults[gid.x] = qaMaskResult; }
  // Publish result first; the next pass consumes this completion packet.
  qaMaskCompletions[gid.x] = vec4u(qaDomainAdmission.frameTag, qaDomainAdmission.sourceTag,
    gid.x, select(1u, 0u, qaCacheDeferred));`);
  code = replaceFunction(code, selector, 'bodyQueryMain', entry);
  code += `
var<private> qaCacheDeferred: bool;
@group(3) @binding(12) var<storage,read_write> qaMaskCompletions: array<vec4u>;
` + admissionGuard;
  if (/\b(?:qaCacheCanonicalDistance|qaCacheRecovery)\b/.test(selector.maskStageComments(code))) fail('inline recovery remains in fast stage');
  fast.code = code; fast.id = 'reliefDomainMaskFastQa';
  fast.bindGroups[3].entries = fast.bindGroups[3].entries.filter(e => e.binding !== ABI.recoveryBinding);
  fast.bindGroups[3].entries.push(layout(completionBinding, 'storage', 16));
  for (const key of ['recoveryName', 'recoveryStatsBinding', 'recoveryLanes']) delete fast.manifest[key];
  Object.assign(fast.manifest, { recoverHits: false, canonicalRecoveryInline: false,
    activation: 'QA split miss mask only; no ordinary activation',
    completionBinding, completionStride: 16, completionName: 'qaMaskCompletions',
    wholeQueryDeferral: true, immutableQuerySourceFrameBundleRequired: true,
    missAcceptance: 'Only completed relief misses may publish; hits/exhaustion defer the entire query',
    requiredPassOrder: ['producer', 'fast', 'fallback'] });

  const fallback = structuredClone(reference);
  const root = get(fallback.code, selector, 'intersectGlobalReliefDistance');
  const instrumentedRoot = once(root.text, '  for (var i = 0; i < stepLimit; i = i + 1) {',
    '  for (var i = 0; i < stepLimit; i = i + 1) {\n    if (qaMaskRecoveryAvailable) { qaMaskRecovery[qaMaskFallbackId].y += 1u; }');
  fallback.code = replaceFunction(fallback.code, selector, 'intersectGlobalReliefDistance', instrumentedRoot);
  entry = get(fallback.code, selector, 'bodyQueryMain').text;
  entry = once(entry, '  let query = bodyQueries[gid.x];', `  let query = bodyQueries[gid.x];
  qaMaskFallbackId = gid.x;
  qaMaskRecoveryAvailable = gid.x < arrayLength(&qaMaskRecovery);
  if (qaMaskRecoveryAvailable) { qaMaskRecovery[gid.x] = vec4u(0u); }
  if (qaMaskAdmissionValid(count) && arrayLength(&qaMaskCompletions) >= count) {
    let completion = qaMaskCompletions[gid.x];
    let existing = bodyQueryResults[gid.x];
    let finite = (bitcast<u32>(existing) & 0x7f800000u) != 0x7f800000u;
    if (completion.x == qaDomainAdmission.frameTag && completion.y == qaDomainAdmission.sourceTag
      && completion.z == gid.x && completion.w == 1u && finite && (existing == -1.0 || existing >= 0.0)) { return; }
  }
  if (qaMaskRecoveryAvailable) { qaMaskRecovery[gid.x].x = 1u; }`);
  fallback.code = replaceFunction(fallback.code, selector, 'bodyQueryMain', entry);
  // Only admission is needed here, not the cache header/record declarations.
  fallback.code += `
struct QaDomainCacheAdmission { frameTag: u32, sourceTag: u32, queryCount: u32, slotsPerQuery: u32, }
@group(3) @binding(10) var<uniform> qaDomainAdmission: QaDomainCacheAdmission;
@group(3) @binding(8) var<storage,read_write> qaMaskRecovery: array<vec4u>;
@group(3) @binding(12) var<storage,read> qaMaskCompletions: array<vec4u>;
var<private> qaMaskFallbackId: u32;
var<private> qaMaskRecoveryAvailable: bool;
` + admissionGuard;
  fallback.id = 'reliefDomainMaskFallbackQa';
  fallback.bindGroups[3].entries.push(layout(ABI.recoveryBinding, 'storage', 16),
    layout(ABI.admissionBinding, 'uniform', ABI.admissionBytes), layout(completionBinding, 'read-only-storage', 16));
  fallback.manifest = { ...fallback.manifest, qaOnly: true,
    activation: 'QA canonical fallback only; no ordinary activation',
    sourceSHA256: fast.manifest.sourceSHA256, completionBinding, completionStride: 16, completionName: 'qaMaskCompletions',
    admissionBinding: ABI.admissionBinding, recoveryStatsBinding: ABI.recoveryBinding, statsStride: 16,
    recoveryName: 'qaMaskRecovery', immutableQuerySourceFrameBundleRequired: true,
    requiredPassOrder: ['producer', 'fast', 'fallback'], cpuPerRayBounds: false,
    canRejectRay: false, qualityAccepted: false, fieldCertificate: false,
    portableWgslCertificate: false, fullSceneAccepted: false, performanceAccepted: false };
  return { fast, fallback };
}
