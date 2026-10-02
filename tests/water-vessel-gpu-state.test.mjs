import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel } from '../engine/water/vessel.mjs';
import { packLiquidMotionParameters } from '../engine/water/motion-packet.mjs';
import { packLiquidVesselState } from '../engine/water/vessel-gpu-state.mjs';

const parameters = () => packLiquidMotionParameters({ vessel: createGlassVessel(), dt: .01,
  radius: .001, tolerance: 1e-6, authoredAngularPath: 0 });
test('vessel GPU state preserves compensated time and owns its payload', () => {
  const p = parameters(), time = 2_000_000.141666667;
  const state = packLiquidVesselState(p, time);
  assert.equal(state.length, 12);
  assert.deepEqual(Array.from(state.slice(0, 8)), Array.from(p.slice(12, 20)));
  assert.ok(Math.abs(state[8] + state[9] - time) < 1e-9);
  p[12] = 1;
  assert.equal(state[0], 0);
});
test('vessel state rejects invalid coordinates, orientation and clock range', () => {
  const p = parameters();
  for (const seconds of [-1, Infinity, 1e-100, 1e100]) assert.throws(() => packLiquidVesselState(p, seconds));
  p[12] = 6e6;
  assert.throws(() => packLiquidVesselState(p), /local/);
  p[12] = 0; p[19] = 2;
  assert.throws(() => packLiquidVesselState(p), /normalized/);
});
