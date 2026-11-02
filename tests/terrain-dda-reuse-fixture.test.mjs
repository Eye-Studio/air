import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTerrainDdaReuse } from '../tools/terrain-dda-reuse-fixture.mjs';

const ref = { count: 1, expected: [0x40000000], indices: [63], omitTerrain: false, scope: 'body only' };
function report() {
  const words = [0x40000000, 0, 0x3f800000, 0, 0x40000000, 0x3f800000, 0, 0x626f6479];
  return { schema: 1, status: 'PASS', errors: [], completionRecords: 1, words, comparisonWords: words.slice(),
    timing: { samples: 16, batch: 8, warmup: 4, rawMsUnit: 'milliseconds per eight-dispatch batch',
      timestampPeriodNs: 1, rawMs: [Array(16).fill(8), Array(16).fill(6)], medianPerDispatchMs: [1, 0.75],
      order: Array.from({ length: 16 }, (_, i) => [i % 2, 1 - i % 2]) } };
}
test('same-backend complete-body equality and fixed cost gates can pass', () => {
  const result = analyzeTerrainDdaReuse(report(), ref);
  assert.equal(result.status, 'PASS'); assert.equal(result.ratio, 0.75);
  assert.equal(result.differences, 0);
});
test('same-backend equality does not assert historical browser bit parity', () => {
  const r = report(); r.words[0]++; r.comparisonWords[0]++;
  const result = analyzeTerrainDdaReuse(r, ref);
  assert.equal(result.status, 'PASS'); assert.deepEqual(result.recordedRootDifferences, [1, 1]);
});
test('normal mismatch, missing completion and errors cannot pass', () => {
  const r = report(); r.comparisonWords[1] = 1;
  assert.equal(analyzeTerrainDdaReuse(r, ref).numeric, 'FAIL');
  r.comparisonWords[7] = 0;
  assert.equal(analyzeTerrainDdaReuse(r, ref).status, 'FAIL');
  r.errors.push('validation'); assert.throws(() => analyzeTerrainDdaReuse(r, ref), /completion\/errors/);
});
test('a small gain or a slower tail fails the unchanged cost gate', () => {
  const r = report(); r.timing.rawMs[1].fill(7.8); r.timing.medianPerDispatchMs[1] = 0.975;
  assert.equal(analyzeTerrainDdaReuse(r, ref).cost, 'FAIL');
  const s = report(); s.timing.rawMs[1][15] = 9;
  assert.equal(analyzeTerrainDdaReuse(s, ref).cost, 'FAIL');
});
test('raw protocol and reported timing summaries are independently checked', () => {
  const r = report(); r.timing.medianPerDispatchMs[1] = 0.5;
  assert.throws(() => analyzeTerrainDdaReuse(r, ref), /summary mismatch/);
  const s = report(); s.timing.order[3] = [0, 1];
  assert.throws(() => analyzeTerrainDdaReuse(s, ref), /protocol/);
  const t = report(); t.timing.rawMs[0][0] = Infinity;
  assert.throws(() => analyzeTerrainDdaReuse(t, ref), /protocol/);
});
