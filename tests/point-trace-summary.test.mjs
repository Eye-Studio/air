import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPointTraceSummary } from '../engine/terrain/point-trace-summary.mjs';

const words = values => Array.from(new Uint32Array(values.buffer, values.byteOffset, values.length));

// Independent scalar transcription of WGSL's vec4/vec3 operations, one block.
function oracle(samples, width, x, y) {
  let heights = [Math.fround(1e30), Math.fround(-1e30)];
  let dx = [...heights], dy = [...heights];
  let previous = [0, 0, 0, 0];
  for (let j = 0; j < 4; j++) {
    const row = Array.from({ length: 4 }, (_, k) => samples[(y + j) * width + x + k]);
    heights = [
      Math.min(heights[0], Math.min(Math.min(row[0], row[1]), Math.min(row[2], row[3]))),
      Math.max(heights[1], Math.max(Math.max(row[0], row[1]), Math.max(row[2], row[3]))),
    ];
    const deltaX = row.slice(1).map((value, k) => Math.fround(value - row[k]));
    dx = [Math.min(dx[0], Math.min(Math.min(deltaX[0], deltaX[1]), deltaX[2])),
      Math.max(dx[1], Math.max(Math.max(deltaX[0], deltaX[1]), deltaX[2]))];
    if (j > 0) {
      const delta = row.map((value, k) => Math.fround(value - previous[k]));
      dy = [Math.min(dy[0], Math.min(Math.min(delta[0], delta[1]), Math.min(delta[2], delta[3]))),
        Math.max(dy[1], Math.max(Math.max(delta[0], delta[1]), Math.max(delta[2], delta[3])))];
    }
    previous = row;
  }
  return new Float32Array([...heights, ...dx, ...dy]);
}

function checkAll(samples, width, height) {
  const actual = buildPointTraceSummary(samples, width, height);
  assert.equal(actual.length, (width - 3) * (height - 3) * 6);
  for (let y = 0; y <= height - 4; y++) {
    for (let x = 0; x <= width - 4; x++) {
      const start = (y * (width - 3) + x) * 6;
      assert.deepEqual(words(actual.subarray(start, start + 6)), words(oracle(samples, width, x, y)),
        `block ${x},${y}`);
    }
  }
  return actual;
}

test('minimum block and known extrema', () => {
  const samples = Float32Array.from({ length: 16 }, (_, i) => i);
  assert.deepEqual(Array.from(checkAll(samples, 4, 4)), [0, 15, 1, 1, 4, 4]);
});

test('signed zeros retain bit patterns through every reduction', () => {
  for (const value of [0, -0]) {
    const summary = checkAll(new Float32Array(16).fill(value), 4, 4);
    assert.deepEqual(words(summary), value === 0 && !Object.is(value, -0)
      ? [0, 0, 0, 0, 0, 0] : [0x80000000, 0x80000000, 0, 0, 0, 0]);
  }
  checkAll(Float32Array.from({ length: 42 }, (_, i) => i % 3 ? -0 : 0), 7, 6);
});

test('cancellation, subnormals, and steep differences use f32 subtraction', () => {
  const palette = [-12000, 10000, 8192, 8192.0009765625, -8192.0009765625,
    0, -0, 2 ** -149, -(2 ** -149), 0.000244140625];
  checkAll(Float32Array.from({ length: 63 }, (_, i) => palette[(i * 7) % palette.length]), 9, 7);
  const row = new Float32Array([-12000, 0.000244140625, 10000, -12000]);
  assert.notEqual(row[1] - row[0], Math.fround(row[1] - row[0]));
  checkAll(Float32Array.from({ length: 16 }, (_, i) => row[i % 4]), 4, 4);
});

test('rectangular layouts include every boundary block in x-fastest order', () => {
  for (const [width, height] of [[4, 9], [11, 4], [5, 8], [12, 7]]) {
    const samples = Float32Array.from({ length: width * height }, (_, i) =>
      Math.fround(Math.sin(i * 17.1) * 9999));
    samples[0] = -12000;
    samples[samples.length - 1] = 10000;
    checkAll(samples, width, height);
  }
});

test('maximum dimensions have the explicit approximately 24 MiB output budget', () => {
  const samples = new Float32Array(1025 * 1025);
  samples[samples.length - 1] = 10000;
  const result = buildPointTraceSummary(samples, 1025, 1025);
  assert.equal(result.byteLength, 25_067_616);
  assert.deepEqual(words(result.subarray(0, 6)), words(oracle(samples, 1025, 0, 0)));
  assert.deepEqual(words(result.subarray(-6)), words(oracle(samples, 1025, 1021, 1021)));
});

test('rejects invalid sample types, dimensions, lengths, and elevations', () => {
  for (const samples of [null, [], new Float64Array(16), new Uint32Array(16), {}]) {
    assert.throws(() => buildPointTraceSummary(samples, 4, 4), TypeError);
  }
  for (const value of [3, 1026, 4.5, NaN, Infinity, -Infinity, '4', undefined]) {
    assert.throws(() => buildPointTraceSummary(new Float32Array(16), value, 4), RangeError);
    assert.throws(() => buildPointTraceSummary(new Float32Array(16), 4, value), RangeError);
  }
  for (const length of [0, 15, 17]) {
    assert.throws(() => buildPointTraceSummary(new Float32Array(length), 4, 4), RangeError);
  }
  for (const value of [NaN, Infinity, -Infinity, -12001, 10001]) {
    const samples = new Float32Array(16);
    samples[15] = value;
    const before = words(samples);
    assert.throws(() => buildPointTraceSummary(samples, 4, 4), RangeError);
    assert.deepEqual(words(samples), before);
  }
});

test('input subviews are not mutated and each output owns independent storage', () => {
  const backing = Float32Array.from({ length: 24 }, (_, i) => i % 2 ? -0 : i);
  const samples = backing.subarray(4, 20);
  const before = words(backing);
  const first = buildPointTraceSummary(samples, 4, 4);
  const second = buildPointTraceSummary(samples, 4, 4);
  assert.deepEqual(words(backing), before);
  assert.notEqual(first.buffer, backing.buffer);
  assert.notEqual(first.buffer, second.buffer);
  const secondBefore = words(second);
  first.fill(42);
  assert.deepEqual(words(second), secondBefore);
  assert.deepEqual(words(backing), before);
  samples.fill(-12000);
  assert.deepEqual(words(second), secondBefore);
});
