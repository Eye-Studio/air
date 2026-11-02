import test from 'node:test';
import assert from 'node:assert/strict';
import { reliefSourceNumericError as policy } from '../engine/terrain/relief-source-numeric-error.mjs';
const input = () => ({ radius: 6371000, minimumHeight: -1000, maximumHeight: 8000, slopeBound: 4,
  rectangle: { west: 86, east: 87, south: 27, north: 28 }, point: { neighborDeltaX: 300, neighborDeltaY: 200, blendCells: 32 } });
test('coordinate, scalar mixing and explicit point snapping are separate noncertified terms', () => {
  const p = policy(input());
  assert.ok(p.coordinateMeters > 0 && p.mixMeters > 0 && p.snapMeters > 0);
  assert.equal(p.allowanceMeters, p.coordinateMeters + p.mixMeters + p.snapMeters);
  assert.equal(p.arithmeticCertified, false); assert.equal(p.gpuAdmitted, false);
  assert.equal(p.snapMeters, 2e-9 * (500 + 3 * 9000 / 32));
});
test('larger slopes/radii or tighter blend bands cannot reduce the allowance', () => {
  const p = policy(input());
  for (const patch of [{ slopeBound: 8 }, { radius: 1e7 }, { point: { ...input().point, blendCells: 16 } }])
    assert.ok(policy({ ...input(), ...patch }).allowanceMeters >= p.allowanceMeters);
  assert.equal(policy({ ...input(), point: null }).snapMeters, 0);
});
test('nonfinite, invalid source bounds and overflow reject', () => {
  for (const patch of [{ slopeBound: 0 }, { slopeBound: Infinity }, { radius: 0 },
    { minimumHeight: 9000 }, { point: { neighborDeltaX: NaN, neighborDeltaY: 0, blendCells: 32 } },
    { radius: Number.MAX_VALUE, slopeBound: 10000, rectangle: { west: Number.MAX_VALUE, east: Number.MAX_VALUE, south: 0, north: 1 } }])
    assert.throws(() => policy({ ...input(), ...patch }));
});
