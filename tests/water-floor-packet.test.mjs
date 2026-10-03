import test from 'node:test';
import assert from 'node:assert/strict';
import { packLiquidMotionParameters } from '../engine/water/motion-packet.mjs';
import { validateLiquidFloorPacket } from '../engine/water/floor-packet.mjs';
import { createGlassVessel } from '../engine/water/vessel.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { prepareGlassControlFrame } from '../engine/game/glass-control-frame.mjs';
import { packLiquidVesselState } from '../engine/water/vessel-gpu-state.mjs';

const options = () => ({ vessel: createGlassVessel(), dt: 0, radius: .0036, tolerance: 1e-5, authoredAngularPath: 0 });

test('floor-disabled packet preserves the original ABI and exact zero metadata', () => {
  const p = packLiquidMotionParameters(options());
  assert.equal(p.length, 28);
  assert.deepEqual([p[11], p[15], p[23]], [0, 0, 0]);
  validateLiquidFloorPacket(p);
});

test('floor enable flags do not leak into persistent vessel opaque position word', () => {
  const p = packLiquidMotionParameters({ ...options(), floorY: -.01 });
  assert.equal(p[15], 1);
  assert.equal(packLiquidVesselState(p)[3], 0);
});

test('world floor is rebased in f64 before casting to solver-local f32', () => {
  const origin = { x: 1e12, y: 1e12, z: -1e12 };
  const p = packLiquidMotionParameters({ ...options(), vessel: createGlassVessel({ position: origin }), origin, floorY: origin.y - .125 });
  assert.deepEqual([p[11], p[15], p[23]], [-.125, 1, 1]);
  assert.equal(p[13], 0);
});

test('floor metadata rejects invalid flags, mismatch, nonlocal and unresolved radius', () => {
  const base = packLiquidMotionParameters({ ...options(), floorY: -.01 });
  for (const [index, value] of [[15, .5], [23, 0], [11, Infinity], [11, 8192]]) {
    const p = base.slice(); p[index] = value;
    assert.throws(() => validateLiquidFloorPacket(p), /floor/);
  }
  const collapsed = base.slice(); collapsed[11] = 4096; collapsed[8] = 1e-8;
  assert.throws(() => validateLiquidFloorPacket(collapsed), /radius/);
  const disabled = base.slice(); disabled[15] = disabled[23] = 0;
  assert.throws(() => validateLiquidFloorPacket(disabled), /zero height/);
  assert.throws(() => packLiquidMotionParameters({ ...options(), floorY: NaN }), /floorY/);
});

test('game floor stays local at astronomical origins and persists through all controls', () => {
  const scene = createGlassLiquidScene({ origin: { x: 1e12, y: -1e12, z: 1e12 } });
  assert.equal(scene.floorY, Math.fround(-.01));
  const before = structuredClone(scene);
  const packets = prepareGlassControlFrame(scene, { linearVelocity: { x: .1, y: .15, z: 0 } }, .025);
  for (const p of [scene.initialMotion, ...packets]) {
    assert.equal(p[11], scene.floorY);
    assert.deepEqual([p[15], p[23]], [1, 1]);
  }
  assert.deepEqual(scene, before);
});
