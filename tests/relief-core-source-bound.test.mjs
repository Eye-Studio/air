import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeightGridHierarchy } from '../tools/height-grid-hierarchy.mjs';
import { boundReliefCoreSourceF32 as bound } from '../tools/relief-core-source-bound.mjs';

const f = Math.fround;
const values = Float32Array.from({ length: 81 }, (_, i) => f((i % 9) * .75 - Math.floor(i / 9) * 2));
function source(blend = 1) {
  const frame = new Float32Array(32); frame[7] = frame[11] = 9; frame[15] = blend;
  return { width: 9, height: 9, frame,
    hierarchy: createHeightGridHierarchy(values, { width: 9, height: 9, blockSize: 1 }) };
}
const rect = (x, y = x) => ({ x: [...x], y: [...y] });
const mix = (a, b, t) => f(f(a * f(1 - t)) + f(b * t));
function nearest(x, y) {
  const ax = Math.floor(x), ay = Math.floor(y), bx = Math.min(8, ax + 1), by = Math.min(8, ay + 1);
  return mix(mix(values[ay * 9 + ax], values[ay * 9 + bx], f(x - ax)),
    mix(values[by * 9 + ax], values[by * 9 + bx], f(x - ax)), f(y - ay));
}
function flags(result) {
  for (const key of ['canRejectRay', 'fieldCertificate', 'portableWgslCertificate', 'mappingCertificate',
    'performanceAccepted', 'arbitraryReassociationSupported']) assert.equal(result[key], false);
  assert.equal(result.finiteParentRequired, true);
}

test('blend endpoint is unresolved; blend plus one certifies exact unit weight on both axes', () => {
  const s = source();
  for (const point of [rect([1, 1], [2, 2]), rect([2, 2], [1, 1]), rect([7, 7], [2, 2])]) {
    const result = bound(s, point); assert.equal(result.height, null); assert.equal(result.unitActorWeight, false); flags(result);
  }
  const result = bound(s, rect([2, 2]));
  assert.equal(result.operationTreeSupported, true); assert.deepEqual(result.weight, [1, 1]);
  assert.ok(result.ratios.every(r => r[0] >= 1)); assert.equal(result.parentDependencyRemovedInModel, true); flags(result);
});

test('bilinear scalar samples inside source core are contained across posting seams', () => {
  const s = source();
  for (const coordinate of [rect([2, 6]), rect([2.25, 2.75], [3.125, 3.875]), rect([3, 4], [4, 5])]) {
    const result = bound(s, coordinate); assert.ok(result.height, result.reason);
    for (const tx of [0, .25, .5, .75, 1]) for (const ty of [0, .5, 1]) {
      const x = f(coordinate.x[0] + tx * (coordinate.x[1] - coordinate.x[0]));
      const y = f(coordinate.y[0] + ty * (coordinate.y[1] - coordinate.y[0]));
      const h = nearest(x, y); assert.ok(h >= result.height[0] && h <= result.height[1]);
      for (const parent of [-1e20, 0, 1e20]) assert.equal(mix(f(parent), h, 1), h);
    }
    flags(result);
  }
});

test('outer seams, outside domains, mixed support and one unsaturated axis cannot remove parent', () => {
  for (const coordinate of [rect([0, 0]), rect([8, 8]), rect([-1, -1]), rect([9, 9]),
    rect([-1, 2], [2, 3]), rect([2, 3], [.5, 1]), rect([-(2 ** -149), 0], [2, 2])]) {
    const result = bound(source(), coordinate);
    assert.equal(result.height, null); assert.equal(result.weight, null);
    assert.equal(result.parentDependencyRemovedInModel, false); assert.ok(result.reason); flags(result);
  }
});

test('sparse, malformed and non-F32 rectangles and invalid sources fail closed', () => {
  for (const coordinate of [null, {}, { x: Array(2), y: [2, 2] }, rect([NaN, 2]), rect([2, Infinity]),
    rect([.1, 2]), rect([3, 2]), { x: new Float32Array([2, 2]), y: [2, 2] }]) assert.throws(() => bound(source(), coordinate));
  for (const s of [null, {}, source(0), source(NaN)]) assert.throws(() => bound(s, rect([2, 2])));
});

test('tiny unsupported blend and excessive blend remain explicit unresolved models', () => {
  for (const blend of [2 ** -149, 100]) {
    const result = bound(source(blend), rect([2, 2]));
    assert.equal(result.height, null); assert.ok(result.reason); flags(result);
  }
});

test('source and coordinates are not mutated; returned data is copied and deeply frozen', () => {
  const s = source(), coordinate = rect([2, 3]), before = structuredClone(coordinate), frame = [...s.frame];
  const result = bound(s, coordinate);
  assert.deepEqual(coordinate, before); assert.deepEqual([...s.frame], frame);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.height) && Object.isFrozen(result.ratios[0]));
  coordinate.x[0] = 0; s.frame[15] = 9;
  assert.equal(result.coordinate.x[0], 2); assert.ok(result.ratios[0][0] >= 1);
  assert.throws(() => { result.weight[0] = 0; }, TypeError);
});
