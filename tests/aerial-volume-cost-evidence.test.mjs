import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAerialVolumeCost } from '../tools/aerial-volume-cost-evidence.mjs';
import { AERIAL_HDR_STATES } from '../tools/verify-aerial-rgb-rhi.mjs';

function fixture() {
  const sequence = ['canonical', 'candidate', 'candidate', 'canonical', 'canonical', 'candidate'];
  return { schema: 1, sequence, warmFrames: 8, measuredFrames: 32, errors: [], diagnostics: [],
    cohorts: sequence.map((role, index) => ({ index, enabled: role === 'candidate', states: AERIAL_HDR_STATES.map(name => ({ name,
      frames: Array.from({ length: 40 }, () => {
        const active = role === 'candidate' && !name.endsWith('sky');
        return { core: { state: 'ready' }, reflections: { base: 'ready', baseError: null }, relief: { current: 'point-pair-v3-v4' },
          gpu: { gpuFrameMs: active ? 8 : 10, gpuPassTruncated: false,
            gpuPassMs: active ? { 'aerial-volume-produce': 1, 'aerial-volume-resolve': 1 } : { 'pro-atmosphere': 2 } },
          cpu: { submitMs: 1, fencedMs: active ? 9 : 11 },
          counters: { buffers: 0, textures: 0, writeTextureCalls: 0 }, totals: { buffers: 10, textures: 10, writeTextureCalls: 2 },
          aerial: { selection: { requested: role === 'candidate', active } } };
      }) })) })) };
}
test('volume labels preserve every fixed gate without mutating original timing records', () => {
  const f = fixture(), before = structuredClone(f), result = evaluateAerialVolumeCost(f);
  assert.equal(result.accepted, true); assert.equal(result.mixedBenefit, true);
  assert.deepEqual(f, before);
});
test('legacy execution, missing volume pass, tails and missing mixed-view benefit reject', () => {
  for (const change of [
    f => f.cohorts[1].states[0].frames[8].gpu.gpuPassMs['aerial-field-produce'] = 1,
    f => delete f.cohorts[1].states[0].frames[8].gpu.gpuPassMs['aerial-volume-resolve'],
  ]) { const f = fixture(); change(f); assert.throws(() => evaluateAerialVolumeCost(f)); }
  const f = fixture();
  for (const c of f.cohorts.filter(c => c.enabled)) for (const state of c.states.filter(s => s.name.endsWith('horizon')))
    for (const frame of state.frames) frame.gpu.gpuFrameMs = 10;
  const result = evaluateAerialVolumeCost(f);
  assert.equal(result.accepted, false); assert.equal(result.mixedBenefit, false);
});

test('demand mode adds scheduling evidence without relaxing any cost gate', () => {
  const f = fixture();
  for (const c of f.cohorts) for (const state of c.states) for (const frame of state.frames)
    if (frame.aerial.selection.active) frame.gpu.gpuPassMs['aerial-volume-demand'] = .1;
  assert.equal(evaluateAerialVolumeCost(f, { demand: true }).accepted, true);
  assert.throws(() => evaluateAerialVolumeCost(f));
  delete f.cohorts[1].states[0].frames[8].gpu.gpuPassMs['aerial-volume-demand'];
  assert.throws(() => evaluateAerialVolumeCost(f, { demand: true }));
});
