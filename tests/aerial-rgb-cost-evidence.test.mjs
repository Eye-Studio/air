import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAerialRgbCost, compareAerialDisplayBytes } from '../tools/aerial-rgb-cost-evidence.mjs';
import { AERIAL_HDR_STATES } from '../tools/verify-aerial-rgb-rhi.mjs';

function fixture() {
  const sequence = ['canonical', 'candidate', 'candidate', 'canonical', 'canonical', 'candidate'];
  return { schema: 1, sequence, warmFrames: 8, measuredFrames: 32, errors: [], diagnostics: [],
    cohorts: sequence.map((role, index) => ({ index, enabled: role === 'candidate', states: AERIAL_HDR_STATES.map(name => ({ name,
      frames: Array.from({ length: 40 }, (_, i) => {
        const active = role === 'candidate' && name.endsWith('ground');
        return { core: { state: 'ready' }, reflections: { base: 'ready', baseError: null }, relief: { current: 'point-pair-v3-v4' },
          gpu: { gpuFrameMs: i < 8 ? 1000 : active ? 8 : 10, gpuPassTruncated: false,
            gpuPassMs: { 'pro-trace': 1, ...(active ? { 'aerial-field-produce': 1, 'aerial-field-resolve': 1 } : { 'pro-atmosphere': 2 }) } },
          cpu: { submitMs: 1, fencedMs: active ? 9 : 11 },
          counters: { buffers: 0, textures: 0, writeTextureCalls: 0 }, totals: { buffers: 10, textures: 10, writeTextureCalls: 2 },
          aerial: { selection: { requested: role === 'candidate', active } } };
      }) })) })) };
}
test('fixed whole-frame gate excludes warm frames and requires real admitted ground gain', () => {
  const result = evaluateAerialRgbCost(fixture());
  assert.equal(result.accepted, true); assert.equal(result.groundGain, true);
  assert.equal(result.states[0].canonical.calls, 96); assert.equal(result.states[0].canonical.medianMs, 10);
});

test('only the initial unrequested canonical bank may omit selection telemetry', () => {
  const f = fixture();
  for (const state of f.cohorts[0].states) for (const frame of state.frames)
    frame.aerial = { selection: null, automatic: { requested: false, state: 'unrequested' } };
  assert.equal(evaluateAerialRgbCost(f).accepted, true);
  f.cohorts[1].states[0].frames[0].aerial = structuredClone(f.cohorts[0].states[0].frames[0].aerial);
  assert.throws(() => evaluateAerialRgbCost(f));
});
test('regression or same-role drift is rejected rather than renamed a success', () => {
  const f = fixture();
  for (const frame of f.cohorts[1].states[1].frames) frame.gpu.gpuFrameMs = 12;
  const result = evaluateAerialRgbCost(f);
  assert.equal(result.accepted, false); assert.equal(result.states[1].comparable, false);
  const g = fixture();
  for (const cohort of g.cohorts.filter(c => c.enabled)) for (const state of cohort.states)
    if (state.name === 'view-ground') for (const frame of state.frames) frame.gpu.gpuFrameMs = 10;
  assert.equal(evaluateAerialRgbCost(g).groundGain, false);
});

test('pooled tails can reject even when every individual pair stays within five percent', () => {
  const f = fixture();
  for (const [cohort, indices, value] of [[0, [38, 39], 100], [1, [37, 38, 39], 105], [2, [39], 105], [5, [39], 105]])
    for (const i of indices) {
      f.cohorts[cohort].states[1].frames[i].gpu.gpuFrameMs = value;
      f.cohorts[cohort].states[1].frames[i].cpu.fencedMs = value + 1;
    }
  const state = evaluateAerialRgbCost(f).states[1];
  assert.equal(state.comparable, true);
  assert.ok(state.paired.every(pair => pair.gpuP95Ratio <= 1.05 && pair.fencedP95Ratio <= 1.05));
  assert.equal(state.canonical.p95Ms, 10); assert.equal(state.candidate.p95Ms, 105);
  assert.equal(state.safe, false);
});
test('comparison contamination, measured allocation, missing pass and truncated timestamps invalidate evidence', () => {
  for (const mutate of [
    frame => { frame.gpu.gpuPassMs['aerial-comparison-canonical'] = 1; },
    frame => { frame.counters.buffers = 1; },
    frame => { frame.totals.textures = 11; },
    frame => { delete frame.gpu.gpuPassMs['aerial-field-produce']; },
    frame => { frame.gpu.gpuPassTruncated = true; },
  ]) {
    const f = fixture(); mutate(f.cohorts[1].states[0].frames[8]);
    assert.throws(() => evaluateAerialRgbCost(f));
  }
});
test('display controls enforce one-LSB RGB, exact alpha and byte-array contracts', () => {
  const a = Buffer.alloc(1024 * 640 * 4), b = Buffer.from(a);
  b[0] = 1; assert.equal(compareAerialDisplayBytes(a, b).accepted, true);
  b[0] = 2; assert.equal(compareAerialDisplayBytes(a, b).accepted, false);
  b[0] = 0; b[3] = 1; assert.equal(compareAerialDisplayBytes(a, b).accepted, false);
  assert.throws(() => compareAerialDisplayBytes(new DataView(a.buffer), b));
});
