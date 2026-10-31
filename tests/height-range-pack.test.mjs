import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHeightRangePyramid } from '../engine/terrain/height-range-pyramid.mjs';
import { packHeightRangePyramids as pack } from '../engine/terrain/height-range-pack.mjs';

function entry(width, height, pattern = i => (i * 173 % 20001) - 10000) {
  const nodes = Float32Array.from({ length: width * height }, (_, i) => pattern(i));
  return { nodes, input: { pyramid: buildHeightRangePyramid(nodes, width, height), nodeWidth: width, nodeHeight: height } };
}
function brute(nodes, width, x0, y0, x1, y1) {
  let min = Infinity, max = -Infinity;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    min = Math.min(min, nodes[y * width + x]); max = Math.max(max, nodes[y * width + x]);
  }
  return [min, max];
}
function editable(input) {
  return { ...input, pyramid: { values: input.pyramid.values.slice(), levels: input.pyramid.levels.map(level => ({ ...level })) } };
}
test('two odd rectangular trees have absolute pair offsets and independent original-node ranges at every level', () => {
  const inputs = [entry(6, 4), entry(4, 8)], result = pack(inputs.map(item => item.input));
  assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.trees));
  assert.ok(result.ranges instanceof Float32Array); assert.ok(result.levels instanceof Uint32Array);
  let pairOffset = 0, recordOffset = 0;
  for (let treeIndex = 0; treeIndex < inputs.length; treeIndex++) {
    const { nodes, input } = inputs[treeIndex], tree = result.trees[treeIndex];
    assert.deepEqual(tree, { levelOffset: recordOffset, levelCount: input.pyramid.levels.length,
      cellWidth: input.nodeWidth - 1, cellHeight: input.nodeHeight - 1 });
    assert.ok(Object.isFrozen(tree));
    for (let level = 0; level < tree.levelCount; level++) {
      const span = 2 ** level, width = Math.ceil(tree.cellWidth / span), height = Math.ceil(tree.cellHeight / span);
      const at = (recordOffset + level) * 4;
      assert.deepEqual(Array.from(result.levels.subarray(at, at + 4)), [width, height, pairOffset, span]);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const expected = brute(nodes, input.nodeWidth, x * span, y * span,
          Math.min(tree.cellWidth, (x + 1) * span), Math.min(tree.cellHeight, (y + 1) * span));
        const offset = (pairOffset + y * width + x) * 2;
        assert.ok(Object.is(result.ranges[offset], expected[0]));
        assert.ok(Object.is(result.ranges[offset + 1], expected[1]));
      }
      pairOffset += width * height;
    }
    recordOffset += tree.levelCount;
  }
  assert.equal(result.ranges.length, pairOffset * 2); assert.equal(result.levels.length, recordOffset * 4);
});

test('signed zero/subnormal bits and subview ownership survive packing without aliasing', () => {
  const source = entry(4, 3, i => [-0, 0, 2 ** -149, -(2 ** -149)][i % 4]);
  const backing = new Float32Array(source.input.pyramid.values.length + 4);
  backing.set(source.input.pyramid.values, 2);
  const values = backing.subarray(2, backing.length - 2);
  const input = { ...source.input, pyramid: { values, levels: source.input.pyramid.levels } };
  const result = pack([input]), expected = source.input.pyramid.values.slice();
  assert.deepEqual(new Uint32Array(result.ranges.buffer), new Uint32Array(expected.buffer));
  assert.notEqual(result.ranges.buffer, backing.buffer);
  backing.fill(999); source.nodes.fill(999);
  assert.deepEqual(new Uint32Array(result.ranges.buffer), new Uint32Array(expected.buffer));
  result.ranges.fill(-5); assert.equal(backing[2], 999);
  const zeros = pack([entry(2, 2, () => -0).input, entry(2, 2, () => 0).input]);
  assert.deepEqual(Array.from(new Uint32Array(zeros.ranges.buffer)), [0x80000000, 0x80000000, 0, 0]);
});

test('caller metadata/input mutation and receiver-owned typed output do not alias subsequent packs', () => {
  const a = editable(entry(5, 4).input), b = editable(entry(3, 6).input), inputs = [a, b];
  const result = pack(inputs), ranges = result.ranges.slice(), levels = result.levels.slice();
  a.pyramid.values.fill(NaN); a.pyramid.levels[0].width = 0; b.nodeWidth = 999; inputs.length = 0;
  assert.deepEqual(result.ranges, ranges); assert.deepEqual(result.levels, levels);
  assert.throws(() => { result.trees[0].levelOffset = 9; }, TypeError);
  assert.throws(() => result.trees.push({}), TypeError);
  const original = entry(2, 2).input, first = pack([original]), second = pack([original]);
  first.ranges.fill(12); first.levels.fill(0);
  assert.deepEqual(second.ranges, original.pyramid.values);
  assert.deepEqual(Array.from(second.levels), [1, 1, 0, 1]);
});

test('shared validation rejects poisoned layouts, extents, ranges and inconsistent reductions', () => {
  for (const change of [
    input => { input.nodeWidth = 1; }, input => { input.nodeHeight = 1026; },
    input => { input.nodeWidth = 3.5; }, input => { input.pyramid.values = new Float64Array(2); },
    input => { input.pyramid.values = input.pyramid.values.subarray(2); },
    input => { input.pyramid.levels[0].offsetFloats = 2; },
    input => { input.pyramid.levels[1].cellSpan = 3; },
    input => { input.pyramid.levels[0].width++; },
    input => { input.pyramid.levels.pop(); },
    input => { input.pyramid.values[0] = NaN; }, input => { input.pyramid.values[1] = Infinity; },
    input => { input.pyramid.values[0] = -12001; },
    input => { input.pyramid.values[0] = 9999; input.pyramid.values[1] = -9999; },
    input => { input.pyramid.values[input.pyramid.levels[1].offsetFloats] += 1; },
  ]) {
    const input = editable(entry(4, 6).input); change(input); assert.throws(() => pack([input]));
  }
  assert.throws(() => pack([])); assert.throws(() => pack(Array(9).fill(entry(2, 2).input)));
  assert.throws(() => pack(new Array(1))); assert.throws(() => pack({}));
  if (typeof SharedArrayBuffer !== 'undefined') {
    const input = editable(entry(2, 2).input);
    input.pyramid.values = new Float32Array(new SharedArrayBuffer(input.pyramid.values.byteLength));
    assert.throws(() => pack([input]), /Shared/);
  }
});

test('entry/pyramid/descriptor/array accessors and inherited metadata reject without invoking getters', () => {
  let reads = 0;
  const getter = (object, key) => Object.defineProperty(object, key, { configurable: true,
    get() { reads++; throw Error('Accessor must not execute'); } });
  for (const target of ['entry', 'pyramid', 'level', 'levels', 'entries']) {
    const input = editable(entry(3, 4).input), entries = [input];
    if (target === 'entry') getter(input, 'nodeWidth');
    if (target === 'pyramid') getter(input.pyramid, 'values');
    if (target === 'level') getter(input.pyramid.levels[0], 'width');
    if (target === 'levels') getter(input.pyramid.levels, '0');
    if (target === 'entries') getter(entries, '0');
    assert.throws(() => pack(entries), TypeError);
  }
  const input = entry(2, 2).input;
  assert.throws(() => pack([Object.create(input)]), TypeError);
  assert.equal(reads, 0);
});

test('maximum valid eight-tree extent stays within the combined 128 MiB typed-output contract', () => {
  const input = entry(1025, 1025, () => 0).input;
  const result = pack(Array(8).fill(input));
  assert.equal(result.ranges.byteLength, input.pyramid.values.byteLength * 8);
  assert.equal(result.levels.byteLength, 11 * 16 * 8);
  assert.ok(result.ranges.byteLength + result.levels.byteLength <= 128 * 1024 * 1024);
  assert.equal(result.trees[7].levelOffset, 77);
  const small = editable(entry(2, 2).input);
  // Reuse an existing oversized extent rather than allocating a second large
  // poisoned buffer merely to exercise rejection before any snapshot copy.
  small.pyramid.values = input.pyramid.values;
  assert.throws(() => pack([small]), /extent|budget/);
});
