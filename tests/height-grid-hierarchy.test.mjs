import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeightGridHierarchy as create } from '../tools/height-grid-hierarchy.mjs';

test('odd grids, every source-support rectangle and hierarchical full coverage match dense extrema', () => {
  for (const [width, height] of [[2, 3], [9, 7], [17, 13]]) for (const blockSize of [1, 2, 8]) {
    const samples = Float32Array.from({ length: width * height }, (_, i) => (i * 13 % 43) - 21);
    const tree = create(samples, { width, height, blockSize });
    for (let y0 = 0; y0 < height; y0++) for (let x0 = 0; x0 < width; x0++) {
      for (const [x1, y1] of [[x0, y0], [width - 1, height - 1], [Math.min(x0 + 2.5, width - 1), Math.min(y0 + 1.25, height - 1)]]) {
        const values = [];
        for (let y = y0; y <= Math.min(height - 1, Math.floor(y1) + 1); y++)
          for (let x = x0; x <= Math.min(width - 1, Math.floor(x1) + 1); x++) values.push(samples[y * width + x]);
        const result = tree.range({ x0, x1, y0, y1, maxWork: 1_000_000 });
        assert.equal(result.minimum, Math.min(...values)); assert.equal(result.maximum, Math.max(...values));
      }
    }
    const full = tree.range({ x0: 0, x1: width - 1, y0: 0, y1: height - 1 });
    assert.equal(full.visitedNodes, 1); assert.equal(full.sampleReads, 0);
    assert.equal(full.mappingCertificate, false); assert.equal(full.portableWgslCertificate, false);
  }
});

test('periodic seams, pole support, large wrap offsets and mixed coordinates enclose sampled values', () => {
  const width = 8, height = 4, samples = Float32Array.from({ length: width * height }, (_, i) => i - 16);
  const tree = create(samples, { width, height, periodicX: true, poles: [-40, 50], blockSize: 2 });
  for (const [x0, x1, y0, y1] of [[-.5, .5, -.5, 0], [7.5, 8.5, 2.5, 3.5], [-100.5, -97.2, .2, 2], [-10, 30, -.5, 3.5]]) {
    const range = tree.range({ x0, x1, y0, y1 });
    for (let i = 0; i <= 20; i++) for (let j = 0; j <= 20; j++) {
      const value = tree.sample(x0 + (x1 - x0) * i / 20, y0 + (y1 - y0) * j / 20);
      assert.ok(value >= range.minimum && value <= range.maximum);
    }
  }
  assert.equal(tree.sample(0, -.5), -40); assert.equal(tree.sample(0, 3.5), 50);
  assert.equal(tree.range({ x0: 0, x1: 2, y0: -1, y1: 1 }), null);
});

test('snapshot ownership, work-budget fallback and unsupported point support remain explicit', () => {
  const data = Float32Array.from({ length: 81 }, (_, i) => i - 40), poles = [-50, 60];
  const tree = create(data, { width: 9, height: 9, blockSize: 2, periodicX: true, poles });
  data.fill(10000); poles[0] = -10000;
  assert.equal(tree.stats.minimum, -50); assert.equal(tree.sample(0, 0), -40);
  const result = tree.range({ x0: 1, x1: 3, y0: 1, y1: 3, maxWork: 1 });
  assert.equal(result.scope, 'global-budget-fallback'); assert.equal(result.minimum, -50); assert.equal(result.maximum, 60);
  assert.ok(result.visitedNodes + result.sampleReads <= 1);
  const point = create(new Float32Array(9), { width: 3, height: 3 });
  assert.equal(point.range({ x0: 0, x1: 1, y0: 0, y1: 1, paddingCells: .5 }), null);
  assert.equal(point.sample(-.1, 1), null);
  assert.ok(Object.isFrozen(tree)); assert.ok(Object.isFrozen(tree.stats));
});

test('malformed sources, numeric domains and work budgets reject', () => {
  for (const options of [{ width: 2, height: 2, blockSize: 3 }, { width: 1, height: 4 },
    { width: 2, height: 2, poles: [0, 0] }, { width: 2, height: 2, periodicX: true, poles: new Array(2) },
    { width: 2, height: 2, periodicX: true, poles: [1 / 3, 0] }]) {
    assert.throws(() => create(new Float32Array(4), options));
  }
  assert.throws(() => create(new Float32Array([0, NaN, 0, 0]), { width: 2, height: 2 }));
  const tree = create(new Float32Array(4), { width: 2, height: 2 });
  for (const rect of [{ x0: NaN, x1: 1, y0: 0, y1: 1 }, { x0: 1, x1: 0, y0: 0, y1: 1 },
    { x0: 0, x1: 1, y0: 0, y1: 1, maxWork: 0 }]) assert.throws(() => tree.range(rect));
});

test('exact source extrema are distinguished from rounded F64 interpolation bounds', () => {
  const value = Math.fround(.1), tree = create(new Float32Array(4).fill(value), { width: 2, height: 2 });
  const range = tree.range({ x0: 0, x1: 1, y0: 0, y1: 1 });
  assert.equal(range.minimum, value); assert.equal(range.maximum, value);
  const sample = tree.sample(.0004, .0548);
  assert.ok(sample > range.maximum, 'reproduce outward F64 interpolation roundoff');
  assert.ok(sample >= range.sampleF64Bounds[0] && sample <= range.sampleF64Bounds[1]);
  assert.ok(Object.isFrozen(range.sampleF64Bounds));
});
