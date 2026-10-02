import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel, vesselSignedDistance } from '../engine/water/vessel.mjs';
import { seedVesselLiquid } from '../engine/water/particle-seed.mjs';

test('rest lattice fits glass with explicit mass, volume and no overlaps', () => {
  const vessel = createGlassVessel();
  const args = { vessel, spacing: 0.008, fillDepth: 0.07 };
  const a = seedVesselLiquid(args), b = seedVesselLiquid(args);
  assert.deepEqual(a.positions, b.positions);
  assert.ok(a.particleCount > 100);
  assert.equal(a.totalMass, a.particleCount * a.particleMass);
  assert.equal(a.representedVolumeM3, a.particleCount * a.spacing ** 3);
  assert.equal(a.particleMass, 1000 * a.spacing ** 3);
  assert.ok(a.velocities.every(value => value === 0));
  for (let i = 0; i < a.positions.length; i += 3) {
    const p = { x: a.positions[i], y: a.positions[i + 1], z: a.positions[i + 2] };
    assert.ok(vesselSignedDistance(vessel, p) >= a.radius - 1e-15);
    assert.ok(p.y + a.radius <= vessel.bottomThickness + args.fillDepth + 1e-15);
    for (let j = i + 3; j < a.positions.length; j += 3) {
      assert.ok(Math.hypot(p.x - a.positions[j], p.y - a.positions[j + 1],
        p.z - a.positions[j + 2]) >= a.spacing - 1e-15);
    }
  }
});

test('seed transform subtracts world anchor before rotation/addition', () => {
  const origin = { x: 1e12, y: -1e12, z: 1e12 };
  const orientation = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
  const near = createGlassVessel({ orientation });
  const far = createGlassVessel({ position: origin, orientation });
  const args = { spacing: 0.008, fillDepth: 0.04 };
  const a = seedVesselLiquid({ ...args, vessel: near });
  const b = seedVesselLiquid({ ...args, vessel: far, origin });
  assert.deepEqual(a.positions, b.positions);
  assert.deepEqual(b.origin, origin);
  assert.notEqual(b.origin, origin);
});

test('empty fill stays empty; budgets reject instead of truncating mass', () => {
  const vessel = createGlassVessel();
  const args = { vessel, spacing: 0.008, fillDepth: 0.04 };
  assert.equal(seedVesselLiquid({ ...args, fillDepth: 0 }).particleCount, 0);
  assert.throws(() => seedVesselLiquid({ ...args, maxParticles: 2 }), /particle budget/);
  assert.throws(() => seedVesselLiquid({ ...args, maxCandidates: 2 }), /candidate budget/);
  for (const change of [{ fillDepth: -1 }, { fillDepth: 1 }, { spacing: 1e-100 },
    { radius: 0.005 }, { vessel: { ...vessel, pose: undefined } },
    { origin: { x: NaN, y: 0, z: 0 } }]) {
    assert.throws(() => seedVesselLiquid({ ...args, ...change }));
  }
});

test('large local offsets cannot collapse separate particle layers', () => {
  const vessel = createGlassVessel({ bottomThickness: 1e16, height: 1e16 + 4 });
  assert.throws(() => seedVesselLiquid({ vessel, spacing: 0.008, fillDepth: 0.04 }), /finer local frame/);
  const shifted = createGlassVessel({ position: { x: 1e12, y: 0, z: 0 } });
  assert.throws(() => seedVesselLiquid({ vessel: shifted, spacing: 0.008, fillDepth: 0.04 }), /finer local frame/);
});
