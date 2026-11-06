import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReliefSpatialCover, lookupReliefSpatialCover } from '../tools/relief-spatial-cover.mjs';

const box = (a, b) => ({ minimum: [a, a, a], maximum: [b, b, b] });
test('shared partition bounds independent points and respects finite work', () => {
  let calls = 0;
  const cover = buildReliefSpatialCover(box(-8, 8), b => {
    calls++; return { field: [b.minimum[0] - 1, b.maximum[0] - 1] };
  }, { maxNodes: 127, maxDepth: 12 });
  assert.equal(calls, cover.nodes.length);
  assert.ok(calls <= 127);
  for (let x = -8; x <= 8; x += .25) {
    const result = lookupReliefSpatialCover(cover, { minimum: [x, 0, 0], maximum: [x, 0, 0] });
    assert.ok(result.field[0] <= x - 1 && result.field[1] >= x - 1);
  }
  assert.ok(cover.nodes.some(n => n.positiveInModel));
  assert.equal(cover.canRejectRay, false);
  assert.ok(Object.isFrozen(cover.nodes[0].box.minimum));
});
test('straddling queries include both split sides, including shared faces', () => {
  const cover = buildReliefSpatialCover(box(-2, 2), b => ({ field: [b.minimum[0], b.maximum[0]] }), { maxNodes: 3 });
  const result = lookupReliefSpatialCover(cover, box(0, 0));
  assert.equal(result.leaves.length, 2);
  assert.deepEqual(result.field, [-2, 2]);
});
test('unresolved and external queries cannot become positive', () => {
  const cover = buildReliefSpatialCover(box(-1, 1), b => ({ field: b.minimum[0] < 0 ? null : [2, 3] }), { maxNodes: 3 });
  assert.equal(lookupReliefSpatialCover(cover, box(0, 0)).field, null);
  const external = lookupReliefSpatialCover(cover, box(0, 2));
  assert.equal(external.field, null); assert.equal(external.positiveInModel, false);
});
test('rejects forged owners, malformed bounds and excessive budgets', () => {
  assert.throws(() => lookupReliefSpatialCover({ nodes: [] }, box(0, 0)));
  assert.throws(() => buildReliefSpatialCover({ minimum: new Array(3), maximum: [1, 1, 1] }, () => ({ field: null })));
  assert.throws(() => buildReliefSpatialCover(box(1, -1), () => ({ field: null })));
  assert.throws(() => buildReliefSpatialCover(box(0, 1), () => ({ field: [NaN, 1] })));
  assert.throws(() => buildReliefSpatialCover(box(0, 1), () => ({ field: null }), { maxNodes: 65536 }));
  assert.throws(() => buildReliefSpatialCover(box(0, 1), b => {
    b.minimum[0] = -100; return { field: [1, 2] };
  }), TypeError);
});
