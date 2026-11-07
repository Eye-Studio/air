import { createHash } from 'node:crypto';
import { createReliefInlineDomainWGSL } from './relief-inline-domain.mjs';
const check = (ok, text) => { if (!ok) throw Error('Domain skip candidate: ' + text); };
const once = (source, before, after) => { check(source.split(before).length === 2, 'Source anchor drift'); return source.replace(before, after); };
export function buildReliefDomainSkipCandidate(stage, selector, { pointFrame, grid, recoverHits = false }) {
  check(typeof recoverHits === 'boolean', 'Explicit recovery mode required');
  check(stage?.entryPoint === 'bodyQueryMain' && stage.bindGroups?.length === 4 && stage.bindGroups[3].entries.length === 2
    && typeof selector?.functionRange === 'function', 'Canonical body query stage required');
  check(createHash('sha256').update(stage.code).digest('hex') === '69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc', 'Audited elided/fused source required');
  const helper = createReliefInlineDomainWGSL({ pointFrame, grid, selector });
  const root = selector.functionRange(stage.code, 'intersectGlobalReliefDistance'), entry = selector.functionRange(stage.code, 'bodyQueryMain');
  let text = once(root.text, '  var t = tEnter;', `  var t = tEnter;
  var qaNextDomainAttempt = tEnter;
  let qaGrid = qaInlineFrameWord(4u);
  let qaCell = qaRectCells[0u].bounds;
  let qaSpan = R * min((qaCell.z - qaCell.x) / abs(qaGrid.z), (qaCell.w - qaCell.y) / abs(qaGrid.w)) / rdLen;`);
  text = once(text, '  for (var i = 0; i < stepLimit; i = i + 1) {', `  for (var i = 0; i < stepLimit; i = i + 1) {
    qaDomainSkipStats[qaDomainSkipId].w += 1u;
    if (!retryConservative && t >= qaNextDomainAttempt && qaDFinite(qaSpan) && qaSpan > 0.0
      && f > max(0.05, abs(t) * 1e-6)) {
      let qaEnd = min(t + qaSpan, tExit);
      qaNextDomainAttempt = qaEnd;
      if (qaEnd > t) {
        qaDomainSkipStats[qaDomainSkipId].x += 1u;
        let qaWorld = qaInlineWorldDomain(QaWorldInput(ro, t, rd, qaEnd));
        if (qaWorld.positionLo.w == 1.0 && qaWorld.positionHi.w == 1.0 && qaWorld.radial.z == 1.0
          && qaInlineBroadSupported(qaWorld)) {
          let qaBound = qaInlineSourceRectangle(QaRectWorld(qaWorld.positionLo, qaWorld.positionHi, qaWorld.coordinate, qaWorld.radial));
          if (qaBound.heightAndCount.w == 1.0 && qaBound.field.x > max(0.05, abs(qaEnd) * 1e-6)) {
            let qaEndTrace = globalReliefTraceSample(ro + rd * qaEnd, rd, tangentSpeed);
            // Endpoint guard is additional defense, not the whole-domain proof.
            if (qaEndTrace.x > max(0.05, abs(qaEnd) * 1e-6)) {
              qaDomainSkipStats[qaDomainSkipId].y += 1u;
              if (qaEnd >= tExit) { return miss; }
              t = qaEnd; f = qaEndTrace.x; trace = qaEndTrace;
              continue;
            }
          }
        }
        qaDomainSkipStats[qaDomainSkipId].z += 1u;
      }
    }`);
  if (recoverHits) {
    let fast = once(text, 'fn intersectGlobalReliefDistance(', 'fn qaDomainTryDistance(');
    fast = once(fast, '-> f32 {', '-> vec2f {');
    fast = fast.replaceAll('return miss;', 'return vec2f(miss,1.0);');
    for (const value of ['t', 'tNext', 'tHit']) fast = fast.replaceAll(`return ${value};`, `return vec2f(${value},0.0);`);
    fast = once(fast, '  return vec2f(miss,1.0);\n}', '  return vec2f(miss,0.0);\n}');
    let canonical = once(root.text, 'fn intersectGlobalReliefDistance(', 'fn qaDomainCanonicalDistance(');
    canonical = once(canonical, '  for (var i = 0; i < stepLimit; i = i + 1) {',
      '  for (var i = 0; i < stepLimit; i = i + 1) {\n    qaDomainRecoveryStats[qaDomainSkipId].y += 1u;');
    text = fast + '\n' + canonical + `
fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  let attempt = qaDomainTryDistance(ro,rd,minT,maxT);
  if (attempt.y > 0.5 && attempt.x < 0.0) { return attempt.x; }
  qaDomainRecoveryStats[qaDomainSkipId].x += 1u;
  return qaDomainCanonicalDistance(ro,rd,minT,maxT);
}
`;
  }
  let entryText = once(entry.text, '  if (gid.x >= count) { return; }', `  if (gid.x >= count) { return; }
  if (gid.x >= arrayLength(&qaDomainSkipStats)) { return; }
  qaDomainSkipId = gid.x;
  qaDomainSkipStats[gid.x] = vec4u(0u);`);
  if (recoverHits) entryText = once(entryText, '  qaDomainSkipStats[gid.x] = vec4u(0u);',
    '  qaDomainSkipStats[gid.x] = vec4u(0u);\n  if (gid.x >= arrayLength(&qaDomainRecoveryStats)) { return; }\n  qaDomainRecoveryStats[gid.x] = vec4u(0u);');
  const candidate = structuredClone(stage);
  for (const edit of [{ ...root, text }, { ...entry, text: entryText }].sort((a, b) => b.start - a.start)) {
    candidate.code = candidate.code.slice(0, edit.start) + edit.text + candidate.code.slice(edit.end);
  }
  candidate.code += helper.code + `
var<private> qaDomainSkipId: u32;
@group(3) @binding(7) var<storage,read_write> qaDomainSkipStats: array<vec4u>;
fn qaInlineBroadSupported(world: QaWorldOutput) -> bool {
  qaDValid = true;
  let anchor = qaInlineFrameWord(0u).xyz;
  let q = array<vec2f,3>(
    qaDSub(vec2f(world.positionLo.x,world.positionHi.x),qaDScalar(anchor.x)),
    qaDSub(vec2f(world.positionLo.y,world.positionHi.y),qaDScalar(anchor.y)),
    qaDSub(vec2f(world.positionLo.z,world.positionHi.z),qaDScalar(anchor.z)));
  // QA operation-tree envelope, not an arbitrary-reassociation certificate.
  let lengthRange = qaDWiden(qaDSqrt(qaDDot(q,q)),9.0);
  let broad = qaDSub(lengthRange,qaDScalar(globalRelief[u32(globalRelief[15])+36u]));
  return qaDValid && broad.y <= 1.0;
}
`;
  candidate.bindGroups[3].entries.push(
    { binding: 6, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    { binding: 7, visibility: 4, buffer: { type: 'storage', minBindingSize: 16 } });
  if (recoverHits) {
    candidate.code += '\n@group(3) @binding(8) var<storage,read_write> qaDomainRecoveryStats: array<vec4u>;\n';
    candidate.bindGroups[3].entries.push({ binding: 8, visibility: 4, buffer: { type: 'storage', minBindingSize: 16 } });
  }
  candidate.manifest = { ...candidate.manifest, qaOnly: true, sourceSHA256: createHash('sha256').update(stage.code).digest('hex'),
    sourceGridBinding: 6, statsBinding: 7, statsStride: 16, domainSpan: 'One prepared source-cell physical span, cached after failure',
    pureCoreOnly: true, sourceGenerationOwnershipRequired: true, parentElisionRequired: true,
    fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false, fullSceneAccepted: false,
    activation: 'Bounded fixed-source body-query experiment only; no ordinary activation' };
  if (recoverHits) Object.assign(candidate.manifest, { recoverHits: true, recoveryStatsBinding: 8,
    missAcceptance: 'Only completed miss; hits and iteration exhaustion rerun unchanged canonical algorithm' });
  return candidate;
}
