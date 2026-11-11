import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {validateAtmosphereFramePair} from '../tools/atmosphere-budget-evidence.mjs';
import {summarizePointPairRhiTimeline} from '../tools/point-pair-rhi-timeline.mjs';

const evidence = loadRocketEvidence(new URL('../docs/evidence/point-pair-full-rhi-20261111/', import.meta.url), []);
const read = name => evidence.blob(evidence.archive.cases.rhi.files['probe/' + name]);
function fixture(name) {
  const report = JSON.parse(read(`frame-pair-${name}.json`));
  const images = Object.fromEntries(report.cohorts.map(c => [c.image.name, read(c.image.name + '.rgba')]));
  return {report, state:validateAtmosphereFramePair(report, images)};
}

test('actual rejected transition identifies exact warm frame and unchanged-output excursion', () => {
  const {report, state} = fixture('sun-0-ground');
  const before = JSON.stringify(report), timeline = summarizePointPairRhiTimeline(report, state);
  assert.equal(timeline.accepted, false);
  assert.deepEqual(timeline.failedGates, [{gate:'warmMaximumRatio', value:1.1136363636363635, limit:1.05}]);
  const peak = timeline.warmByRole.candidate.highestFrame;
  assert.equal(peak.cohort, 1); assert.equal(peak.frame, 4);
  assert.equal(peak.gpuFrameMs, 3.211264);
  assert.deepEqual(peak.gpuPassMs, report.cohorts[1].gpu[4].gpuPassMs);
  assert.deepEqual(peak.unchangedOutputExcursion, {
    pass:'pro-output', valueMs:1.048576, sameRoleWarmMedianMs:0.65536,
    ratio:1.5999999999999999, deltaMs:1.048576 - 0.65536,
  });
  assert.equal(timeline.warmByRole.canonical.highestFrame.cohort, 0);
  assert.equal(timeline.warmByRole.canonical.highestFrame.frame, 0);
  assert.equal(timeline.cohorts[1].warm.frame.calls, 8);
  assert.equal(timeline.cohorts[1].steady.frame.calls, 32);
  assert.equal(timeline.cohorts[1].steady.passes['pro-output'].minMs, 0.65536);
  const optional = 'exposure-meter-256-samples';
  const observed = report.cohorts[1].gpu.slice(8).filter(g => Object.hasOwn(g.gpuPassMs, optional));
  assert.ok(observed.length > 0 && observed.length < 32);
  assert.equal(timeline.cohorts[1].steady.passes[optional].calls, observed.length);
  assert.equal(timeline.cohorts[1].steady.passes[optional].minMs,
    Math.min(...observed.map(g => g.gpuPassMs[optional])));
  assert.equal(JSON.stringify(report), before);
  peak.gpuPassMs['pro-output'] = 0;
  assert.equal(report.cohorts[1].gpu[4].gpuPassMs['pro-output'], 1.048576);
});

test('actual comparability failures remain rejected and preserve exact gate reasons', () => {
  for (const [name, expected] of [
    ['sun-10-ground', ['sameRoleMedianSpread:canonical']],
    ['sun-0-sky', ['sameRoleMedianSpread:canonical','sameRoleMedianSpread:candidate']],
  ]) {
    const {report, state} = fixture(name), timeline = summarizePointPairRhiTimeline(report, state);
    assert.equal(timeline.accepted, false);
    assert.deepEqual(timeline.failedGates.map(g => g.gate), expected);
    assert.equal(timeline.cohorts[0].steady.frame.medianMs, state.cohortStats[0].medianMs);
    const pass = timeline.cohorts[0].steady.passes['pro-atmosphere'];
    assert.ok(pass.minMs <= pass.medianMs && pass.medianMs <= pass.maxMs);
  }
});

test('passing archived horizon stays passing without introducing a new policy', () => {
  const {report, state} = fixture('sun-0-horizon');
  const timeline = summarizePointPairRhiTimeline(report, state);
  assert.equal(timeline.accepted, true);
  assert.deepEqual(timeline.failedGates, []);
  assert.equal(timeline.cohorts[0].steady.frame.medianMs, 90.76736);
});

test('all twelve archived states retain the original cost rejection', () => {
  const names = ['ground','horizon','sky'];
  const states = [...names.map(n => 'view-' + n), ...[10,0,-5].flatMap(e => names.map(n => `sun-${e}-${n}`))];
  const timelines = states.map(name => {
    const {report, state} = fixture(name);
    return summarizePointPairRhiTimeline(report, state);
  });
  assert.equal(timelines.every(t => t.accepted), false);
  assert.deepEqual(timelines.filter(t => !t.accepted).map(t => t.name),
    ['sun-10-ground','sun-0-ground','sun-0-sky']);
});

test('mismatched validated state and malformed pass rows reject', () => {
  const {report, state} = fixture('sun-0-ground');
  assert.throws(() => summarizePointPairRhiTimeline(report, {...state, name:'other'}));
  const changed = structuredClone(report);
  changed.cohorts[0].gpu[8].gpuFrameMs = 100;
  changed.cohorts[0].gpu[8].gpuPassMs['pro-output'] = NaN;
  assert.throws(() => summarizePointPairRhiTimeline(changed, state));
  const missing = structuredClone(report);
  delete missing.cohorts[0].gpu[0].gpuPassMs['pro-output'];
  assert.throws(() => summarizePointPairRhiTimeline(missing, state));
});
