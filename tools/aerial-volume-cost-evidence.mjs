import assert from 'node:assert/strict';
import { evaluateAerialRgbCost } from './aerial-rgb-cost-evidence.mjs';

/** Reuse every original numeric gate; only normalize the explicit transport labels. */
export function evaluateAerialVolumeCost(report, { demand = false } = {}) {
  assert.equal(typeof demand, 'boolean');
  const normalized = structuredClone(report);
  for (const cohort of normalized.cohorts) for (const state of cohort.states) for (const frame of state.frames) {
    const passes = frame.gpu.gpuPassMs;
    const demanded = Object.hasOwn(passes, 'aerial-volume-demand');
    assert.equal(demanded, demand && Boolean(frame.aerial.selection?.active), 'Demand pass must match actual active transport');
    if (demanded) assert.ok(Number.isFinite(passes['aerial-volume-demand']) && passes['aerial-volume-demand'] >= 0);
    for (const suffix of ['produce', 'resolve']) {
      assert.equal(Object.hasOwn(passes, `aerial-field-${suffix}`), false, 'No legacy field execution in volume trial');
      const name = `aerial-volume-${suffix}`;
      if (Object.hasOwn(passes, name)) {
        passes[`aerial-field-${suffix}`] = passes[name]; delete passes[name];
      }
    }
  }
  const result = evaluateAerialRgbCost(normalized);
  const mixedBenefit = result.states.filter(state => state.name.endsWith('horizon')).every(state =>
    state.active && state.comparable && state.candidate.medianMs <= state.canonical.medianMs * .95
    && state.paired.every(pair => pair.gpuMedianRatio < 1));
  return { ...result, mixedBenefit, accepted: result.accepted && mixedBenefit, transport: 'volume' };
}
