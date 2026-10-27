import test from 'node:test';
import assert from 'node:assert/strict';
import { pointReliefPlan, pointReliefRegion } from '../engine/terrain/point-relief-demand.mjs';

test('global point interest is stable inside a cell and moves before the old5degree parent changes', () => {
  const a = pointReliefPlan(55.74, 37.62), b = pointReliefPlan(55.74001, 37.62001);
  assert.equal(a.key, b.key);
  assert.notEqual(a.key, pointReliefPlan(55.75, 37.7).key);
  assert.equal(a.file, `regions/16/${a.x}/${a.y}.bin`);
  assert.equal(a.width, 513); assert.equal(a.height, 513);
  assert.ok(Object.isFrozen(a));
  assert.deepEqual(a, pointReliefRegion(a.x, a.y));
});
test('point interest hysteresis avoids source swaps from sub-metre boundary jitter', () => {
  const a = pointReliefPlan(55.75, 37.62);
  assert.notEqual(pointReliefPlan(55.75001, 37.62).key, a.key);
  assert.equal(pointReliefPlan(55.75001, 37.62, a).key, a.key);
  assert.notEqual(pointReliefPlan(55.8, 37.62, a).key, a.key);
  const date = pointReliefPlan(0, 179.99999);
  assert.equal(pointReliefPlan(0, -179.99999, date).key, date.key);
});
test('point interest wraps canonically and preserves real nonpolar fallback', () => {
  for (const lon of [-180, 180, 540, -540]) assert.equal(pointReliefPlan(0, lon).x, 0);
  for (const lat of [-90, -85, 85, 90]) assert.equal(pointReliefPlan(lat, 0), null);
  for (const lat of [-84.9, 0, 84.9]) assert.ok(pointReliefPlan(lat, 0));
  for (const [x, y] of [[-1, 100], [5760, 100], [0, 80], [0, 2799], [0, NaN], [0.5, 100]]) {
    assert.throws(() => pointReliefRegion(x, y));
  }
  for (const [lat, lon] of [[NaN, 0], [91, 0], [0, Infinity], ['55', 37]]) assert.throws(() => pointReliefPlan(lat, lon));
});
