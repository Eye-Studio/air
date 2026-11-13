import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { buildActorPlateauTrace } from '../shaders/webgpu/actor-plateau-trace.mjs';

export const ACTOR_PLATEAU_ROOT_STRIDE = 128;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const SOURCE_SHA = '2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5';
const kinds = Object.freeze({ disabled: 1, invalidRadius: 2, emptyInterval: 3, invalidDirection: 4,
  initialHit: 5, toleranceHit: 6, bracketHit: 7, intervalComplete: 8, iterationLimit: 9 });

export function actorPlateauRootsFixture(uniforms, records, field) {
  for (const [bytes, length, hash] of [
    [uniforms, 496, '9c37779fa57f2e4accc34b7bd4fc84cad22dc3bea5375c85d88f7c7c0e49d054'],
    [records, 393216, 'd86cd85596cdc8c2063de03b2e8b6a1fadfbee4a7b0db53fba07c7078a6f95b6'],
    [field, 12886552, '77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945'],
  ]) { assert.equal(bytes.length, length); assert.equal(sha(bytes), hash, 'complete input pin'); }
  const cases = [];
  for (let at = 0; at < records.length; at += 128) {
    if (records.readUInt32LE(at + 124) !== 0x41515259) continue;
    // data[0]=ro/minT; data[1]=rd/maxT. data[2].xy is the
    // already-clipped interval, NOT the original request used for this replay.
    const origin = [0, 4, 8].map(k => records.readFloatLE(at + k));
    const direction = [16, 20, 24].map(k => records.readFloatLE(at + k));
    const minT = records.readFloatLE(at + 12), maxT = records.readFloatLE(at + 28);
    assert.ok([...origin, ...direction, minT, maxT].every(Number.isFinite) && minT <= maxT);
    assert.ok(Math.hypot(...direction) > 1e-12);
    cases.push({ recordIndex: at / 128, origin, direction, minT, maxT,
      pixel: [records.readUInt32LE(at + 112), records.readUInt32LE(at + 116)],
      ordinal: records.readUInt32LE(at + 120), capturedResult: records.readFloatLE(at + 56),
      capturedReturnClass: records.readUInt32LE(at + 60),
      capturedInterval: [records.readFloatLE(at + 32), records.readFloatLE(at + 36)] });
  }
  assert.equal(cases.length, 273);
  const input = Buffer.alloc(cases.length * 48);
  cases.forEach((c, i) => {
    records.copy(input, i * 48, c.recordIndex * 128, c.recordIndex * 128 + 32);
    [c.recordIndex, ...c.pixel, c.ordinal].forEach((v, k) => input.writeUInt32LE(v, i * 48 + 32 + k * 4));
  });
  return { input, cases, returnClasses: { ...kinds },
    scope: '273 original tagged requests, original minT/maxT, no derived directions or expanded caps' };
}

const addition = text => `/* ROOT_KIND */ ${text} /* ROOT_KIND_END */ `;
function instrument(text, variable, role) {
  const edits = [
    ['  if (!globalReliefEnabled()) { return miss; }', 'miss', 1],
    ['  if (R < 0.5) { return miss; }', 'miss', 2],
    ['  if (!(tEnter <= tExit)) { return miss; }', 'miss', 3],
    ['  if (!(rdLen > 1.0e-12)) { return miss; }', 'miss', 4],
    ['    return t;', 't', 5], ['      return tNext;', 'tNext', 6],
    ['      return tHit;', 'tHit', 7],
    ['    if (tNext >= tExit - 1.0e-12) { return miss; }', 'miss', 8],
    ['  return miss;\n}', 'miss', 9],
  ];
  for (const [anchor, result, kind] of edits) {
    assert.equal(text.split(anchor).length, 2, 'root return anchor drift');
    const terminal = kind <= 4 ? 'vec2f(-1.0e30)' : 'vec2f(t,f)';
    text = text.replace(anchor, anchor.replace(`return ${result};`, addition(`${variable}=${kind}u; qaRoot${role}Final=${terminal};`) + `return ${result};`));
  }
  for (const [anchor, extra] of [
    ['  for (var i = 0; i < stepLimit; i = i + 1) {', `qaRoot${role}Steps+=1u;`],
    ['    var tNext = min(t + stepT, tExit);', `if(tNext==t){qaRoot${role}Equal+=1u;}`],
  ]) {
    assert.equal(text.split(anchor).length, 2, 'root progress anchor drift');
    text = text.replace(anchor, anchor + addition(extra));
  }
  return text;
}

function traceCount(text, role) {
  const open = text.indexOf('{') + 1;
  return text.slice(0, open) + addition(`qaRoot${role}Calls+=1u;`) + text.slice(open);
}

export function actorPlateauRootsShader(canonical, selectorSource, count, {
  buildTrace = buildActorPlateauTrace, referenceStepLimit = 1024,
} = {}) {
  assert.equal(sha(canonical), SOURCE_SHA, 'canonical root source pin');
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 3072);
  const window = {}; vm.runInNewContext(selectorSource, { window });
  const selector = window.EngineWgslModuleSelector;
  const originalTrace = selector.functionRange(canonical, 'globalReliefTraceSample').text;
  const originalRoot = selector.functionRange(canonical, 'intersectGlobalReliefDistance').text;
  assert.equal((originalRoot.match(/globalReliefTraceSample\(/g) || []).length, 2);
  assert.equal(typeof buildTrace, 'function');
  assert.ok(referenceStepLimit === 1024 || referenceStepLimit === 32768, 'Explicit original-reference ceiling required');
  let source = buildTrace(canonical, selector.functionRange);
  for (const name of ['globalReliefField', 'globalReliefSampleHeight', 'globalReliefCoarseHeight',
    'globalReliefPrimaryHeight', 'pointHeightCoordinate', 'pointHeightSample', 'intersectGlobalReliefDistance']) {
    assert.equal(selector.functionRange(source, name).text, selector.functionRange(canonical, name).text,
      `candidate changed canonical field or marcher: ${name}`);
  }
  const rootRange = selector.functionRange(source, 'intersectGlobalReliefDistance');
  assert.equal(rootRange.text, originalRoot);
  source = source.slice(0, rootRange.start) + instrument(originalRoot, 'qaRootNewKind', 'New') + source.slice(rootRange.end);
  const candidateTrace = selector.functionRange(source, 'globalReliefTraceSample');
  const accepted = 'if (plateau.w == 1.0) { return plateau; }';
  assert.equal(candidateTrace.text.split(accepted).length, 2, 'plateau admission anchor drift');
  const countedTrace = traceCount(candidateTrace.text.replace(accepted,
    accepted.replace('return plateau;', addition('qaRootAdmissions+=1u;') + 'return plateau;')), 'New');
  source = source.slice(0, candidateTrace.start) + countedTrace + source.slice(candidateTrace.end);
  const referenceRoot = referenceStepLimit === 1024 ? originalRoot
    : originalRoot.replace('select(GLOBAL_RELIEF_MAX_STEPS, 1024, globalRelief[0] >= 3.0)',
      'select(GLOBAL_RELIEF_MAX_STEPS, 32768, globalRelief[0] >= 3.0)');
  assert.ok(referenceStepLimit === 1024 || referenceRoot !== originalRoot, 'Original reference ceiling anchor drift');
  source += '\n' + traceCount(originalTrace.replace('fn globalReliefTraceSample(', 'fn actorPlateauOriginalTrace('), 'Old')
    + '\n' + instrument(referenceRoot.replace('fn intersectGlobalReliefDistance(', 'fn actorPlateauOriginalRoot(')
      .replaceAll('globalReliefTraceSample(', 'actorPlateauOriginalTrace('), 'qaRootOldKind', 'Old') + `
var<private> qaRootOldKind:u32;
var<private> qaRootNewKind:u32;
var<private> qaRootOldFinal:vec2f;
var<private> qaRootNewFinal:vec2f;
var<private> qaRootOldCalls:u32;
var<private> qaRootNewCalls:u32;
var<private> qaRootAdmissions:u32;
var<private> qaRootOldEqual:u32;
var<private> qaRootNewEqual:u32;
var<private> qaRootOldSteps:u32;
var<private> qaRootNewSteps:u32;
struct QaRootCase { ro:vec4f, rd:vec4f, identity:vec4u, }
struct QaRootOutput { roots:vec4f, tolerances:vec4f, status:vec4u, identity:vec4u,
  terminal:vec4f, workCounts:vec4u, progress:vec4u, iterations:vec4u, }
@group(1) @binding(0) var<storage,read> qaRootCases:array<QaRootCase>;
@group(1) @binding(1) var<storage,read_write> qaRootOutputs:array<QaRootOutput>;
@compute @workgroup_size(64) fn qaActorPlateauRootsMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x>=${count}u || gid.y!=0u || gid.z!=0u){return;}
  let c=qaRootCases[gid.x]; qaRootOldKind=0u; qaRootNewKind=0u;
  qaRootOldFinal=vec2f(-1.0e30); qaRootNewFinal=vec2f(-1.0e30);
  qaRootOldCalls=0u; qaRootNewCalls=0u; qaRootAdmissions=0u;
  qaRootOldEqual=0u; qaRootNewEqual=0u; qaRootOldSteps=0u; qaRootNewSteps=0u;
  let oldRoot=actorPlateauOriginalRoot(c.ro.xyz,c.rd.xyz,c.ro.w,c.rd.w);
  let newRoot=intersectGlobalReliefDistance(c.ro.xyz,c.rd.xyz,c.ro.w,c.rd.w);
  var oldResidual=0.0; var newResidual=0.0; var oldTol=0.0; var newTol=0.0;
  if(oldRoot>=0.0) { oldResidual=abs(globalReliefField(c.ro.xyz+c.rd.xyz*oldRoot)); oldTol=max(0.05,abs(oldRoot)*1.0e-6); }
  if(newRoot>=0.0) { newResidual=abs(globalReliefField(c.ro.xyz+c.rd.xyz*newRoot)); newTol=max(0.05,abs(newRoot)*1.0e-6); }
  qaRootOutputs[gid.x]=QaRootOutput(vec4f(oldRoot,newRoot,oldResidual,newResidual),vec4f(oldTol,newTol,0.0,1.0),
    vec4u(qaRootOldKind,qaRootNewKind,c.identity.x,0x52544f4bu),vec4u(gid.x,c.identity.yzw),
    vec4f(qaRootOldFinal,qaRootNewFinal),vec4u(qaRootOldCalls,qaRootNewCalls,qaRootAdmissions,0u),
    vec4u(qaRootOldEqual,qaRootNewEqual,0u,1u),vec4u(qaRootOldSteps,qaRootNewSteps,0u,1u));
}
`;
  source = selector.selectStageModuleSource(source, 'qaActorPlateauRootsMain');
  for (const match of [...source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<[^>]+>)?\s+(\w+)\s*:[^;]+;/g)]) {
    const [, group, binding, name] = match;
    if ((group === '0' && ['0', '18'].includes(binding)) || name.startsWith('qaRoot')) continue;
    const rest = source.replace(match[0], '');
    assert.ok(!new RegExp(`\\b${name}\\b`).test(rest), `unexpected root resource ${name}`);
    source = rest;
  }
  return source;
}

/** Equal capped misses are incomplete. Hit residuals use the source tolerance,
 * not a distance epsilon; bracket interpolation may fail this stricter gate.
 * No continuous first-root, uncapped miss, image or performance proof follows. */
export function checkActorPlateauRoots(fixture, actual) {
  assert.ok(Buffer.isBuffer(actual) && fixture.cases.length > 0);
  assert.equal(actual.length, fixture.cases.length * ACTOR_PLATEAU_ROOT_STRIDE);
  const referenceStepLimit = fixture.referenceStepLimit ?? 1024;
  assert.ok(referenceStepLimit === 1024 || referenceStepLimit === 32768);
  const result = { rays: fixture.cases.length, oldClasses: {}, newClasses: {}, exhausted: 0,
    incomplete: 0, completedPairs: 0, hitPairs: 0, completedMissPairs: 0,
    canonicalExhaustedCandidateHit: 0, classificationDisagreements: 0, residualFailures: 0,
    differentRootBits: 0, maxRootDelta: 0, diagnosticOnly: true, runtimeAdmitted: false,
    progress: { oldTraceCalls: 0, newTraceCalls: 0, plateauAdmissions: 0, raysWithAdmissions: 0,
      oldEqualEndpoints: 0, newEqualEndpoints: 0, oldIterations: 0, newIterations: 0,
      candidateFurther: 0, candidateBehind: 0, terminalEqual: 0 }, terminal: [] };
  fixture.cases.forEach((c, i) => {
    const at = i * ACTOR_PLATEAU_ROOT_STRIDE;
    const v = Array.from({ length: 8 }, (_, k) => actual.readFloatLE(at + k * 4));
    assert.ok(v.every(Number.isFinite)); assert.equal(v[6], 0); assert.equal(v[7], 1);
    const meta = Array.from({ length: 8 }, (_, k) => actual.readUInt32LE(at + 32 + k * 4));
    assert.deepEqual(meta.slice(2), [c.recordIndex, 0x52544f4b, i, ...c.pixel, c.ordinal]);
    const [oldKind, newKind] = meta;
    const terminal = Array.from({ length: 4 }, (_, k) => actual.readFloatLE(at + 64 + k * 4));
    assert.ok(terminal.every(Number.isFinite));
    const work = Array.from({ length: 12 }, (_, k) => actual.readUInt32LE(at + 80 + k * 4));
    const [oldCalls, newCalls, admissions, , oldEqual, newEqual, , , oldSteps, newSteps] = work;
    assert.deepEqual([work[3], work[6], work[7], work[10], work[11]], [0, 0, 1, 0, 1]);
    assert.ok(admissions <= newCalls);
    for (const [kind, calls, equal, steps, t, f, limit] of [
      [oldKind, oldCalls, oldEqual, oldSteps, terminal[0], terminal[1], referenceStepLimit],
      [newKind, newCalls, newEqual, newSteps, terminal[2], terminal[3], 1024],
    ]) {
      assert.ok(steps <= limit && equal <= steps);
      if (kind <= 4) {
        assert.equal(calls, 0); assert.equal(steps, 0);
        assert.equal(t, Math.fround(-1e30)); assert.equal(f, Math.fround(-1e30));
      } else {
        assert.equal(calls, steps + 1);
        assert.ok(t >= Math.max(0, c.minT) && t <= c.maxT);
        if (kind === 5) assert.equal(steps, 0);
        if (kind === 9) assert.equal(steps, limit);
      }
    }
    const p = result.progress;
    for (const [key, value] of Object.entries({ oldTraceCalls: oldCalls, newTraceCalls: newCalls,
      plateauAdmissions: admissions, oldEqualEndpoints: oldEqual, newEqualEndpoints: newEqual,
      oldIterations: oldSteps, newIterations: newSteps })) p[key] += value;
    if (admissions > 0) p.raysWithAdmissions++;
    if (oldKind >= 5 && newKind >= 5) {
      if (terminal[2] > terminal[0]) p.candidateFurther++;
      else if (terminal[2] < terminal[0]) p.candidateBehind++;
      else p.terminalEqual++;
    }
    result.terminal.push({ recordIndex: c.recordIndex, oldT: terminal[0], oldF: terminal[1],
      newT: terminal[2], newF: terminal[3], admissions, oldCalls, newCalls, oldEqual, newEqual });
    for (const [role, kind, root, residual, tolerance] of [
      ['old', oldKind, v[0], v[2], v[4]], ['new', newKind, v[1], v[3], v[5]],
    ]) {
      assert.ok(kind >= 1 && kind <= 9);
      const counts = result[role + 'Classes']; counts[kind] = (counts[kind] || 0) + 1;
      if (kind >= 5 && kind <= 7) {
        assert.ok(root >= Math.max(0, c.minT) && root <= c.maxT && residual >= 0 && tolerance > 0);
        if (residual > tolerance) result.residualFailures++;
      } else { assert.equal(root, -1); assert.equal(residual, 0); assert.equal(tolerance, 0); }
    }
    const oldHit = oldKind >= 5 && oldKind <= 7, newHit = newKind >= 5 && newKind <= 7;
    if (oldKind === 9 || newKind === 9) result.exhausted++;
    if (oldKind === 9 && newHit) result.canonicalExhaustedCandidateHit++;
    if ((oldHit || oldKind === 8) && (newHit || newKind === 8)) {
      result.completedPairs++;
      if (oldHit !== newHit) result.classificationDisagreements++;
      else if (oldHit) {
        result.hitPairs++; result.maxRootDelta = Math.max(result.maxRootDelta, Math.abs(v[0] - v[1]));
        if (actual.readUInt32LE(at) !== actual.readUInt32LE(at + 4)) result.differentRootBits++;
      } else result.completedMissPairs++;
    } else result.incomplete++;
  });
  result.status = result.classificationDisagreements || result.residualFailures ? 'disagreement'
    : result.incomplete || result.hitPairs === 0 ? 'inconclusive' : 'observed-agreement';
  result.passed = result.status === 'observed-agreement';
  result.scope = 'Completed classification and source-tolerance residual observations only; exhausted rays and all-miss fixtures cannot qualify root agreement; root deltas do not certify first-root equivalence';
  result.terminalScope = 'Return-site committed t/f locals, not necessarily returned root or last evaluated retry endpoint; early returns use -1e30. Counters include every trace call and attempted loop iteration; progress is not completion or speed.';
  return result;
}
