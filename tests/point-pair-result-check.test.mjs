import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPointPairResults as check } from '../tools/candidates/point-pair-result-check.mjs';
const word = value => new Uint32Array(new Float32Array([value]).buffer)[0];
function report(field = 1) {
  return { schema: 1, status: 'PASS', errors: [], completionRecords: 1,
    words: [...[field, 0, 0, 0, 0, 0, 1, 0, 50, 0, 1, 0].map(word), 1, 0, 0, 0x70707231] };
}
test('requires exact geometry plus an independent camera-data control', () => {
  assert.deepEqual(check(report(), report(), report(2), 1),
    { status: 'PASS', count: 1, exactWords: 16, changedControlFields: 1 });
  assert.equal(check(report(), report(), null, 1).status, 'PASS');
  assert.throws(() => check(report(), report(2), report(3), 1), /differs/);
  assert.throws(() => check(report(), report(), report(), 1), /discriminate/);
});
test('rejects missing producers, poison, invalid normals, nonfinite and truncated reports', () => {
  for (const change of [r => r.errors.push('GPU validation'), r => r.status = 'FAIL',
    r => r.completionRecords = 0, r => r.words.pop(), r => r.words[15] = 0xa5a5a5a5,
    r => r.words[12] = 0, r => r.words[13] = 1, r => r.words[14] = 1,
    r => r.words[0] = 0x7fc00000, r => r.words[8] = word(-1),
    r => r.words[6] = word(0), r => r.words[10] = word(0), r => r.words[2] = -1]) {
    const bad = report(); change(bad);
    assert.throws(() => check(bad, bad, null, 1));
  }
  assert.throws(() => check(report(), report(), null, 0), RangeError);
  assert.throws(() => check(report(), report(), { ...report(2), errors: ['control error'] }, 1));
});
