import assert from 'node:assert/strict';
import { AERIAL_HDR_STATES } from './verify-aerial-rgb-rhi.mjs';
import { summarizeMs } from './rocket-idle-cpu-profile.mjs';
import { summarizePairedPasses } from './helpers/paired-pass-attribution.mjs';

const order = ['canonical', 'candidate', 'candidate', 'canonical', 'canonical', 'candidate'];
const pairs = [[0, 1], [3, 2], [4, 5]];
export function evaluateAerialRgbCost(report) {
  assert.equal(report.schema, 1); assert.deepEqual(report.sequence, order);
  assert.equal(report.warmFrames, 8); assert.equal(report.measuredFrames, 32); assert.equal(report.cohorts.length, 6);
  assert.deepEqual(report.errors, []); assert.deepEqual(report.diagnostics, []);
  for (const [index, cohort] of report.cohorts.entries()) {
    assert.equal(cohort.index, index); assert.equal(cohort.enabled, order[index] === 'candidate');
    assert.deepEqual(cohort.states.map(state => state.name).sort(), [...AERIAL_HDR_STATES].sort());
    for (const state of cohort.states) {
      assert.equal(state.frames.length, 40);
      for (const [i, frame] of state.frames.entries()) {
        assert.equal(frame.core.state, 'ready'); assert.equal(frame.reflections.base, 'ready');
        assert.equal(frame.reflections.baseError, null); assert.equal(frame.relief.current, 'point-pair-v3-v4');
        assert.equal(frame.gpu.gpuPassTruncated, false);
        assert.ok(Number.isFinite(frame.gpu.gpuFrameMs) && frame.gpu.gpuFrameMs > 0);
        for (const key of ['submitMs', 'fencedMs']) assert.ok(Number.isFinite(frame.cpu[key]) && frame.cpu[key] >= 0);
        assert.ok(frame.cpu.fencedMs > 0);
        const passes = frame.gpu.gpuPassMs;
        assert.ok(!Object.hasOwn(passes, 'aerial-comparison-canonical'), 'No comparison work in cost trial');
        // The initial canonical bank has never requested this optional feature,
        // so the RHI has not published a selection object yet.
        const selection = frame.aerial.selection === null && index === 0
          && frame.aerial.automatic?.requested === false
          && frame.aerial.automatic?.state === 'unrequested'
          ? { requested: false, active: false } : frame.aerial.selection;
        assert.ok(selection, 'Selection must be published after the initial unrequested bank');
        assert.equal(selection.requested, cohort.enabled); assert.equal(typeof selection.active, 'boolean');
        if (!cohort.enabled) assert.equal(selection.active, false);
        for (const name of ['aerial-field-produce', 'aerial-field-resolve']) {
          assert.equal(Object.hasOwn(passes, name), selection.active);
          if (selection.active) assert.ok(Number.isFinite(passes[name]) && passes[name] >= 0);
        }
        assert.equal(Object.hasOwn(passes, 'pro-atmosphere'), !selection.active);
        if (i >= 8) for (const key of ['buffers', 'textures', 'writeTextureCalls']) {
          assert.equal(frame.counters[key], 0, 'No measured recurring allocations/uploads');
          assert.ok(Number.isSafeInteger(frame.totals[key]));
          assert.equal(frame.totals[key] - state.frames[i - 1].totals[key], 0, 'Include work between observations');
        }
      }
    }
  }
  const states = AERIAL_HDR_STATES.map(name => {
    const rows = report.cohorts.map(c => c.states.find(state => state.name === name));
    const cohorts = rows.map(row => ({ gpu: summarizeMs(row.frames.slice(8).map(f => f.gpu.gpuFrameMs)),
      fenced: summarizeMs(row.frames.slice(8).map(f => f.cpu.fencedMs)) }));
    const drift = indices => Math.max(...indices.map(i => cohorts[i].gpu.medianMs)) / Math.min(...indices.map(i => cohorts[i].gpu.medianMs));
    const comparable = drift([0, 3, 4]) <= 1.10 && drift([1, 2, 5]) <= 1.10;
    const paired = pairs.map(([a, b]) => ({ canonical: a, candidate: b,
      gpuMedianRatio: cohorts[b].gpu.medianMs / cohorts[a].gpu.medianMs,
      gpuP95Ratio: cohorts[b].gpu.p95Ms / cohorts[a].gpu.p95Ms,
      fencedMedianRatio: cohorts[b].fenced.medianMs / cohorts[a].fenced.medianMs,
      fencedP95Ratio: cohorts[b].fenced.p95Ms / cohorts[a].fenced.p95Ms }));
    const pooled = (role, get) => summarizeMs(report.cohorts.filter(c => c.enabled === role)
      .flatMap(c => c.states.find(s => s.name === name).frames.slice(8).map(get)));
    const canonical = pooled(false, f => f.gpu.gpuFrameMs), candidate = pooled(true, f => f.gpu.gpuFrameMs);
    const fencedCanonical = pooled(false, f => f.cpu.fencedMs), fencedCandidate = pooled(true, f => f.cpu.fencedMs);
    const active = report.cohorts.filter(c => c.enabled).every(c => c.states.find(s => s.name === name).frames.slice(8).every(f => f.aerial.selection.active));
    const safe = comparable && candidate.medianMs <= canonical.medianMs * 1.05 && candidate.p95Ms <= canonical.p95Ms * 1.05
      && fencedCandidate.medianMs <= fencedCanonical.medianMs * 1.05 && fencedCandidate.p95Ms <= fencedCanonical.p95Ms * 1.05
      && paired.every(p => ['gpuMedianRatio', 'gpuP95Ratio', 'fencedMedianRatio', 'fencedP95Ratio'].every(key => p[key] <= 1.05));
    const attribution = summarizePairedPasses({ schema: 3, name, order, warmFramesPerCohort: 8, measuredFramesPerCohort: 32,
      cohorts: report.cohorts.map((c, i) => ({ index: i, role: order[i], gpu: c.states.find(s => s.name === name).frames.map(f => f.gpu) })) });
    return { name, comparable, safe, active, paired, canonical, candidate, fencedCanonical, fencedCandidate, attribution };
  });
  const ground = states.find(state => state.name === 'view-ground');
  const groundGain = ground.active && ground.candidate.medianMs <= ground.canonical.medianMs * .95
    && ground.paired.every(pair => pair.gpuMedianRatio < 1);
  return { accepted: states.every(state => state.safe) && groundGain, groundGain, states,
    scope: 'Fixed-view full RHI GPU/fence cost only; final-image gate is separate; no browser FPS or cold-start claim' };
}

export function compareAerialDisplayBytes(canonical, candidate) {
  for (const bytes of [canonical, candidate]) assert.equal(Object.prototype.toString.call(bytes), '[object Uint8Array]');
  assert.equal(canonical.byteLength, 1024 * 640 * 4); assert.equal(candidate.byteLength, canonical.byteLength);
  let failedRgb = 0, failedAlpha = 0, maxRgb = 0;
  for (let i = 0; i < canonical.byteLength; i++) {
    const delta = Math.abs(canonical[i] - candidate[i]);
    if (i % 4 === 3) { if (delta) failedAlpha++; }
    else { maxRgb = Math.max(maxRgb, delta); if (delta > 1) failedRgb++; }
  }
  return { accepted: !failedRgb && !failedAlpha, failedRgb, failedAlpha, maxRgb };
}
