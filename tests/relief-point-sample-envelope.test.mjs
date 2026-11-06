import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeightGridHierarchy } from '../tools/height-grid-hierarchy.mjs';
import { boundReliefPointSampleF32 } from '../tools/relief-point-sample-envelope.mjs';

function source(values, width = 5, height = 5, blend = 1) {
  const frame = new Float32Array(32); frame[7] = width; frame[11] = height; frame[15] = blend;
  return { width, height, frame, hierarchy: createHeightGridHierarchy(Float32Array.from(values), { width, height }) };
}
const coordinate = (x, y) => ({ x: Array.isArray(x) ? x : [x, x], y: Array.isArray(y) ? y : [y, y] });
const contains = (range, value) => assert.ok(value >= range[0] && value <= range[1], `${value} outside ${range}`);
const r = Math.fround;
const mix = (a, b, t) => r(r(a * r(1 - t)) + r(b * t));
const smooth = (x, blend) => { const t = Math.max(0, Math.min(1, r(x / blend))); return r(r(t * t) * r(3 - r(2 * t))); };
function reference(values, x, y, width = 5, height = 5, blend = 1) {
  if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return [0, 0];
  const ax = Math.floor(x), ay = Math.floor(y), bx = Math.min(ax + 1, width - 1), by = Math.min(ay + 1, height - 1);
  const fx = r(x - ax), fy = r(y - ay);
  return [mix(mix(values[ay * width + ax], values[ay * width + bx], fx),
    mix(values[by * width + ax], values[by * width + bx], fx), fy),
  r(smooth(Math.min(x, r(width - 1 - x)), blend) * smooth(Math.min(y, r(height - 1 - y)), blend))];
}

test('bilinear ranges include all four posting neighbors and preserve tight constant-source bounds', () => {
  const values = Array.from({ length: 25 }, (_, i) => r(338 + (i % 7) * .13));
  const s = source(values), result = boundReliefPointSampleF32(s, coordinate([1.125, 2.875], [1.25, 3.5]));
  assert.equal(result.operationTreeSupported, true);
  for (const x of [1.125, 1.5, 2, 2.875]) for (const y of [1.25, 2, 3.5]) {
    const [h, w] = reference(values, x, y); contains(result.height, h); contains(result.weight, w);
  }
  const flat = boundReliefPointSampleF32(source(Array(25).fill(350)), coordinate([0, 4], [0, 4]));
  contains(flat.height, 350); assert.ok(flat.height[1] - flat.height[0] < .01, 'not a dependency-expanded [0,1400]');
});

test('grid edges, final row/column, signed heights and outside branches retain zero when needed', () => {
  const values = Array.from({ length: 25 }, (_, i) => i === 24 ? 1000 : -100);
  const s = source(values);
  for (const [x, y] of [[4, 4], [0, 0], [3.875, 3.875], [-1, 2], [2, 5]]) {
    const result = boundReliefPointSampleF32(s, coordinate(x, y)), [h, w] = reference(values, x, y);
    contains(result.height, h); contains(result.weight, w);
  }
  const mixed = boundReliefPointSampleF32(s, coordinate([3, 5], [1, 2]));
  contains(mixed.height, 0); contains(mixed.height, -100); contains(mixed.weight, 0);
  assert.equal(mixed.outsidePossible, true); assert.equal(mixed.outsideOnly, false);
  const far = boundReliefPointSampleF32(s, coordinate([5, 100], [1, 2]));
  assert.deepEqual(far.height, [0, 0]); assert.deepEqual(far.weight, [0, 0]); assert.equal(far.sourceRange, null);
});

test('fraction support, smooth blend boundaries and budget fallback stay conservative', () => {
  const values = Array.from({ length: 25 }, (_, i) => i - 12), s = source(values, 5, 5, 2);
  for (const [x, y] of [[.125, .25], [1, 1], [1.875, 2], [2, 2], [3.875, 3.5]]) {
    const result = boundReliefPointSampleF32(s, coordinate(x, y));
    const [h, w] = reference(values, x, y, 5, 5, 2);
    contains(result.height, h); contains(result.weight, w);
  }
  const single = boundReliefPointSampleF32(s, coordinate([1.125, 1.875], [2.25, 2.5]));
  assert.deepEqual(single.fraction, { x: [.125, .875], y: [.25, .5] });
  const limited = boundReliefPointSampleF32(s, coordinate([1, 2], [1, 2]), { maxWork: 1 });
  contains(limited.height, reference(values, 1.5, 1.5)[0]);
  assert.ok(['global-budget-fallback', 'hierarchical-support'].includes(limited.sourceRange.scope));
  assert.equal(limited.canRejectRay, false); assert.equal(limited.fieldCertificate, false);
});

test('source/coordinate validation and result ownership fail explicitly', () => {
  const s = source(Array(25).fill(1)), c = coordinate([1, 2], [1, 2]);
  for (const bad of [null, {}, { ...s, width: 4 }, { ...s, frame: [] }]) assert.throws(() => boundReliefPointSampleF32(bad, c));
  for (const bad of [null, {}, coordinate([NaN, 1], 1), coordinate([2, 1], 1), coordinate([.1, 1], 1)]) {
    assert.throws(() => boundReliefPointSampleF32(s, bad));
  }
  assert.throws(() => boundReliefPointSampleF32(s, c, { maxWork: 0 }));
  const result = boundReliefPointSampleF32(s, c); c.x[0] = 99; s.frame[15] = 99;
  assert.equal(result.rectangle.x0, 1); assert.ok(Object.isFrozen(result.height));
  assert.ok(Object.isFrozen(result.sourceRange));
});

test('negative subnormal comparison/floor flush branches remain unresolved, not falsely outside-only', () => {
  const s = source(Array.from({ length: 25 }, (_, i) => i));
  for (const x of [[-(2 ** -149), -(2 ** -149)], [-1, 0], [-1, 1]]) {
    const result = boundReliefPointSampleF32(s, coordinate(x, 2));
    assert.equal(result.operationTreeSupported, false); assert.equal(result.outsideOnly, false);
    assert.equal(result.height, null); assert.match(result.reason, /subnormal/);
    assert.equal(result.canRejectRay, false);
  }
  const positive = boundReliefPointSampleF32(s, coordinate(2 ** -149, 2));
  contains(positive.height, 10); assert.equal(positive.operationTreeSupported, true);
});
