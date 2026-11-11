import assert from 'node:assert/strict';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';

const roles = ['canonical', 'candidate'];
const stats = values => ({...summarizeMs(values), minMs:Math.min(...values), maxMs:Math.max(...values)});
const ratio = (value, baseline) => baseline === 0 ? (value === 0 ? 1 : null) : value / baseline;

/** Diagnostic only. state must come from validateAtmosphereFramePair (including image checks).
 * Frames are zero-based within each cohort; no new acceptance decision is made here.
 */
export function summarizePointPairRhiTimeline(report, state) {
  assert.equal(report.schema, 3);
  assert.equal(report.name, state.name);
  assert.equal(typeof state.accepted, 'boolean');
  assert.equal(report.warmFramesPerCohort, 8);
  assert.equal(report.measuredFramesPerCohort, 32);
  assert.equal(report.cohorts.length, 6);
  const passes = [...new Set(report.cohorts.flatMap(c => c.gpu.flatMap(g => Object.keys(g.gpuPassMs))))].sort();
  const summarize = rows => ({
    frame:stats(rows.map(g => g.gpuFrameMs)),
    // Intermittent passes (e.g. exposure metering) are not imputed as zero.
    passes:Object.fromEntries(passes.flatMap(p => {
      const values = rows.filter(g => Object.hasOwn(g.gpuPassMs, p)).map(g => g.gpuPassMs[p]);
      return values.length ? [[p, stats(values)]] : [];
    })),
  });
  const cohorts = report.cohorts.map((c, index) => {
    assert.equal(c.index, index);
    assert.equal(c.role, ['canonical','candidate','candidate','canonical','canonical','candidate'][index]);
    assert.equal(c.gpu.length, 40);
    for (const g of c.gpu) {
      assert.equal(g.gpuPassTruncated, false);
      assert.ok(Number.isFinite(g.gpuFrameMs) && g.gpuFrameMs > 0);
      assert.ok(Object.hasOwn(g.gpuPassMs, 'pro-output'));
      for (const value of Object.values(g.gpuPassMs)) assert.ok(Number.isFinite(value) && value >= 0);
    }
    const warm = summarize(c.gpu.slice(0, 8)), steady = summarize(c.gpu.slice(8));
    assert.equal(steady.frame.medianMs, state.cohortStats[index].medianMs);
    assert.equal(state.cohortStats[index].index, index);
    assert.equal(state.cohortStats[index].role, c.role);
    return {index, role:c.role, warm, steady};
  });
  const warmByRole = Object.fromEntries(roles.map(role => {
    const rows = report.cohorts.filter(c => c.role === role)
      .flatMap(c => c.gpu.slice(0, 8).map((g, frame) => ({cohort:c.index, frame, ...g})));
    const highest = rows.reduce((a, b) => b.gpuFrameMs > a.gpuFrameMs ? b : a);
    const summary = summarize(rows);
    const output = summary.passes['pro-output'];
    return [role, { ...summary, highestFrame:{
      cohort:highest.cohort, frame:highest.frame, gpuFrameMs:highest.gpuFrameMs,
      gpuPassMs:{...highest.gpuPassMs},
      unchangedOutputExcursion:output ? {
        pass:'pro-output', valueMs:highest.gpuPassMs['pro-output'],
        sameRoleWarmMedianMs:output.medianMs,
        ratio:ratio(highest.gpuPassMs['pro-output'], output.medianMs),
        deltaMs:highest.gpuPassMs['pro-output'] - output.medianMs,
      } : null,
    }}];
  }));
  // Explain the existing validator's gates, not a substitute acceptance policy.
  const gates = [
    ...['medianRatio','p95Ratio','allMedianRatio','allP95Ratio','warmMaximumRatio']
      .map(gate => ({gate, value:state[gate]})),
    ...state.pairs.map(p => ({gate:`pair:${p.canonicalCohort}/${p.candidateCohort}`, value:p.medianRatio})),
    ...roles.map(role => ({gate:`sameRoleMedianSpread:${role}`, value:state.sameRoleMedianSpread[role]})),
  ];
  for (const g of gates) assert.ok(Number.isFinite(g.value) && g.value >= 0);
  return {name:report.name, accepted:state.accepted,
    failedGates:gates.filter(g => g.value > 1.05).map(g => ({...g, limit:1.05})),
    cohorts, warmByRole,
    scope:'Saved GPU milliseconds only; unchanged pro-output is a diagnostic control, not causal proof. Acceptance is copied from the supplied validated state.'};
}
