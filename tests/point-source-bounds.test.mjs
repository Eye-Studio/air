import test from 'node:test';
import assert from 'node:assert/strict';
import { preparePointSourceBounds } from '../engine/terrain/point-source-bounds.mjs';

function brute(samples, width, { x0, y0, x1, y1 }) {
  const result = { height: [Infinity, -Infinity], dx: [Infinity, -Infinity], dy: [Infinity, -Infinity] };
  const add = (key, values) => {
    for (const value of values) {
      result[key][0] = Math.min(result[key][0], value);
      result[key][1] = Math.max(result[key][1], value);
    }
  };
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * width + x;
      const a = samples[i], b = samples[i + 1], c = samples[i + width], d = samples[i + width + 1];
      add('height', [a, b, c, d]);
      add('dx', [b - a, d - c]);
      add('dy', [c - a, d - b]);
    }
  }
  return result;
}

function encloses(actual, expected) {
  for (const key of ['height', 'dx', 'dy']) {
    assert.ok(actual[key][0] <= expected[key][0], `${key} lower`);
    assert.ok(actual[key][1] >= expected[key][1], `${key} upper`);
  }
}

test('randomized independent cell/whole-block extrema and bilinear signed slopes', () => {
  let seed = 0x719ab;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let trial = 0; trial < 45; trial++) {
    const width = 3 + Math.floor(random() * 35), height = 3 + Math.floor(random() * 29);
    const blockSize = 1 + Math.floor(random() * 12);
    const samples = Float32Array.from({ length: width * height }, () => random() * 22000 - 12000);
    const owner = preparePointSourceBounds(samples, width, height, { blockSize });
    assert.equal(owner.byteLength, Math.ceil((width - 1) / blockSize) * Math.ceil((height - 1) / blockSize) * 48);
    for (let q = 0; q < 35; q++) {
      const x0 = Math.floor(random() * (width - 1)), y0 = Math.floor(random() * (height - 1));
      const x1 = x0 + 1 + Math.floor(random() * (width - 1 - x0));
      const y1 = y0 + 1 + Math.floor(random() * (height - 1 - y0));
      const actual = owner.query({ x0, y0, x1, y1 });
      encloses(actual, brute(samples, width, { x0, y0, x1, y1 }));
      const expanded = {
        x0: Math.floor(x0 / blockSize) * blockSize,
        y0: Math.floor(y0 / blockSize) * blockSize,
        x1: Math.min(Math.ceil(x1 / blockSize) * blockSize, width - 1),
        y1: Math.min(Math.ceil(y1 / blockSize) * blockSize, height - 1),
      };
      const whole = brute(samples, width, expanded);
      encloses(actual, whole);
      assert.deepEqual(actual.height, whole.height);
      for (const key of ['dx', 'dy']) {
        assert.ok(actual[key][0] < whole[key][0]);
        assert.ok(actual[key][1] > whole[key][1]);
      }
      assert.equal(actual.visitedBlocks,
        (Math.floor((x1 - 1) / blockSize) - Math.floor(x0 / blockSize) + 1)
        * (Math.floor((y1 - 1) / blockSize) - Math.floor(y0 / blockSize) + 1));
      const i = y0 * width + x0, u = random(), v = random();
      const a = samples[i], b = samples[i + 1], c = samples[i + width], d = samples[i + width + 1];
      const point = {
        height: (1 - v) * ((1 - u) * a + u * b) + v * ((1 - u) * c + u * d),
        dx: (1 - v) * (b - a) + v * (d - c),
        dy: (1 - u) * (c - a) + u * (d - b),
      };
      for (const key of ['height', 'dx', 'dy']) {
        assert.ok(point[key] >= actual[key][0] && point[key] <= actual[key][1]);
      }
    }
  }
});

test('half-open boundaries, partial last blocks, negative heights and both edges', () => {
  const width = 6, height = 4;
  const samples = Float32Array.from({ length: width * height }, (_, i) => -1000 + i * i - 31 * (i % width));
  const owner = preparePointSourceBounds(samples, width, height, { blockSize: 2 });
  assert.equal(owner.query({ x0: 0, y0: 0, x1: 2, y1: 2 }).visitedBlocks, 1);
  assert.equal(owner.query({ x0: 1, y0: 1, x1: 3, y1: 3 }).visitedBlocks, 4);
  const last = owner.query({ x0: 4, y0: 2, x1: 5, y1: 3 });
  assert.equal(last.visitedBlocks, 1);
  encloses(last, brute(samples, width, { x0: 4, y0: 2, x1: 5, y1: 3 }));
  assert.ok(last.height[1] < 0);
  const saddle = preparePointSourceBounds(new Float32Array([0, 10, 0, -20, -5, 0, 0, 0, 0]), 3, 3, { blockSize: 1 });
  const bounds = saddle.query({ x0: 0, y0: 0, x1: 1, y1: 1 });
  assert.ok(bounds.dx[0] < 10 && bounds.dx[1] > 15);
  assert.ok(bounds.dy[0] < -20 && bounds.dy[1] > -15);
});

test('Float64 subtraction widening covers lost tiny Float32 terms and zero', () => {
  const tiny = 2 ** -149;
  const owner = preparePointSourceBounds(new Float32Array([tiny, 1, 0, tiny, 1, 0, 0, 0, 0]), 3, 3, { blockSize: 1 });
  const bounds = owner.query({ x0: 0, y0: 0, x1: 1, y1: 1 });
  assert.ok(bounds.dx[0] < 1 && bounds.dx[1] > 1);
  assert.deepEqual(bounds.dy, [-Number.MIN_VALUE, Number.MIN_VALUE]);
});

test('owner and metadata survive caller mutation and result mutation', () => {
  const samples = new Float32Array(9).fill(-12000);
  samples[8] = 10000;
  const owner = preparePointSourceBounds(samples, 3, 3);
  const rect = { x0: 0, y0: 0, x1: 2, y1: 2 };
  const before = owner.query(rect);
  samples.fill(NaN);
  assert.deepEqual(owner.query(rect), before);
  owner.query(rect).height.fill(Infinity);
  assert.deepEqual(owner.query(rect), before);
  assert.ok(Object.isFrozen(owner));
  assert.throws(() => { owner.width = 99; }, TypeError);
  assert.deepEqual(Object.keys(owner).sort(), ['blockSize', 'byteLength', 'height', 'query', 'width']);
  assert.deepEqual(before.height, [-12000, 10000]);
});

test('malformed source, dimensions, options, budgets and rectangles fail closed', () => {
  const samples = new Float32Array(9);
  for (const source of [null, [], new Float64Array(9), new Uint32Array(9)]) {
    assert.throws(() => preparePointSourceBounds(source, 3, 3), TypeError);
  }
  if (typeof SharedArrayBuffer !== 'undefined') {
    assert.throws(() => preparePointSourceBounds(new Float32Array(new SharedArrayBuffer(36)), 3, 3), TypeError);
  }
  for (const dimensions of [[2, 3], [3, 2], [1026, 3], [3, 1026], [3.5, 3], [NaN, 3], [3, Infinity], ['3', 3], [4, 3]]) {
    assert.throws(() => preparePointSourceBounds(samples, ...dimensions), RangeError);
  }
  for (const value of [NaN, Infinity, -Infinity, -12001, 10001]) {
    const bad = samples.slice();
    bad[8] = value;
    assert.throws(() => preparePointSourceBounds(bad, 3, 3), RangeError);
  }
  for (const blockSize of [0, -1, 1.5, NaN, Infinity, '8', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => preparePointSourceBounds(samples, 3, 3, { blockSize }), RangeError);
  }
  for (const maxBytes of [-1, 47, NaN, Infinity, 48.5, '48', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => preparePointSourceBounds(samples, 3, 3, { maxBytes }), RangeError);
  }
  assert.throws(() => preparePointSourceBounds(samples, 3, 3, null), TypeError);
  const owner = preparePointSourceBounds(samples, 3, 3, { maxBytes: 48 });
  assert.equal(owner.byteLength, 48);
  for (const rect of [null, undefined, {}, { x0: 0, y0: 0, x1: 0, y1: 1 },
    { x0: 1, y0: 0, x1: 0, y1: 1 }, { x0: -1, y0: 0, x1: 1, y1: 1 },
    { x0: 0, y0: -1, x1: 1, y1: 1 }, { x0: 0, y0: 0, x1: 3, y1: 1 },
    { x0: 0, y0: 0, x1: 1, y1: 3 }, { x0: 0, y0: 0, x1: 1, y1: 0 },
    { x0: 0.5, y0: 0, x1: 1, y1: 1 }, { x0: 0, y0: 0, x1: NaN, y1: 1 },
    { x0: 0, y0: 0, x1: 1, y1: Infinity }]) {
    assert.throws(() => owner.query(rect));
  }
});

test('maximum dimensions, default budget and exact pre-allocation metadata budgets', () => {
  const samples = new Float32Array(1025 * 1025);
  const owner = preparePointSourceBounds(samples, 1025, 1025);
  assert.equal(owner.byteLength, 128 * 128 * 48);
  assert.equal(owner.query({ x0: 1023, y0: 1023, x1: 1024, y1: 1024 }).visitedBlocks, 1);
  assert.throws(() => preparePointSourceBounds(samples, 1025, 1025, { blockSize: 1 }), /maxBytes/);
  assert.throws(() => preparePointSourceBounds(samples, 1025, 1025, { maxBytes: owner.byteLength - 1 }), /maxBytes/);
  assert.equal(preparePointSourceBounds(samples, 1025, 1025, { maxBytes: owner.byteLength }).byteLength, owner.byteLength);
});
