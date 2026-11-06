import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeReliefStepOverlap } from '../tools/relief-step-overlap.mjs';
function fixture() {
  const model = { canRejectRay: false, segments: { rays: Array.from({ length: 12 }, (_, i) => ({ queryIndex: i,
    expectedRoot: i < 8 ? -1 : 50, bounds: [{ interval: [0, 100], field: [1, 2], positiveInModel: true }] })) } };
  const stats = Buffer.from(new Uint32Array(16 * 4).fill(0x7fc0a111).buffer);
  const steps = Buffer.from(new Uint32Array((12 * 2048 + 4) * 4).fill(0x7fc0a111).buffer);
  for (let i = 0; i < 12; i++) {
    [1, 1, 2, 0].forEach((v, k) => stats.writeUInt32LE(v, i * 16 + k * 4));
    for (let j = 0; j < 2; j++) [j + 1, 1, j, 0].forEach((v, k) => steps.writeFloatLE(v, (i * 2048 + j) * 16 + k * 4));
  }
  return { model, stats, steps };
}
test('events are counted separately from loops and hit/miss groups retain exact totals', () => {
  const f = fixture(), r = analyzeReliefStepOverlap(f.model, f.stats, f.steps);
  assert.deepEqual(r.all, { rays: 12, loops: 12, events: 24, positiveEvents: 24, outsideEvents: 0, unsafePositiveEvents: 0 });
  assert.equal(r.misses.events, 16); assert.equal(r.hits.events, 8); assert.equal(r.canRejectRay, false);
});
test('retry proposals may move backwards; outside and unsafe observations remain explicit', () => {
  const f = fixture(); f.stats.writeUInt32LE(2, 4); f.stats.writeUInt32LE(3, 8);
  f.steps.writeFloatLE(5, 0); f.steps.writeFloatLE(0, 4);
  [150, 1, 1, 0].forEach((v, k) => f.steps.writeFloatLE(v, 32 + k * 4));
  const r = analyzeReliefStepOverlap(f.model, f.stats, f.steps);
  assert.equal(r.all.outsideEvents, 1); assert.equal(r.all.unsafePositiveEvents, 1);
  assert.equal(r.rows[0].eventRows[0].unsafePositive, true);
  assert.ok(r.rows[0].eventRows[1].t < r.rows[0].eventRows[0].t);
});
test('overflow, count bounds, finite lanes, kind order and all unused/tail poison reject', () => {
  for (const edit of [f => f.stats.writeUInt32LE(1, 12), f => f.stats.writeUInt32LE(2049, 8),
    f => f.steps.writeFloatLE(NaN, 0), f => f.steps.writeFloatLE(2, 8), f => f.steps.writeFloatLE(1, 12),
    f => f.steps.writeUInt32LE(0, 32), f => f.stats.writeUInt32LE(0, 192),
    f => { f.model.segments.rays[0].bounds[0].field = null; },
    f => f.steps.writeUInt32LE(0, f.steps.length - 4)]) {
    const f = fixture(); edit(f); assert.throws(() => analyzeReliefStepOverlap(f.model, f.stats, f.steps));
  }
});
