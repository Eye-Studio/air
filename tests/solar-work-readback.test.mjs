import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSolarWork } from '../tools/helpers/solar-work-readback.mjs';

function fixture() {
  const b = Buffer.alloc(3 * 64, 0xff);
  const active = (pixel, words) => [...words, 1, pixel, 0, 0].forEach((value, i) => b.writeUInt32LE(value, pixel * 64 + i * 4));
  active(0, [1, 2, 1, 4, 3, 8, 0, 1024, 3, 5, 0, 1024]);
  active(2, [0, 1, 0, 1, 0, 2, 0, 5, 0, 2, 0, 5]); return b;
}
test('separate integer buffer preserves scopes, inactive poison and deterministic hot pixels', () => {
  const b = fixture(), copy = Buffer.from(b), summary = analyzeSolarWork(b, 3, 1);
  assert.deepEqual(b, copy); assert.equal(summary.activePixels, 2);
  assert.deepEqual(summary.calls, [1, 3, 1, 5]); assert.deepEqual(summary.steps, [3, 10, 0, 1029]);
  assert.deepEqual(summary.maxima, [3, 5, 0, 1024]); assert.deepEqual(summary.atLimit, [0, 0, 0, 1]);
  assert.equal(summary.hotPixels[0].x, 0); assert.equal(summary.hotPixels[0].totalSteps, 1035);
});
test('partial stores, wrong pixels, impossible counters and empty dispatches reject', () => {
  for (const [word, value] of [[16, 0], [13, 1], [12, 0], [4, 2], [8, 1025], [0, 4097]]) {
    const b = fixture(); b.writeUInt32LE(value, word * 4); assert.throws(() => analyzeSolarWork(b, 3, 1));
  }
  assert.throws(() => analyzeSolarWork(Buffer.alloc(3 * 64, 0xff), 3, 1), /Nonvacuous/);
  assert.throws(() => analyzeSolarWork(fixture().subarray(4), 3, 1), /extent/);
});
