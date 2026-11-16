import assert from 'node:assert/strict';

const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length * q)];
};

// This is one immutable 19-ray cohort, not an ordinary-frame FPS gate.
export function summarizeNormalPrefixConsumerCost(records) {
  assert.ok(Array.isArray(records));
  assert.equal(records.length, 80);
  const groups = {baseline: new Map(), candidate: new Map()};
  for (const record of records) {
    assert.ok(Object.hasOwn(groups, record.name));
    assert.ok(Number.isInteger(record.sample) && record.sample >= -12 && record.sample < 28);
    assert.ok(Number.isFinite(record.gpuMs) && record.gpuMs > 0);
    const group = groups[record.name];
    assert.ok(!group.has(record.sample), 'Duplicate timing record');
    group.set(record.sample, record.gpuMs);
  }
  const stats = {};
  for (const [name, group] of Object.entries(groups)) {
    assert.equal(group.size, 40);
    const warm = [], steady = [];
    for (let sample = -12; sample < 28; sample++) {
      assert.ok(group.has(sample));
      (sample < 0 ? warm : steady).push(group.get(sample));
    }
    const inclusive = [...warm, ...steady];
    stats[name] = {
      steadyMedian: quantile(steady, 0.5), steadyP95: quantile(steady, 0.95),
      inclusiveMedian: quantile(inclusive, 0.5), inclusiveP95: quantile(inclusive, 0.95),
      warmMax: Math.max(...warm),
    };
  }
  const ratios = Object.fromEntries(Object.keys(stats.baseline).map(key =>
    [key, stats.candidate[key] / stats.baseline[key]]));
  return {
    stats, ratios, costGatePassed: Object.values(ratios).every(value => value <= 1.05),
    gameFpsAccepted: false, qualityAccepted: false,
    scope: 'Single 19-ray bounded-root cohort; aggregate GPU pass time only',
  };
}
