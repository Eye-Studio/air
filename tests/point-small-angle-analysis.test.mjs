import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePointSmallAngleRejection } from '../tools/analyze-point-small-angle.mjs';

function fixture() {
  const expected = { method: 'guarded-point-small-angle-degree7', count: 5052, marker: 837891, files: { a: '1'.repeat(64) } };
  const numericWords = [0, 1].map(arm => {
    const words = new Uint32Array(5052 * 8), f = new Float32Array(words.buffer);
    for (let row = 0; row < 5052; row++) {
      f[row * 8] = -1; words[row * 8 + 4] = row; words[row * 8 + 5] = 837891; words[row * 8 + 6] = arm;
    }
    if (arm) f[581 * 8] = 1;
    return Array.from(words);
  });
  const report = { state: 'complete', ok: false, retired: true, numericWords,
    errors: ['Error: Secondary geometry at 581:0'], hashes: { ...expected.files }, fixture: { files: { ...expected.files } },
    validationErrors: [], uncapturedErrors: [], deviceLosses: [],
    timing: { checkedDispatches: 0, checkedRows: 0, rawMs: [[], []] } };
  return { expected, report };
}

test('numeric rejection retains complete identity and classifies changed hits without accepting them', () => {
  const { expected, report } = fixture(), result = analyzePointSmallAngleRejection(report, expected);
  assert.equal(result.decision, 'NUMERIC_EXACT_GATE_REJECT');
  assert.equal(result.changedRows, 1); assert.equal(result.gainedHits, 1); assert.equal(result.lostHits, 0);
  assert.deepEqual(result.componentWordDifferences, [1, 0, 0, 0]);
});

test('incomplete words, identity/source mismatch, GPU errors and leaked timing never become acceptance', () => {
  for (const mutate of [r => r.numericWords[1].pop(), r => r.numericWords[1][4]++, r => r.hashes.a = '2'.repeat(64),
    r => r.validationErrors.push('GPU failure'), r => r.errors[0] = 'Timeout', r => r.retired = false,
    r => r.timing.checkedDispatches = 1, r => r.timing.rawMs[0].push(1)]) {
    const { expected, report } = fixture(); mutate(report);
    assert.throws(() => analyzePointSmallAngleRejection(report, expected));
  }
});
