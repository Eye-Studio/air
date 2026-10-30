import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHeightRangePyramid } from '../engine/terrain/height-range-pyramid.mjs';

const bits = array => Array.from(new Uint32Array(array.buffer, array.byteOffset, array.length));

// Independent oracle scans original nodes, never child ranges. Bilinear cells
// attain both extrema at corners; each coarser block is the union of its cells.
function brute(samples, width, height, x, y, span) {
  const x0 = x * span, y0 = y * span;
  const x1 = Math.min(width - 1, (x + 1) * span), y1 = Math.min(height - 1, (y + 1) * span);
  let low = Infinity, high = -Infinity;
  for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
    low = Math.min(low, samples[yy * width + xx]);
    high = Math.max(high, samples[yy * width + xx]);
  }
  return new Float32Array([low, high]);
}

function checkAll(samples, width, height) {
  const before = bits(samples), result = buildHeightRangePyramid(samples, width, height);
  assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.levels));
  let offset = 0;
  result.levels.forEach((level, i) => {
    assert.ok(Object.isFrozen(level));
    assert.deepEqual(Object.keys(level).sort(), ['cellSpan', 'height', 'offsetFloats', 'width']);
    assert.equal(level.cellSpan, 2 ** i);
    assert.equal(level.width, Math.ceil((width - 1) / level.cellSpan));
    assert.equal(level.height, Math.ceil((height - 1) / level.cellSpan));
    assert.equal(level.offsetFloats, offset);
    for (let y = 0; y < level.height; y++) for (let x = 0; x < level.width; x++) {
      const at = offset + (y * level.width + x) * 2;
      assert.deepEqual(bits(result.values.subarray(at, at + 2)), bits(brute(samples, width, height, x, y, level.cellSpan)),
        `level ${i}, range ${x},${y}`);
    }
    offset += level.width * level.height * 2;
  });
  assert.equal(result.values.length, offset);
  assert.equal(result.levels.at(-1).width, 1); assert.equal(result.levels.at(-1).height, 1);
  assert.deepEqual(bits(samples), before);
  return result;
}

test('minimum grid has one cell and exact corner extrema including inclusive elevation limits', () => {
  const result = checkAll(new Float32Array([-12000, 2, 3, 10000]), 2, 2);
  assert.deepEqual(result.levels, [{ cellSpan: 1, width: 1, height: 1, offsetFloats: 0 }]);
  assert.deepEqual(Array.from(result.values), [-12000, 10000]);
});

test('all hierarchical ranges match brute-force nodes for odd rectangles and flat/steep/alternating/ridge fields', () => {
  for (const [width, height] of [[2, 13], [14, 2], [4, 6], [6, 10], [8, 5], [17, 12], [3, 3]]) {
    const fields = [
      () => 125,
      (x, y) => -12000 + 22000 * (x + y) / (width + height - 2),
      (x, y) => (x + y) % 2 ? -12000 : 10000,
      (x, y) => 5000 * Math.exp(-((x - (width - 1) / 2) ** 2)) + y * 7,
    ];
    for (const field of fields) {
      const samples = Float32Array.from({ length: width * height }, (_, i) => field(i % width, Math.floor(i / width)));
      checkAll(samples, width, height);
    }
  }
});

test('base ranges enclose bilinear interiors and extrema are attained at corner nodes', () => {
  const width = 6, height = 8;
  const samples = Float32Array.from({ length: width * height }, (_, i) => Math.sin(i * 19) * 9999);
  const { values } = checkAll(samples, width, height);
  for (let y = 0; y < height - 1; y++) for (let x = 0; x < width - 1; x++) {
    const at = (y * (width - 1) + x) * 2, node = y * width + x;
    const corners = [samples[node], samples[node + 1], samples[node + width], samples[node + width + 1]];
    assert.ok(corners.includes(values[at])); assert.ok(corners.includes(values[at + 1]));
    for (const u of [0, .125, .5, .875, 1]) for (const v of [0, .25, .75, 1]) {
      const value = ((1 - u) * corners[0] + u * corners[1]) * (1 - v)
        + ((1 - u) * corners[2] + u * corners[3]) * v;
      assert.ok(value >= values[at] && value <= values[at + 1]);
    }
  }
});

test('signed zero node bits and subnormal extrema survive every hierarchy level', () => {
  for (const zero of [0, -0]) {
    const result = checkAll(new Float32Array(6 * 8).fill(zero), 6, 8);
    assert.ok(bits(result.values).every(word => word === (Object.is(zero, -0) ? 0x80000000 : 0)));
  }
  checkAll(Float32Array.from({ length: 6 * 8 }, (_, i) => i % 3 ? -0 : 0), 6, 8);
  const palette = [-0, 0, 2 ** -149, -(2 ** -149), 2 ** -126, -(2 ** -126)];
  checkAll(Float32Array.from({ length: 8 * 10 }, (_, i) => palette[(i * 7) % palette.length]), 8, 10);
});

test('rejects poisoned types, dimensions, lengths, nonfinite values and out-of-domain heights', () => {
  for (const input of [null, [], {}, new Float64Array(4), new Uint32Array(4), new Int32Array(4)]) {
    assert.throws(() => buildHeightRangePyramid(input, 2, 2), TypeError);
  }
  for (const invalid of [undefined, null, '2', 1, 0, -1, 1026, 2.5, NaN, Infinity, -Infinity]) {
    assert.throws(() => buildHeightRangePyramid(new Float32Array(4), invalid, 2), RangeError);
    assert.throws(() => buildHeightRangePyramid(new Float32Array(4), 2, invalid), RangeError);
  }
  for (const length of [0, 3, 5]) assert.throws(() => buildHeightRangePyramid(new Float32Array(length), 2, 2), RangeError);
  for (const value of [NaN, Infinity, -Infinity, -12000.001, 10000.001]) {
    const samples = new Float32Array([0, 1, 2, value]), before = bits(samples);
    assert.throws(() => buildHeightRangePyramid(samples, 2, 2), RangeError);
    assert.deepEqual(bits(samples), before);
  }
});

test('subviews are read without mutation and outputs own independent storage and immutable descriptors', () => {
  const backing = Float32Array.from({ length: 50 }, (_, i) => i % 3 ? i : -0);
  const samples = backing.subarray(3, 45), before = bits(backing);
  const first = checkAll(samples, 6, 7), second = buildHeightRangePyramid(samples, 6, 7);
  assert.notEqual(first.values.buffer, backing.buffer); assert.notEqual(first.values.buffer, second.values.buffer);
  assert.equal(first.values.byteOffset, 0); assert.equal(first.values.buffer.byteLength, first.values.byteLength);
  const expected = bits(second.values);
  assert.throws(() => { first.levels[0].width = 42; }, TypeError);
  assert.throws(() => { first.levels.push({}); }, TypeError);
  first.values.fill(42);
  assert.deepEqual(bits(second.values), expected); assert.deepEqual(bits(backing), before);
  samples.fill(-12000);
  assert.deepEqual(bits(second.values), expected);
});

test('maximum node grid stays within the exact output budget and retains remote corner extrema', () => {
  const samples = new Float32Array(1025 * 1025).fill(12);
  samples[0] = -12000; samples[samples.length - 1] = 10000;
  const { values, levels } = buildHeightRangePyramid(samples, 1025, 1025);
  assert.equal(values.byteLength, 11_184_808);
  assert.equal(levels.length, 11);
  assert.deepEqual(levels.at(-1), { cellSpan: 1024, width: 1, height: 1, offsetFloats: values.length - 2 });
  assert.deepEqual(Array.from(values.subarray(-2)), [-12000, 10000]);
  assert.deepEqual(Array.from(values.subarray(0, 2)), [-12000, 12]);
  assert.deepEqual(Array.from(values.subarray(1024 * 1024 * 2 - 2, 1024 * 1024 * 2)), [12, 10000]);
});
