import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeNormalPrefixConsumerCost} from '../tools/helpers/normal-prefix-consumer-summary.mjs';

function records() {
  return Array.from({length: 40}, (_, i) => ['baseline', 'candidate'].map(name =>
    ({name, sample: i - 12, gpuMs: name === 'baseline' ? 10 : 9}))).flat();
}

test('single-cohort cost gate never implies game or quality acceptance', () => {
  const result = summarizeNormalPrefixConsumerCost(records());
  assert.equal(result.costGatePassed, true);
  assert.equal(result.gameFpsAccepted, false);
  assert.equal(result.qualityAccepted, false);
  assert.deepEqual(Object.values(result.ratios), Array(5).fill(0.9));
});

test('warm maximum is an independent rejection gate', () => {
  const data = records();
  data.find(r => r.name === 'candidate' && r.sample === -12).gpuMs = 11;
  const result = summarizeNormalPrefixConsumerCost(data);
  assert.equal(result.costGatePassed, false);
  assert.equal(result.ratios.warmMax, 1.1);
  assert.equal(result.ratios.steadyMedian, 0.9);
});

test('uses upper median and floor-index P95 without averaging', () => {
  const data = records();
  for (const r of data) r.gpuMs = r.sample + 13;
  const {stats} = summarizeNormalPrefixConsumerCost(data);
  assert.deepEqual(stats.baseline, {
    steadyMedian: 27, steadyP95: 39, inclusiveMedian: 21, inclusiveP95: 39, warmMax: 12,
  });
});

test('rejects duplicate, missing, unknown-role and nonfinite records', () => {
  const duplicate = records(); duplicate[0] = {...duplicate[2]};
  assert.throws(() => summarizeNormalPrefixConsumerCost(duplicate));
  assert.throws(() => summarizeNormalPrefixConsumerCost(records().slice(1)));
  for (const patch of [{name: 'other'}, {gpuMs: NaN}, {gpuMs: 0}, {sample: 28}]) {
    const data = records(); Object.assign(data[0], patch);
    assert.throws(() => summarizeNormalPrefixConsumerCost(data));
  }
});
