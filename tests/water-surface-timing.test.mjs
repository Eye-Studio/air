import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSurfaceFixtures } from '../native/tools/liquid-surface-fixture.mjs';
import { summarizeSurfaceTiming } from '../native/tools/liquid-surface-timing.mjs';

function witness() {
  const fixture = makeSurfaceFixtures().find(f => f.expectFailure);
  const result = { name: fixture.name, actual: [...fixture.frozen], status: [1, 0, 0, 0],
    gpuTiming: { unit: 'ms', phases: ['clear', 'fit', 'build', 'reconstruct', 'publish'],
      samples: [[1, null, 2, 3, 4], [2, null, 3, 4, 5]], untimedWarmups: 1,
      scope: 'surface compute phases only; immutable snapshot; excludes fluid/view/readback/host',
      adapter: 'test adapter' } };
  return [fixture, result];
}

test('surface timings report medians without accepting a rejected field', () => {
  const [fixture, result] = witness();
  const report = summarizeSurfaceTiming([fixture], [result]);
  assert.equal(report.cases[0].accepted, false);
  assert.equal(report.cases[0].summedPhaseMedianMs, 12);
  assert.deepEqual(report.cases[0].phaseMedianMs, { clear: 1.5, fit: null, build: 2.5, reconstruct: 3.5, publish: 4.5 });
});

for (const [name, mutate] of [
  ['negative duration', r => { r.gpuTiming.samples[0][0] = -1; }],
  ['nonfinite duration', r => { r.gpuTiming.samples[0][0] = Infinity; }],
  ['unmeasured active phase', r => { r.gpuTiming.samples[0][2] = null; }],
  ['measured inactive phase', r => { r.gpuTiming.samples[0][1] = 0; }],
  ['wrong measurement scope', r => { r.gpuTiming.scope = 'game FPS'; }],
  ['empty samples', r => { r.gpuTiming.samples = []; }],
  ['partial rollback', r => { r.actual[0] += 1; }],
]) {
  test(`surface timings reject ${name}`, () => {
    const [fixture, result] = witness(); mutate(result);
    assert.throws(() => summarizeSurfaceTiming([fixture], [result]));
  });
}

test('fitted timing requires the measured fit phase', () => {
  const [fixture, result] = witness(); fixture.uniformWords[18] = 0x3f800000;
  assert.throws(() => summarizeSurfaceTiming([fixture], [result]));
  result.gpuTiming.samples.forEach(sample => { sample[1] = 0.5; });
  assert.equal(summarizeSurfaceTiming([fixture], [result]).cases[0].phaseMedianMs.fit, 0.5);
});
