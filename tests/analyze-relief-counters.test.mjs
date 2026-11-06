import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeReliefCounters } from '../tools/analyze-relief-counters.mjs';

const words = new Map([[0, 0], [1, 0x3c00], [2, 0x4000], [3, 0x4200],
  [4, 0x4400], [5, 0x4500], [6, 0x4600], [7, 0x4700], [128, 0x5800],
  [192, 0x5a00], [512, 0x6000], [1024, 0x6400], [2048, 0x6800]]);
function image(pixels) {
  const bytes = Buffer.alloc(pixels.length * 8);
  pixels.flat().forEach((value, i) => {
    assert.ok(words.has(value)); bytes.writeUInt16LE(words.get(value), i * 2);
  });
  return bytes;
}

test('exact finite counter decoding, per-class attribution, quantiles and foreground limits', () => {
  const bytes = image([[0, 0, 0, 1], [0, 0, 1, 1], [0, 0, 2, 1],
    [3, 1, 3, 2], [128, 1, 4, 1], [512, 0, 5, 2], [1024, 512, 6, 1]]);
  const before = Buffer.from(bytes), result = analyzeReliefCounters(bytes, 7, 1);
  assert.deepEqual(bytes, before);
  assert.equal(result.totalSteps, 1667);
  assert.equal(result.totalRetries, 514);
  assert.equal(result.rootFieldSamples, 1672);
  assert.deepEqual(result.rootCalls, { rays: 6, p50: 3, p90: 1024, p95: 1024, p99: 1024, max: 1024 });
  assert.equal(result.marchedRays.rays, 4);
  assert.equal(result.totals.length, 7);
  assert.ok(result.totals.every(c => c.pixels === 1));
  assert.deepEqual(result.foreground, { pixels: 2, steps: 515, missedRays: 1, missedSteps: 512 });
  assert.equal(result.tails[0].pixels, 3);
  assert.equal(result.tails[0].steps, 1664);
  assert.equal(result.tails.at(-1).stepShare, 1024 / 1667);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  assert.equal(analyzeReliefCounters(image([[192, 1, 6, 1]]), 1, 1).totals[6].pixels, 1);
});

test('no root calls is explicit, not a fabricated zero percentile', () => {
  const result = analyzeReliefCounters(image([[0, 0, 0, 1]]), 1, 1);
  assert.deepEqual(result.rootCalls, { rays: 0, p50: null, p90: null, p95: null, p99: null, max: null });
  assert.equal(result.rootFieldSamples, 0);
  assert.equal(result.tails[0].stepShare, 0);
});

test('invalid channels, poisoned/nonfinite/fractional halfwords and contradictory statuses reject', () => {
  for (const pixel of [[2048, 0, 3, 1], [1, 1, 7, 1], [0, 0, 3, 1],
    [1, 0, 0, 1], [3, 0, 6, 1], [1, 2, 3, 1], [1, 1, 3, 1],
    [1, 1, 4, 1], [1, 1, 5, 1], [0, 0, 0, 2], [0, 0, 1, 0]]) {
    assert.throws(() => analyzeReliefCounters(image([pixel]), 1, 1), /Invalid counter pixel/);
  }
  for (const word of [0x7c00, 0x7e00, 0xbc00, 0x3e00, 0x0001]) {
    const bytes = image([[1, 0, 3, 1]]); bytes.writeUInt16LE(word, 0);
    assert.throws(() => analyzeReliefCounters(bytes, 1, 1), /Invalid counter pixel/);
  }
});

test('exact bounded dimensions and Buffer required', () => {
  const bytes = image([[0, 0, 0, 1]]);
  for (const [w, h] of [[0, 1], [1, -1], [1.5, 1], [Infinity, 1], [1, NaN], [4097, 4097], [2, 1]]) {
    assert.throws(() => analyzeReliefCounters(bytes, w, h), /Bounded exact/);
  }
  assert.throws(() => analyzeReliefCounters(new Uint8Array(bytes), 1, 1), /Bounded exact/);
});
