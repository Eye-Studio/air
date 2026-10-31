import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHeightRangePyramid } from '../engine/terrain/height-range-pyramid.mjs';
import { prepareHeightRangeQuery } from '../engine/terrain/height-range-query.mjs';

const rect = (minX, minY, maxX, maxY) => ({ minX, minY, maxX, maxY });
function originalNodes(nodes, width, bounds) {
  let min = Infinity, max = -Infinity;
  // Half-open bilinear CELL rectangles include their final NODE row/column.
  for (let y = bounds.minY; y <= bounds.maxY; y++) for (let x = bounds.minX; x <= bounds.maxX; x++) {
    min = Math.min(min, nodes[y * width + x]); max = Math.max(max, nodes[y * width + x]);
  }
  return { min, max };
}
function ancestorCoverage(bounds, width, height) {
  // Independent aligned-rectangle construction; no xor/bit-width calculation.
  let span = 1, level = 0;
  while (Math.floor(bounds.minX / span) !== Math.floor((bounds.maxX - 1) / span)
      || Math.floor(bounds.minY / span) !== Math.floor((bounds.maxY - 1) / span)) {
    span *= 2; level++;
  }
  const x = Math.floor(bounds.minX / span) * span, y = Math.floor(bounds.minY / span) * span;
  return { level, coveredCells: rect(x, y, Math.min(width - 1, x + span), Math.min(height - 1, y + span)) };
}
function verify(query, nodes, width, height, bounds) {
  const result = query.ancestor(bounds), coverage = ancestorCoverage(bounds, width, height);
  assert.equal(result.level, coverage.level);
  assert.deepEqual(result.coveredCells, coverage.coveredCells);
  assert.equal(result.visitedNodes, 1);
  assert.ok(result.coveredCells.minX <= bounds.minX && result.coveredCells.maxX >= bounds.maxX);
  assert.ok(result.coveredCells.minY <= bounds.minY && result.coveredCells.maxY >= bounds.maxY);
  const expected = originalNodes(nodes, width, result.coveredCells), exact = query(bounds);
  assert.ok(Object.is(result.min, expected.min)); assert.ok(Object.is(result.max, expected.max));
  assert.ok(result.min <= exact.min && result.max >= exact.max);
  assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.coveredCells));
  return result;
}

test('all small rectangles on odd/rectangular/thin grids match independent original-node ancestor oracle', () => {
  for (const [width, height] of [[2, 2], [3, 4], [4, 6], [6, 4], [8, 5], [2, 9], [9, 2]]) {
    const nodes = Float32Array.from({ length: width * height }, (_, i) =>
      Math.fround(((i * 137 + (i % width) * 71) % 20001) - 10000));
    const query = prepareHeightRangeQuery(buildHeightRangePyramid(nodes, width, height), width, height);
    assert.ok(Object.isFrozen(query)); assert.equal(typeof query.ancestor, 'function');
    for (let minY = 0; minY < height - 1; minY++) for (let maxY = minY + 1; maxY < height; maxY++) {
      for (let minX = 0; minX < width - 1; minX++) for (let maxX = minX + 1; maxX < width; maxX++) {
        verify(query, nodes, width, height, rect(minX, minY, maxX, maxY));
      }
    }
  }
});

test('power-of-two boundaries choose the smallest aligned ancestor, including clipped odd edges', () => {
  const width = 18, height = 10;
  const nodes = Float32Array.from({ length: width * height }, (_, i) => (i % 2 ? -1 : 1) * i);
  const query = prepareHeightRangeQuery(buildHeightRangePyramid(nodes, width, height), width, height);
  for (const [bounds, level] of [
    [rect(0, 0, 1, 1), 0], [rect(1, 0, 2, 1), 0], [rect(0, 0, 2, 1), 1],
    [rect(1, 0, 3, 1), 2], [rect(3, 0, 5, 1), 3], [rect(7, 0, 9, 1), 4],
    [rect(15, 0, 17, 1), 5], [rect(16, 8, 17, 9), 0], [rect(14, 6, 17, 9), 5],
    [rect(0, 0, 17, 9), 5], [rect(8, 8, 16, 9), 3],
  ]) assert.equal(verify(query, nodes, width, height, bounds).level, level);
  const thin = Float32Array.from({ length: 1025 * 2 }, (_, i) => (i % 1025) - 512);
  const largest = prepareHeightRangeQuery(buildHeightRangePyramid(thin, 1025, 2), 1025, 2);
  assert.equal(verify(largest, thin, 1025, 2, rect(511, 0, 513, 1)).level, 10);
  assert.equal(verify(largest, thin, 1025, 2, rect(1023, 0, 1024, 1)).level, 0);
});

test('signed zero and f32 subnormal extrema survive a single ancestor read exactly', () => {
  const tiny = 2 ** -149, width = 4, height = 3;
  for (const pattern of [[-0], [0], [-0, 0], [-tiny, tiny, -0, 0]]) {
    const nodes = Float32Array.from({ length: width * height }, (_, i) => pattern[i % pattern.length]);
    const query = prepareHeightRangeQuery(buildHeightRangePyramid(nodes, width, height), width, height);
    for (let x = 0; x < width - 1; x++) verify(query, nodes, width, height, rect(x, 0, x + 1, 1));
    verify(query, nodes, width, height, rect(0, 0, 3, 2));
    verify(query, nodes, width, height, rect(1, 0, 3, 2));
  }
});

test('ancestor uses the same strict bounds validation as exact DFS, without invoking getters', () => {
  const query = prepareHeightRangeQuery(buildHeightRangePyramid(new Float32Array(20), 5, 4), 5, 4);
  const valid = rect(0, 0, 4, 3);
  const invalid = [null, undefined, [], {}, Object.create(valid),
    rect(-1, 0, 1, 1), rect(0, -1, 1, 1), rect(0, 0, 5, 1), rect(0, 0, 1, 4),
    rect(1, 0, 1, 1), rect(0, 2, 1, 1), rect(0.5, 0, 1, 1),
    { ...valid, minX: NaN }, { ...valid, maxY: Infinity }, { ...valid, maxX: '4' },
    { ...valid, minY: undefined }];
  let reads = 0;
  const getter = { ...valid };
  Object.defineProperty(getter, 'minX', { get() { reads++; return 0; } }); invalid.push(getter);
  for (const bounds of invalid) {
    let expected;
    try { query(bounds); assert.fail('Invalid exact query accepted'); } catch (error) { expected = error.constructor; }
    assert.throws(() => query.ancestor(bounds), expected);
  }
  assert.equal(reads, 0);
});

test('prepared private data and metadata outlive caller mutation; results and callable facade are frozen', () => {
  const width = 6, height = 4;
  const nodes = Float32Array.from({ length: width * height }, (_, i) => i - 12), snapshot = nodes.slice();
  const original = buildHeightRangePyramid(nodes, width, height);
  const editable = { values: original.values.slice(), levels: original.levels.map(level => ({ ...level })) };
  const query = prepareHeightRangeQuery(editable, width, height);
  const bounds = rect(1, 0, 5, 3), before = verify(query, snapshot, width, height, bounds);
  nodes.fill(9999); editable.values.fill(NaN);
  for (const level of editable.levels) Object.assign(level, { width: 0, height: 0, cellSpan: 0, offsetFloats: -1 });
  editable.levels.length = 0; editable.values = new Float32Array();
  assert.deepEqual(verify(query, snapshot, width, height, bounds), before);
  bounds.minX = 0; bounds.maxX = 1;
  assert.deepEqual(before.coveredCells, ancestorCoverage(rect(1, 0, 5, 3), width, height).coveredCells);
  assert.throws(() => { before.min = 0; }, TypeError);
  assert.throws(() => { before.coveredCells.maxX = 0; }, TypeError);
  assert.throws(() => { query.ancestor = () => null; }, TypeError);
  assert.throws(() => { delete query.ancestor; }, TypeError);
});
