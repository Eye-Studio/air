import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateBoundedFrameCost as evaluate } from '../tools/reference/bounded-frame-cost.mjs';

function fixture(medians = [100, 94, 100]) {
  return ['original', 'accelerated', 'original'].map((mode, i) => ({
    mode, conditionKey: 'same-camera/source/settings',
    report: {
      scope: 'bounded submitted GPU frames, not foreground FPS', frames: 240,
      snapshot: {
        gpuCapability: { available: true }, sceneFrameCount: 240,
        fgSkipCount: 0, backgroundSkipCount: 0, uploadBusyCount: 0, throttledCount: 0,
        gpuFrame: { count: 120, median: medians[i], p95: medians[i] + 10 },
      },
    },
  }));
}

function freezeDeep(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

test('returns whole-GPU medians, tails, both gains and explicit bounded-only scope', () => {
  const runs = fixture(), before = structuredClone(runs);
  const result = evaluate(freezeDeep(runs));
  assert.equal(result.status, 'PASS_BOUNDED_COST');
  assert.deepEqual(result.gpuMedianMs, [100, 94, 100]);
  assert.deepEqual(result.gpuP95Ms, [110, 104, 110]);
  assert.deepEqual(result.gains, [0.06, 0.06]);
  assert.equal(result.controlDrift, 0);
  assert.deepEqual(result.policy, { minGain: 0.05, maxControlDrift: 0.02 });
  assert.match(result.scope, /Bounded submitted GPU cost/);
  assert.match(result.scope, /not foreground FPS, game FPS, or default acceptance/);
  assert.deepEqual(runs, before);
});

test('immutable policy cannot be loosened through results or extra arguments', () => {
  const result = evaluate(fixture());
  assert.ok(Object.isFrozen(result.policy));
  assert.throws(() => { result.policy.minGain = 0; }, TypeError);
  assert.throws(() => { result.policy.maxControlDrift = 1; }, TypeError);
  assert.equal(evaluate(fixture([100, 96, 100]), { minGain: 0 }).status, 'REJECT_GAIN');
  assert.equal(evaluate(fixture([100, 90, 103]), { maxControlDrift: 1 }).status, 'INVALID_CONTROL_DRIFT');
});

test('5% boundary is inclusive, with no epsilon or averaging controls', () => {
  for (const [medians, status] of [
    [[100, 95, 100], 'PASS_BOUNDED_COST'],
    [[100, 95 - 1e-10, 100], 'PASS_BOUNDED_COST'],
    [[100, 95 + 1e-10, 100], 'REJECT_GAIN'],
    [[100, 95.5, 102], 'REJECT_GAIN'],
    [[102, 95.5, 100], 'REJECT_GAIN'],
    [[100, 100, 100], 'REJECT_GAIN'],
    [[100, 101, 100], 'REJECT_GAIN'],
  ]) assert.equal(evaluate(fixture(medians)).status, status, String(medians));
});

test('2% drift uses minimum control, inclusive boundary, and invalidates even strong gains', () => {
  for (const [first, last, status] of [
    [100, 102, 'PASS_BOUNDED_COST'], [102, 100, 'PASS_BOUNDED_COST'],
    [100, 102 - 1e-10, 'PASS_BOUNDED_COST'],
    [100, 102 + 1e-10, 'INVALID_CONTROL_DRIFT'],
    [102 + 1e-10, 100, 'INVALID_CONTROL_DRIFT'],
    [100, 103, 'INVALID_CONTROL_DRIFT'],
  ]) {
    const result = evaluate(fixture([first, 90, last]));
    assert.equal(result.status, status);
    assert.equal(result.controlDrift, Math.abs(last - first) / Math.min(first, last));
  }
  assert.equal(evaluate(fixture([100, 110, 103])).status, 'INVALID_CONTROL_DRIFT');
});

test('p95 is retained but is not a substituted cost gate', () => {
  const runs = fixture();
  runs[1].report.snapshot.gpuFrame.p95 = 1000;
  assert.equal(evaluate(runs).status, 'PASS_BOUNDED_COST');
});

test('requires exactly three records in exact mode order', () => {
  for (const runs of [undefined, null, {}, [], fixture().slice(1), [...fixture(), fixture()[0]],
    new Array(3), [null, ...fixture().slice(1)]]) assert.throws(() => evaluate(runs), TypeError);
  for (let i = 0; i < 3; i++) {
    for (const mode of [undefined, '', 'off', i === 1 ? 'original' : 'accelerated']) {
      const runs = fixture(); runs[i].mode = mode;
      assert.throws(() => evaluate(runs), /mode/);
    }
  }
});

test('condition keys are nonempty, bounded, exact and required on every record', () => {
  const atLimit = fixture(); atLimit.forEach(run => { run.conditionKey = 'x'.repeat(4096); });
  assert.equal(evaluate(atLimit).status, 'PASS_BOUNDED_COST');
  for (let i = 0; i < 3; i++) {
    for (const key of [undefined, null, 1, {}, '', ' \t\n', 'x'.repeat(4097), 'different']) {
      const runs = fixture(); runs[i].conditionKey = key;
      assert.throws(() => evaluate(runs), /conditionKey/);
    }
  }
});

test('rejects malformed reports, truncated counts, missing timestamps and contaminated frames', () => {
  const poisons = [
    r => { delete r.report; }, r => { r.report = null; },
    r => { delete r.report.scope; }, r => { r.report.scope = 'foreground FPS'; },
    ...[undefined, 239, 241, '240', NaN, Infinity].map(value => r => { r.report.frames = value; }),
    r => { delete r.report.snapshot; }, r => { r.report.snapshot = null; },
    r => { delete r.report.snapshot.gpuCapability; },
    ...[undefined, false, 1, 'true'].map(value => r => { r.report.snapshot.gpuCapability.available = value; }),
    ...[undefined, 239, 240.5, '240', NaN, Infinity].map(value => r => { r.report.snapshot.sceneFrameCount = value; }),
    ...['fgSkipCount', 'backgroundSkipCount', 'uploadBusyCount', 'throttledCount'].flatMap(key =>
      [undefined, 1, -1, NaN, Infinity, '0', false].map(value => r => { r.report.snapshot[key] = value; })),
    r => { delete r.report.snapshot.gpuFrame; }, r => { r.report.snapshot.gpuFrame = null; },
    ...[undefined, 0, 119, 121, 240, '120', NaN, Infinity].map(value => r => { r.report.snapshot.gpuFrame.count = value; }),
    ...['median', 'p95'].flatMap(key => [undefined, null, 0, -1, NaN, Infinity, -Infinity, '100']
      .map(value => r => { r.report.snapshot.gpuFrame[key] = value; })),
    r => { r.report.snapshot.gpuFrame.p95 = r.report.snapshot.gpuFrame.median - 1; },
  ];
  for (let i = 0; i < 3; i++) {
    for (const poison of poisons) {
      const runs = fixture(); poison(runs[i]);
      assert.throws(() => evaluate(runs), TypeError);
    }
  }
});

test('never substitutes RAF, CPU or pass-sum samples for missing whole-GPU timings', () => {
  const runs = fixture();
  for (const run of runs) {
    const s = run.report.snapshot;
    delete s.gpuFrame;
    s.rafCount = 240; s.cpuFrameCount = 240;
    s.cpuFrame = { count: 120, median: 1, p95: 2 };
    s.gpuPasses = { trace: { count: 120, median: 1, p95: 2 } };
  }
  assert.throws(() => evaluate(runs), /whole-GPU/);
});

test('accepts more scene frames and equal median/p95 without mutating returned lists into inputs', () => {
  const runs = fixture();
  runs.forEach(run => {
    run.report.snapshot.sceneFrameCount = 300;
    run.report.snapshot.gpuFrame.p95 = run.report.snapshot.gpuFrame.median;
  });
  const result = evaluate(runs);
  result.gpuMedianMs[0] = 1; result.gpuP95Ms[0] = 1; result.gains[0] = 1;
  assert.equal(runs[0].report.snapshot.gpuFrame.median, 100);
  assert.equal(evaluate(runs).status, 'PASS_BOUNDED_COST');
});
