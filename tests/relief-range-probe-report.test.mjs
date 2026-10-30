import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectReliefRangeProbe, compareReliefRangeProbe, assessReliefRangeProbe, summarizeReliefRangeBand } from '../tools/candidates/relief-range-probe-report.mjs';

const record = (valid, reference = false) => new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, valid, valid ? reference ? 17 : 16 : 0, 0, 1234]);
test('reference readbacks reject poison, inverted ranges, validity loss and sample-marker mutations', () => {
  inspectReliefRangeProbe(record(1, true), 1, { reference: true, active: true });
  for (const [index, value] of [[0, NaN], [0, 3], [2, 5], [4, 7], [6, 9], [8, 0], [9, 16], [10, 1], [11, 0]]) {
    const data = record(1, true); data[index] = value;
    assert.throws(() => inspectReliefRangeProbe(data, 1, { reference: true, active: true }));
  }
  assert.throws(() => inspectReliefRangeProbe(record(1), 1, { reference: false, active: false }));
  assert.throws(() => inspectReliefRangeProbe(record(1), 2, { reference: false, active: true }));
});

test('omission sensitivity is restricted to normally valid cases, not unrelated unknown rays', () => {
  const reference = new Float32Array([...record(1, true), ...record(1, true)]);
  const normal = new Float32Array([...record(1), ...record(0)]);
  const wrong = new Float32Array([...record(1), ...record(1)]);
  wrong[12] = 0; wrong[13] = 0;
  assert.equal(compareReliefRangeProbe(reference, wrong).violations, 1);
  assert.equal(compareReliefRangeProbe(reference, wrong, new Uint8Array([1, 0])).violations, 0);
  const normalReport = compareReliefRangeProbe(reference, normal);
  assert.deepEqual([normalReport.valid, normalReport.unknown, normalReport.violations], [1, 1, 0]);
});

test('each active scenario requires coverage and coupled negative control; violations and bit drift fail', () => {
  const good = { active: true, valid: 1, violations: 0, controlValidViolations: 1, repairViolations: 0, repairBitDifferences: 0 };
  assert.equal(assessReliefRangeProbe([good, { ...good, active: false, valid: 0 }], []), 'PASS');
  assert.throws(() => assessReliefRangeProbe([good, { ...good, valid: 0 }], []), /coverage/);
  assert.throws(() => assessReliefRangeProbe([{ ...good, controlValidViolations: 0 }], []), /normally valid/);
  for (const key of ['violations', 'repairViolations', 'repairBitDifferences']) assert.equal(assessReliefRangeProbe([{ ...good, [key]: 1 }], []), 'FAIL');
  assert.equal(assessReliefRangeProbe([good], ['GPU validation']), 'FAIL');
});

test('band diagnostic never treats a zero-free tolerance overlap as an empty jump', () => {
  const records = new Float32Array([...record(1), ...record(1), ...record(1), ...record(0)]);
  records.set([Math.fround(.04), Math.fround(.045)], 6);
  records.set([-8, -7], 18);
  const summary = summarizeReliefRangeBand(records, Array.from({ length: 4 }, () => [0, 0, 0, 1]));
  assert.equal(summary.aboveBand, 1); assert.equal(summary.belowBand, 1);
  assert.equal(summary.maximumFieldWidthMetres, 1);
});
