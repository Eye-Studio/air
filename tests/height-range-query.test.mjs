import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHeightRangePyramid } from '../engine/terrain/height-range-pyramid.mjs';
import { prepareHeightRangeQuery, queryHeightRange } from '../engine/terrain/height-range-query.mjs';

function oracle(nodes, width, bounds) {
  let min = Infinity, max = -Infinity;
  // A cell rectangle [min,max) includes node indices through max, inclusive.
  for (let y = bounds.minY; y <= bounds.maxY; y++) for (let x = bounds.minX; x <= bounds.maxX; x++) {
    min = Math.min(min, nodes[y * width + x]); max = Math.max(max, nodes[y * width + x]);
  }
  return { min, max };
}
function check(query, nodes, width, bounds) {
  const actual = query(bounds), expected = oracle(nodes, width, bounds);
  assert.ok(Object.is(actual.min, expected.min)); assert.ok(Object.is(actual.max, expected.max));
  assert.ok(Object.isFrozen(actual)); assert.ok(Number.isInteger(actual.visitedNodes) && actual.visitedNodes > 0);
  return actual;
}
const rect = (minX, minY, maxX, maxY) => ({ minX, minY, maxX, maxY });
function random(seed) { return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; }; }
function editable(pyramid) { return { values: pyramid.values.slice(), levels: pyramid.levels.map(level => ({ ...level })) }; }

test('half-open cell rectangles match independent original-node oracle across random odd rectangles and thin domains', () => {
  const rng = random(73419);
  for (const [width, height] of [[2, 2], [2, 19], [24, 2], [4, 6], [8, 10], [17, 12], [33, 35]]) {
    const nodes = Float32Array.from({ length: width * height }, () => (rng() % 22001) - 12000);
    const pyramid = buildHeightRangePyramid(nodes, width, height), query = prepareHeightRangeQuery(pyramid, width, height);
    assert.ok(Object.isFrozen(query));
    assert.equal(check(query, nodes, width, rect(0, 0, width - 1, height - 1)).visitedNodes, 1);
    for (let y = 0; y < height - 1; y++) check(query, nodes, width, rect(0, y, width - 1, y + 1));
    for (let x = 0; x < width - 1; x++) check(query, nodes, width, rect(x, 0, x + 1, height - 1));
    for (let i = 0; i < 200; i++) {
      const x = rng() % (width - 1), y = rng() % (height - 1);
      const bounds = rect(x, y, x + 1 + rng() % (width - 1 - x), y + 1 + rng() % (height - 1 - y));
      const actual = check(query, nodes, width, bounds);
      if (i === 0) assert.deepEqual(queryHeightRange(pyramid, width, height, bounds), actual);
    }
  }
});

test('signed zeros, subnormals, alternating limits and steep/ridge fields retain exact extrema', () => {
  for (const sample of [() => 0, () => -0, i => i % 2 ? -0 : 0,
    i => [2 ** -149, -(2 ** -149), 0, -0][i % 4], i => i % 2 ? -12000 : 10000,
    i => 10000 * Math.exp(-((i % 8 - 4) ** 2)) - Math.floor(i / 8) * 100]) {
    const nodes = Float32Array.from({ length: 8 * 6 }, (_, i) => sample(i));
    const query = prepareHeightRangeQuery(buildHeightRangePyramid(nodes, 8, 6), 8, 6);
    for (let minY = 0; minY < 5; minY++) for (let minX = 0; minX < 7; minX++) {
      for (let maxY = minY + 1; maxY <= 5; maxY++) for (let maxX = minX + 1; maxX <= 7; maxX++) {
        check(query, nodes, 8, rect(minX, minY, maxX, maxY));
      }
    }
  }
});

test('visitedNodes distinguishes top coverage, partial descent and shared-edge exclusion', () => {
  const nodes = Float32Array.from({ length: 25 }, (_, i) => i);
  const query = prepareHeightRangeQuery(buildHeightRangePyramid(nodes, 5, 5), 5, 5);
  assert.equal(query(rect(0, 0, 4, 4)).visitedNodes, 1);
  assert.equal(query(rect(0, 0, 2, 2)).visitedNodes, 2);
  assert.equal(query(rect(0, 0, 1, 1)).visitedNodes, 3);
  assert.equal(query(rect(1, 1, 3, 3)).visitedNodes, 9);
  assert.deepEqual(query(rect(0, 0, 1, 1)), { min: 0, max: 6, visitedNodes: 3 });
});

test('prepared closure owns values and descriptor snapshots, including input subviews', () => {
  const nodes = Float32Array.from({ length: 48 }, (_, i) => i - 24);
  const built = buildHeightRangePyramid(nodes, 6, 8), padding = new Float32Array(built.values.length + 8);
  padding.set(built.values, 4);
  const input = { values: padding.subarray(4, 4 + built.values.length), levels: built.levels.map(level => ({ ...level })) };
  const before = new Uint32Array(padding.buffer).slice();
  const query = prepareHeightRangeQuery(input, 6, 8), bounds = rect(1, 2, 5, 7), expected = query(bounds);
  assert.deepEqual(new Uint32Array(padding.buffer), before);
  input.values.fill(NaN); input.values = new Float32Array(0);
  input.levels.forEach(level => { level.width = 999; level.offsetFloats = -1; }); input.levels.length = 0;
  assert.deepEqual(query(bounds), expected);
  assert.deepEqual(prepareHeightRangeQuery(built, 6, 8)(bounds), expected);
});

test('rejects malformed dimensions, descriptor shapes, offsets, extents and poisoned ranges', () => {
  const nodes = new Float32Array(6 * 8).fill(100), built = buildHeightRangePyramid(nodes, 6, 8);
  for (const value of [undefined, null, '6', 1, 1026, 6.5, NaN, Infinity]) {
    assert.throws(() => prepareHeightRangeQuery(built, value, 8));
    assert.throws(() => prepareHeightRangeQuery(built, 6, value));
  }
  for (const input of [null, {}, { values: [], levels: built.levels }, { values: new Float64Array(built.values), levels: built.levels }]) {
    assert.throws(() => prepareHeightRangeQuery(input, 6, 8));
  }
  const poisons = [p => { p.levels.pop(); }, p => { p.levels.push({ ...p.levels.at(-1) }); },
    p => { delete p.levels[0]; }, p => { p.levels[0].extra = 1; }, p => { delete p.levels[0].height; },
    p => { p.levels[0].width++; }, p => { p.levels[1].height++; }, p => { p.levels[1].cellSpan++; },
    p => { p.levels[1].offsetFloats++; }, p => { p.values = p.values.subarray(0, p.values.length - 1); },
    p => { p.values[0] = NaN; }, p => { p.values[1] = Infinity; }, p => { p.values[0] = -12001; },
    p => { p.values[1] = 10001; }, p => { p.values[0] = 101; },
    p => { p.values[p.levels.at(-1).offsetFloats] = 99; },
    p => { p.values[0] = 99; },
    p => { Object.defineProperty(p.levels[0], 'width', { get() { assert.fail('accessor executed'); } }); }];
  for (const poison of poisons) {
    const p = editable(built); poison(p);
    assert.throws(() => prepareHeightRangeQuery(p, 6, 8));
  }
  const zero = editable(buildHeightRangePyramid(new Float32Array(25).fill(-0), 5, 5));
  zero.values[zero.levels.at(-1).offsetFloats] = 0;
  assert.throws(() => prepareHeightRangeQuery(zero, 5, 5), /Invalid height range|Inconsistent parent/);
});

test('bounds must be own finite integer, nonempty half-open cell indices', () => {
  const p = buildHeightRangePyramid(new Float32Array(48), 6, 8), query = prepareHeightRangeQuery(p, 6, 8);
  for (const bounds of [null, {}, Object.create(rect(0, 0, 1, 1)), rect(-1, 0, 1, 1), rect(0, -1, 1, 1),
    rect(0, 0, 6, 1), rect(0, 0, 1, 8), rect(1, 0, 1, 1), rect(0, 2, 1, 1),
    rect(0, 0, 1.5, 1), rect(NaN, 0, 1, 1), rect(0, 0, Infinity, 1), rect('0', 0, 1, 1)]) {
    assert.throws(() => query(bounds));
  }
});

test('maximum hierarchy snapshot validates and answers boundary queries within the fixed values budget', () => {
  const nodes = new Float32Array(1025 * 1025).fill(100);
  nodes[0] = -12000; nodes[nodes.length - 1] = 10000;
  const p = buildHeightRangePyramid(nodes, 1025, 1025);
  assert.equal(p.values.byteLength, 11_184_808);
  const query = prepareHeightRangeQuery(p, 1025, 1025);
  assert.deepEqual(query(rect(0, 0, 1024, 1024)), { min: -12000, max: 10000, visitedNodes: 1 });
  assert.deepEqual(query(rect(1023, 1023, 1024, 1024)), { min: 100, max: 10000, visitedNodes: 11 });
  assert.deepEqual(query(rect(0, 0, 1, 1)), { min: -12000, max: 100, visitedNodes: 11 });
});
