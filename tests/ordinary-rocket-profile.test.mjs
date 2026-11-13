import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { summarizeOrdinaryRocketProfile as summarize } from '../tools/helpers/ordinary-rocket-profile.mjs';

const fixture = JSON.parse(await readFile(new URL('../docs/evidence/rocket-ordinary-profile-20261113/single-point-compiling.json', import.meta.url), 'utf8'));
const copy = () => structuredClone(fixture);

test('actual afternoon encoded solar geometry excludes horizon-only budget condition',async()=>{
  const input=JSON.parse(await readFile(new URL('../docs/evidence/rocket-ordinary-profile-20261113/point-pair-ready-followup.json',import.meta.url),'utf8'));
  const geometry=summarize(input).solarGeometry;
  assert.ok(Math.abs(geometry.zenithCosine-.26669122267793605)<1e-12);
  assert.equal(geometry.horizonBudgetCondition,false);
  for(const i of [40,41,42])input.encodedView.words[i]=0;
  assert.equal(summarize(input).solarGeometry.zenithCosine,null);
  assert.equal(summarize(input).solarGeometry.horizonBudgetCondition,null);
});

test('retained compiling observation is pending, detached and not acceptance', () => {
  const input = copy();
  const result = summarize(input);
  assert.equal(result.classification, 'pending');
  assert.equal(result.wholeGPU.count, 120);
  assert.equal(result.performanceAccepted, false);
  result.context.renderWidth = 1;
  assert.deepEqual(input, fixture);
  assert.match(result.scope, /do not prove cohort phase homogeneity/);
});

function ready() {
  const r = copy();
  r.renderer.reliefSource.current = r.renderer.reliefSource.requested;
  r.renderer.reliefSource.state = 'ready';
  r.framePerformance.context.reliefCurrent = r.renderer.reliefSource.current;
  r.framePerformance.context.reliefState = 'ready';
  r.framePerformance.context.viewReliefSchema = 4;
  return r;
}

test('final-cohort readiness is explicit; preview, capability and compilation remain pending', () => {
  assert.equal(summarize(ready()).readiness.finalCohort, true);
  for (const mutate of [
    r => { r.framePerformance.context.solver = 'preview'; },
    r => { r.renderer.gpuTiming.requested = false; },
    r => { r.framePerformance.gpuCapability.available = false; },
    r => { r.renderer.core.state = 'compiling'; },
    r => { r.renderer.reflections.base = 'compiling'; },
    r => { r.renderer.reflections.atmosphereReady = false; },
    r => { r.renderer.reflections.clouds = { requested: true, state: 'compiling' }; },
    r => { r.framePerformance.context.viewReliefSchema = 3; },
    r => { delete r.framePerformance.context.viewReliefSchema; },
  ]) {
    const r = ready(); mutate(r);
    assert.equal(summarize(r).classification, 'pending');
  }
});

test('actual ready pair capture has committed schema and still does not accept performance', async () => {
  const report = JSON.parse(await readFile(new URL('../docs/evidence/rocket-ordinary-profile-20261113/point-pair-ready.json', import.meta.url), 'utf8'));
  const result = summarize(report);
  assert.equal(result.classification, 'final-cohort');
  assert.equal(result.context.viewReliefSchema, 4);
  assert.equal(result.wholeGPU.count, 120);
  assert.equal(result.performanceAccepted, false);
});

test('ready point-pair bank without committed schema 4 remains pending', () => {
  const r = ready();
  r.framePerformance.context.viewReliefSchema = 3;
  const result = summarize(r);
  assert.equal(result.readiness.finalCohort, false);
  assert.ok(result.readiness.reasons.includes('point-pair packet schema not committed'));
});

test('reject corrupt sampling, capability, source context and encoded staging', () => {
  for (const mutate of [
    r => { r.version = 2; },
    r => { r.scene = 'lab'; },
    r => { r.rendererPending = true; },
    r => { r.focused = false; },
    r => { r.framePerformance.visibilityState = 'hidden'; },
    r => { r.framePerformance.gpuPassTruncated = true; },
    r => { r.framePerformance.cpuTotal.count = 119; },
    r => { r.framePerformance.gpuFrame.median = NaN; },
    r => { r.framePerformance.rafInterval.count = 0; },
    r => { r.framePerformance.gpuPasses['pro-trace'].p95 = -1; },
    r => { r.framePerformance.context.reliefCurrent = null; },
    r => { r.framePerformance.context.reliefRequested = 'forged'; },
    r => { r.framePerformance.context.renderWidth++; },
    r => { r.encodedView.words[2] = 0x3f800000; },
    r => { r.encodedView.words.pop(); },
    r => { r.encodedView.words[123] = -1; },
    r => { r.renderer.gpuTiming = null; },
  ]) {
    const r = copy(); mutate(r);
    assert.throws(() => summarize(r), /Ordinary Rocket profile/);
  }
});
