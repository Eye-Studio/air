import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { createPointRootQualificationShader } from '../tools/point-root-qualification-fixture.mjs';
import { applyReliefOutwardComponents } from '../shaders/webgpu/relief-outward-components.mjs';
import { buildCapturedOutwardGuardFixture, analyzeCapturedOutwardGuard, analyzeCapturedOutwardCost } from '../tools/captured-outward-guard-fixture.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');

async function sources() {
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const original = await createPointRootQualificationShader({ origins: true });
  const range = context.window.EngineWgslModuleSelector.functionRange;
  return { original, range };
}

test('outward guard changes only the pinned root entry; field, normal and stepping stay canonical', async () => {
  const { original, range } = await sources(), changed = applyReliefOutwardComponents(original, range);
  for (const [, name] of original.matchAll(/\bfn\s+(\w+)\(/g)) {
    if (name !== 'intersectGlobalReliefDistance') assert.equal(range(changed, name).text, range(original, name).text, name);
  }
  const root = range(changed, 'intersectGlobalReliefDistance').text;
  assert.equal(root.replace('  if (reliefOutwardComponentsMiss(ro, rd, minT)) { return miss; }\n', ''),
    range(original, 'intersectGlobalReliefDistance').text);
  assert.match(changed, /globalRelief\[0\]!=3/); assert.match(changed, /globalReliefParentVersion\(\)!=1/);
  assert.match(changed, /reach>clearDistance/); assert.match(changed, /point.y==1/);
});

test('outward guard rejects field/projection/root drift and duplicate application', async () => {
  const { original, range } = await sources();
  for (const name of ['pointHeightCoordinate', 'globalReliefRadialAltitude', 'globalReliefPointSample',
    'globalReliefField', 'globalReliefTraceSample', 'intersectGlobalReliefDistance']) {
    const target = range(original, name);
    const mutated = original.slice(0, target.start) + target.text.replace('{', '{ /* drift */') + original.slice(target.end);
    assert.throws(() => applyReliefOutwardComponents(mutated, range), /drift/);
  }
  assert.throws(() => applyReliefOutwardComponents(applyReliefOutwardComponents(original, range), range), /Unmodified/);
});

test('paired analyzer exposes false MISS and invalid query/poison evidence', () => {
  const fixture = { source: { synthetic: true }, shaderSha256: 'shader',
    cases: [{ name: 'expand', count: 1, seeds: [10] }] };
  const report = { schema: 1, status: 'GPU_COMPLETE', phase: 'complete', errors: [], source: fixture.source,
    shaderSha256: fixture.shaderSha256, fixtureSha256: hash(JSON.stringify(fixture, null, 2)),
    cases: [{ name: 'expand', count: 1, omittedWords: 12, values: [10, 10, 20, 20, 0, 0, 0, 0, 1234567, 0, 10, 1] }] };
  assert.equal(analyzeCapturedOutwardGuard(report, fixture).status, 'OBSERVED_EQUAL');
  const falseMiss = structuredClone(report); falseMiss.cases[0].values[1] = -1;
  assert.equal(analyzeCapturedOutwardGuard(falseMiss, fixture).status, 'FAIL');
  for (const mutate of [r => r.errors.push('GPU'), r => r.fixtureSha256 = 'foreign',
    r => r.cases[0].omittedWords = 0, r => r.cases[0].values[8] = 0,
    r => r.cases[0].values[2] = -.5, r => r.cases[0].values[1] = NaN]) {
    const changed = structuredClone(report); mutate(changed);
    assert.throws(() => analyzeCapturedOutwardGuard(changed, fixture), /provenance|output|marker|counter/);
  }
});

test('actual captured guard fixture retains both outward Sun and positive-root Expand controls',
  { skip: !process.env.AIR_CAPTURE_FRAME75 }, async () => {
    const built = await buildCapturedOutwardGuardFixture(await readFile(process.env.AIR_CAPTURE_FRAME75));
    assert.deepEqual(built.fixture.cases.map(c => c.name), ['sun', 'expand']);
    assert.deepEqual(built.fixture.cases.map(c => c.count), [3418, 3418]);
    assert.match(built.code, /let original=outwardReferenceRoot/);
    assert.match(built.code, /let candidate=intersectGlobalReliefDistance/);
    assert.equal((built.code.match(/@compute/g) || []).length, 1);
    assert.equal(built.fixture.shaderSha256, '551d7696deb10610f618330acce0d66ef84b3d7bf5889e88643b0f9ca6ea5713');
  });

test('cost analyzer binds both uninstrumented arms and recomputes all bounded samples', () => {
  const arms = { baseline: { file: 'a', sha256: 'a' }, candidate: { file: 'b', sha256: 'b' } };
  const fixture = { source: { synthetic: true }, timing: { arms }, cases: [{ name: 'sun', count: 1 }] };
  const report = { schema: 1, status: 'GPU_COMPLETE', phase: 'complete', errors: [], source: fixture.source,
    arms, fixtureSha256: hash(JSON.stringify(fixture, null, 2)), cases: [{ name: 'sun', count: 1,
      omittedWords: 12, outputSha256: 'a'.repeat(64), samples: { baseline: Array(16).fill(1), candidate: Array(16).fill(.5) },
      statistics: { baseline: { median: 1, p95: 1 }, candidate: { median: .5, p95: .5 } } }] };
  const result = analyzeCapturedOutwardCost(report, fixture);
  assert.equal(result.cases[0].medianRatio, .5); assert.equal(result.runtimeAdmission, false);
  for (const mutate of [r => r.cases[0].samples.candidate.pop(), r => r.cases[0].samples.baseline[0] = 0,
    r => r.cases[0].statistics.baseline.median = 2, r => r.arms.candidate.sha256 = 'wrong',
    r => r.cases[0].outputSha256 = 'wrong']) {
    const changed = structuredClone(report); mutate(changed);
    assert.throws(() => analyzeCapturedOutwardCost(changed, fixture), /provenance|samples|statistics|output/);
  }
});
