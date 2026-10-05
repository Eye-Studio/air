import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeVesselQuaternion, shortestVesselQuaternionArc } from '../engine/water/vessel-motion.mjs';
import { createGlassVessel } from '../engine/water/vessel.mjs';
import { packLiquidMotionParameters } from '../engine/water/motion-packet.mjs';

const q = a => ({ x: a[0], y: a[1], z: a[2], w: a[3] });

test('normalized arc bounds packet endpoints when raw f32 chord underestimates rotation', () => {
  const a = [0, 0, 0.0019999986980110407, 0.9999979734420776];
  const b = [0, 0, 0.0049999793991446495, 0.9999874830245972];
  const raw = 4 * Math.asin(Math.hypot(...b.map((v, k) => v - a[k])) / 2);
  const chord = shortestVesselQuaternionArc(normalizeVesselQuaternion(q(a)), normalizeVesselQuaternion(q(b)));
  assert.ok(chord - raw > 1e-10, 'old planner path is below the unchanged packer guard');
  const vessel = createGlassVessel();
  vessel.previousPose = { position: { x: 0, y: 0, z: 0 }, orientation: q(a) };
  vessel.pose = { position: { x: 0, y: 0, z: 0 }, orientation: q(b) };
  const args = { vessel, dt: 1 / 120, radius: .004, tolerance: 1e-5,
    committedPreviousQuaternion: Float32Array.from(a) };
  assert.throws(() => packLiquidMotionParameters({ ...args, authoredAngularPath: raw }), /does not bound/);
  const packet = packLiquidMotionParameters({ ...args, authoredAngularPath: chord });
  assert.deepEqual(Array.from(packet.slice(16, 20)), a, 'authenticated raw start must stay bit-exact');
});

test('shortest arc is sign invariant and rejects unnormalized endpoints', () => {
  const a = normalizeVesselQuaternion({ x: .1, y: .2, z: .3, w: .9 });
  assert.equal(shortestVesselQuaternionArc(a, a.map(v => -v)), 0);
  assert.throws(() => shortestVesselQuaternionArc([0, 0, 0, .99], a), /normalized/);
});
