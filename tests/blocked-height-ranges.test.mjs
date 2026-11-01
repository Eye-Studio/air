import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareBlockedHeightRanges } from '../engine/terrain/blocked-height-ranges.mjs';

test('complete node ranges preserve an interior peak missed by corners', () => {
  const samples = new Float32Array(81); samples[40] = 8000;
  const range = prepareBlockedHeightRanges(samples, 9, 9);
  assert.equal(range.query({ minX: 0, minY: 0, maxX: 9, maxY: 9 }).maximum, 8000);
  assert.equal(range.query({ minX: 4, minY: 4, maxX: 5, maxY: 5 }).maximum, 8000);
  assert.equal(range.query({ minX: 0, minY: 0, maxX: 1, maxY: 1 }).maximum, 0);
  samples.fill(-1000);
  assert.equal(range.query({ minX: 0, minY: 0, maxX: 9, maxY: 9 }).maximum, 8000, 'private index owns its extrema');
});

test('odd block tails and many random rectangles enclose every touched source node', () => {
  let seed = 0x51ad0101;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (const [width, height] of [[2, 2], [17, 11], [602, 513]]) {
    const samples = Float32Array.from({ length: width * height }, () => Math.floor(random() * 22001) - 12000);
    const range = prepareBlockedHeightRanges(samples, width, height);
    for (let i = 0; i < 150; i++) {
      const minX = Math.floor(random() * width), minY = Math.floor(random() * height);
      const maxX = minX + 1 + Math.floor(random() * (width - minX));
      const maxY = minY + 1 + Math.floor(random() * (height - minY));
      const bound = range.query({ minX, minY, maxX, maxY });
      assert.ok(bound.visitedNodes > 0);
      for (let y = minY; y < maxY; y++) for (let x = minX; x < maxX; x++) {
        assert.ok(samples[y * width + x] >= bound.minimum && samples[y * width + x] <= bound.maximum);
      }
    }
    assert.equal(range.query({ minX: width - 1, minY: height - 1, maxX: width, maxY: height }).maximum >= samples.at(-1), true);
  }
});

test('global-sized height index stays bounded without copying a full node-level pyramid', () => {
  const range = prepareBlockedHeightRanges(new Float32Array(4320 * 2160), 4320, 2160);
  assert.ok(range.byteLength < 7 * 1024 * 1024);
  assert.deepEqual(range.query({ minX: 0, minY: 0, maxX: 4320, maxY: 2160 }), { minimum: 0, maximum: 0, visitedNodes: 1 });
});

test('invalid rectangles, heights, shared data and allocation overflow reject', () => {
  const samples = new Float32Array(16), range = prepareBlockedHeightRanges(samples, 4, 4);
  for (const bounds of [{ minX: 0, minY: 0, maxX: 0, maxY: 1 }, { minX: -1, minY: 0, maxX: 1, maxY: 1 },
    { minX: 0, minY: 0, maxX: 5, maxY: 1 }, { minX: 0.5, minY: 0, maxX: 1, maxY: 1 }]) assert.throws(() => range.query(bounds));
  for (const value of [NaN, Infinity, -12001, 10001]) {
    const invalid = new Float32Array(samples); invalid[5] = value;
    assert.throws(() => prepareBlockedHeightRanges(invalid, 4, 4));
  }
  assert.throws(() => prepareBlockedHeightRanges(samples, 4, 4, { maxBytes: 1 }), /budget/);
  assert.throws(() => prepareBlockedHeightRanges(samples, 4, 4, { blockSize: 3 }), /budget/);
  assert.throws(() => prepareBlockedHeightRanges(new Float32Array(new SharedArrayBuffer(64)), 4, 4), /Owned/);
});
