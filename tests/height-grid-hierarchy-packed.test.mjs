import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeightGridHierarchy as create } from '../tools/height-grid-hierarchy.mjs';

function verifyPacked(tree, samples, width, height, blockSize) {
  const packed = tree.exportPacked();
  assert.deepEqual(Object.keys(packed).sort(), ['blockSize', 'levels', 'nodes', 'sourceHeight', 'sourceWidth']);
  assert.ok(Object.isFrozen(packed));
  assert.ok(Object.isFrozen(packed.levels));
  assert.ok(packed.nodes instanceof Float32Array);
  assert.equal(packed.sourceWidth, width);
  assert.equal(packed.sourceHeight, height);
  assert.equal(packed.blockSize, blockSize);
  assert.equal(packed.levels.length, tree.stats.levels);
  assert.equal(packed.nodes.length, tree.stats.nodes * 2);
  assert.equal(packed.nodes.byteLength, tree.stats.indexBytes);
  let offset = 0, size = blockSize;
  for (const level of packed.levels) {
    const levelWidth = Math.ceil(width / size), levelHeight = Math.ceil(height / size);
    assert.ok(Object.isFrozen(level));
    assert.deepEqual(level, { width: levelWidth, height: levelHeight, size, offset });
    for (let ny = 0; ny < levelHeight; ny++) for (let nx = 0; nx < levelWidth; nx++) {
      let minimum = Infinity, maximum = -Infinity;
      for (let y = ny * size; y < Math.min(height, (ny + 1) * size); y++) {
        for (let x = nx * size; x < Math.min(width, (nx + 1) * size); x++) {
          const value = samples[y * width + x];
          minimum = Math.min(minimum, value);
          maximum = Math.max(maximum, value);
        }
      }
      const at = offset + (ny * levelWidth + nx) * 2;
      assert.equal(packed.nodes[at], minimum, `minimum at size=${size}, x=${nx}, y=${ny}`);
      assert.equal(packed.nodes[at + 1], maximum, `maximum at size=${size}, x=${nx}, y=${ny}`);
    }
    offset += levelWidth * levelHeight * 2;
    size *= 2;
  }
  assert.equal(offset, packed.nodes.length);
  assert.equal(packed.levels.at(-1).width, 1);
  assert.equal(packed.levels.at(-1).height, 1);
  return packed;
}

test('packed even/odd and rectangular grids match brute force at every node and level', () => {
  for (const [width, height] of [[2, 2], [16, 8], [17, 13], [2, 35], [35, 2], [33, 34]]) {
    for (const blockSize of [1, 2, 4, 8, 16, 32]) {
      const samples = Float32Array.from({ length: width * height }, (_, i) =>
        ((i * 7919 + Math.floor(i / width) * 101) % 2003 - 1001) / 7);
      const tree = create(samples, { width, height, blockSize });
      verifyPacked(tree, samples, width, height, blockSize);
    }
  }
});

test('packed layout is row-major interleaved min/max with offsets measured in floats', () => {
  const tree = create(new Float32Array([
    9, 2, 7, 4, 50,
    1, 8, 3, 6, -5,
    20, 21, -30, -31, 40,
  ]), { width: 5, height: 3, blockSize: 2 });
  const packed = tree.exportPacked();
  assert.deepEqual(packed.levels, [
    { width: 3, height: 2, size: 2, offset: 0 },
    { width: 2, height: 1, size: 4, offset: 12 },
    { width: 1, height: 1, size: 8, offset: 16 },
  ]);
  assert.deepEqual([...packed.nodes], [
    1, 9, 3, 7, -5, 50, 20, 21, -31, -30, 40, 40,
    -31, 21, -5, 50,
    -31, 50,
  ]);
});

test('exports own fresh buffers and frozen metadata without exposing source or query state', () => {
  const width = 9, height = 7, blockSize = 2;
  const samples = Float32Array.from({ length: width * height }, (_, i) => (i * 17 % 67) / 8 - 4);
  const original = samples.slice(), poles = [-100, 200];
  const tree = create(samples, { width, height, blockSize, periodicX: true, poles });
  const rects = [
    { x0: 0, x1: 8, y0: 0, y1: 6 },
    { x0: 1.25, x1: 3.5, y0: 2.25, y1: 4.5 },
    { x0: -1, x1: 1, y0: -.5, y1: 1 },
    { x0: 1, x1: 3, y0: 1, y1: 3, maxWork: 1 },
  ];
  const ranges = rects.map(rect => tree.range(rect));
  const points = [[0, 0], [2.25, 3.75], [-.5, -.25], [8.5, 6.25]];
  const values = points.map(([x, y]) => tree.sample(x, y));
  const first = verifyPacked(tree, original, width, height, blockSize);
  const second = tree.exportPacked(), expected = second.nodes.slice();
  assert.notStrictEqual(first, second);
  assert.notStrictEqual(first.levels, second.levels);
  assert.notStrictEqual(first.levels[0], second.levels[0]);
  assert.notStrictEqual(first.nodes, second.nodes);
  assert.notStrictEqual(first.nodes.buffer, second.nodes.buffer);
  assert.notStrictEqual(first.nodes.buffer, samples.buffer);
  assert.throws(() => { first.sourceWidth = 1; }, TypeError);
  assert.throws(() => { first.nodes = new Float32Array(); }, TypeError);
  assert.throws(() => { first.levels.push({}); }, TypeError);
  assert.throws(() => { first.levels[0].offset = 100; }, TypeError);
  first.nodes.fill(NaN);
  new Float32Array(first.nodes.buffer).fill(Infinity);
  samples.fill(-9999);
  poles.fill(9999);
  assert.deepEqual(second.nodes, expected);
  second.nodes.fill(-Infinity);
  const third = verifyPacked(tree, original, width, height, blockSize);
  assert.deepEqual(third.nodes, expected);
  assert.notStrictEqual(third.nodes.buffer, first.nodes.buffer);
  assert.notStrictEqual(third.nodes.buffer, second.nodes.buffer);
  assert.deepEqual(rects.map(rect => tree.range(rect)), ranges);
  assert.deepEqual(points.map(([x, y]) => tree.sample(x, y)), values);
  assert.equal(tree.stats.minimum, -100);
  assert.equal(tree.stats.maximum, 200);
  assert.ok(third.nodes.every(value => value > -100 && value < 200), 'raw nodes exclude pole values and query guards');
});
