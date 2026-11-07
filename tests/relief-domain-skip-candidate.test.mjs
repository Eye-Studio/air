import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildReliefDomainSkipCandidate } from '../tools/relief-domain-skip-candidate.mjs';
const { window } = await loadRayTransport('specular'), selector = window.EngineWgslModuleSelector;
const load = path => gunzipSync(readFileSync(new URL('../docs/evidence/' + path, import.meta.url)), { maxOutputLength: 4 * 1024 * 1024 });
const stage = JSON.parse(load('relief-step-overlap-20261107/stages.json.gz')).reference;
const bytes = load('relief-radial-domain-gpu-20261107/frame.bin.gz');
const pointFrame = Float32Array.from({ length: 32 }, (_, i) => bytes.readFloatLE(i * 4));
const grid = { width: 32, height: 16, stride: 8, coordinate: { x: [33, 479], y: [33, 479] } };
test('domain skip is explicit fixed-source QA with raw runtime frame and shared source table', () => {
  const before = structuredClone(stage), candidate = buildReliefDomainSkipCandidate(stage, selector, { pointFrame, grid });
  assert.deepEqual(stage, before);
  assert.deepEqual(candidate.bindGroups[3].entries.map(e => e.binding), [0, 1, 6, 7]);
  assert.match(candidate.code, /qaInlineWorldDomain\(QaWorldInput\(ro, t, rd, qaEnd\)\)/);
  assert.match(candidate.code, /qaNextDomainAttempt = qaEnd/);
  assert.match(candidate.code, /qaInlineBroadSupported\(qaWorld\)/);
  assert.match(candidate.code, /qaBound.field.x > max\(0.05, abs\(qaEnd\) \* 1e-6\)/);
  assert.match(candidate.code, /let qaEndTrace = globalReliefTraceSample/);
  assert.equal(candidate.code.match(/let stepLimit = [^;]+;/)?.[0], stage.code.match(/let stepLimit = [^;]+;/)?.[0]);
  assert.equal(candidate.manifest.performanceAccepted, false); assert.equal(candidate.manifest.fullSceneAccepted, false);
  assert.equal(candidate.manifest.parentElisionRequired, true);
  for (const name of ['globalReliefField', 'pointFusionField', 'globalReliefTraceSample', 'pointFusionLocalTrace']) {
    assert.equal(selector.functionRange(candidate.code, name).text, selector.functionRange(stage.code, name).text);
  }
});
test('source, layout and selector drift cannot silently select the candidate', () => {
  assert.throws(() => buildReliefDomainSkipCandidate({ ...stage, code: stage.code + '\n' }, selector, { pointFrame, grid }));
  assert.throws(() => buildReliefDomainSkipCandidate({ ...stage, entryPoint: 'other' }, selector, { pointFrame, grid }));
  assert.throws(() => buildReliefDomainSkipCandidate(stage, {}, { pointFrame, grid }));
});
test('recovery accepts only complete misses and replays canonical hits/exhaustion', () => {
  const candidate = buildReliefDomainSkipCandidate(stage, selector, { pointFrame, grid, recoverHits: true });
  assert.deepEqual(candidate.bindGroups[3].entries.map(e => e.binding), [0, 1, 6, 7, 8]);
  const fast = selector.functionRange(candidate.code, 'qaDomainTryDistance').text;
  assert.match(fast, /return vec2f\(miss,0.0\);\n}$/);
  for (const value of ['t', 'tNext', 'tHit']) assert.ok(fast.includes(`return vec2f(${value},0.0);`));
  assert.ok(fast.includes('return vec2f(miss,1.0);'));
  const canonical = selector.functionRange(candidate.code, 'qaDomainCanonicalDistance').text
    .replace('fn qaDomainCanonicalDistance(', 'fn intersectGlobalReliefDistance(')
    .replace('\n    qaDomainRecoveryStats[qaDomainSkipId].y += 1u;', '');
  assert.equal(canonical, selector.functionRange(stage.code, 'intersectGlobalReliefDistance').text);
  const wrapper = selector.functionRange(candidate.code, 'intersectGlobalReliefDistance').text;
  assert.match(wrapper, /if \(attempt.y > 0.5 && attempt.x < 0.0\)/);
  assert.match(wrapper, /return qaDomainCanonicalDistance\(ro,rd,minT,maxT\)/);
  assert.equal(candidate.manifest.recoverHits, true); assert.equal(candidate.manifest.performanceAccepted, false);
  assert.throws(() => buildReliefDomainSkipCandidate(stage, selector, { pointFrame, grid, recoverHits: 1 }));
});
