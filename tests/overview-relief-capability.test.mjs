import test from 'node:test';
import assert from 'node:assert/strict';
import { assertOverviewReliefPacket } from '../tools/candidates/overview-relief-capability.mjs';

function packet() {
  const p = new Float32Array(24); p.set([1, 1, 4, 2, -5, 10, 1.01, 1, 2]);
  p.set([-5, 0, 3, 10, -1, 1, 3, 8], 16); return p;
}
test('exact owned overview extent is admitted without mutating it or claiming publication ownership', () => {
  const p = packet(), before = p.slice(), descriptor = assertOverviewReliefPacket(p);
  assert.deepEqual(p, before); assert.ok(Object.isFrozen(descriptor));
  assert.equal(descriptor.kind, 'overview-v1/no-fine/no-point');
  assert.equal(descriptor.floatCount, 24);
  const storage = new Float32Array(30); storage.set(p, 3);
  assert.deepEqual(assertOverviewReliefPacket(storage.subarray(3, 27)), descriptor);
});
test('fine/point upgrades, poison, disabled and invalid extents reject instead of silently dropping detail', () => {
  for (const alter of [p => p[0] = 2, p => p[0] = 3, p => p[0] = 4,
    p => p[1] = 0, p => p[9] = 24, p => p[15] = 24, p => p[12] = 1,
    p => p[2] = 4.5, p => p[3] = 3, p => p[4] = NaN, p => p[6] = 0.9,
    p => p[7] = 11, p => p[8] = -6,
    p => p[16] = Infinity, p => p[17] = 11]) {
    const p = packet(); alter(p); assert.throws(() => assertOverviewReliefPacket(p));
  }
  assert.throws(() => assertOverviewReliefPacket(new Float32Array(25)));
  assert.throws(() => assertOverviewReliefPacket(Array.from(packet())));
  if (typeof SharedArrayBuffer !== 'undefined') {
    const p = new Float32Array(new SharedArrayBuffer(96)); p.set(packet());
    assert.throws(() => assertOverviewReliefPacket(p), /Owned/);
  }
});
