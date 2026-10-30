import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeActualReliefRows } from '../tools/candidates/actual-relief-result-summary.mjs';
function fixture(count = 4) {
  const values = new Float32Array(count * 4), rays = new Float32Array(count * 8), pixelIds = new Uint32Array(count * 2);
  for (let i = 0; i < count; i++) { values.set([i % 2 ? 20 : -1, i === 0 ? 1025 : i === 1 ? 129 : 128, 0, 1234], i * 4);
    rays.set([i, 2, 3, 1, 0, -1, 0, 0], i * 8); pixelIds.set([i, 9], i * 2); }
  return { words: new Uint32Array(values.buffer), rays, pixelIds, values };
}
test('query tails link to captured pixel/origin/direction and distinguish roots from misses', () => {
  const f = fixture(), result = summarizeActualReliefRows(f);
  assert.equal(result.totalQueries, 1410); assert.equal(result.maxQueries, 1025);
  assert.deepEqual(result.histogram, { '>128': 2, '33-128': 2 });
  assert.equal(result.tail.count, 2); assert.equal(result.tail.hits, 1); assert.equal(result.tail.misses, 1);
  assert.equal(result.tail.queries, 1154); assert.equal(result.tail.queryShare, 1154 / 1410);
  assert.deepEqual(result.tail.topCases[0], { index: 0, pixel: [0, 9], distance: -1, queries: 1025, origin: [0, 2, 3], direction: [0, -1, 0] });
  f.rays.fill(100); f.pixelIds.fill(100); assert.equal(result.tail.topCases[0].origin[0], 0);
});
test('raw-word subviews preserve offsets and bounded top cases retain full totals', () => {
  const f = fixture(200); for (let i = 0; i < 200; i++) f.values[i * 4 + 1] = 129;
  const padded = new Uint32Array(f.words.length + 8); padded.set(f.words, 4);
  const result = summarizeActualReliefRows({ ...f, words: padded.subarray(4, -4) });
  assert.equal(result.tail.count, 200); assert.equal(result.tail.topCases.length, 128); assert.equal(result.tail.omitted, 72);
  assert.equal(result.tail.queries, 200 * 129);
});
test('malformed ABI/nonfinite roots and query/sentinel poison fail closed', () => {
  for (const change of [f => { f.values[0] = NaN; }, f => { f.values[1] = Infinity; }, f => { f.values[1] = .5; },
    f => { f.values[1] = -1; }, f => { f.values[3] = 0; }, f => { f.rays[0] = Infinity; }]) {
    const f = fixture(); change(f); assert.throws(() => summarizeActualReliefRows(f));
  }
  const f = fixture(); assert.throws(() => summarizeActualReliefRows({ ...f, words: f.words.subarray(1) }));
});
