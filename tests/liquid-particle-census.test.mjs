import test from 'node:test';
import assert from 'node:assert/strict';
import { censusLiquidParticles } from '../engine/water/liquid-particle-census.mjs';

const input = () => ({ positions: new Float32Array([0, .125, 0, 7, 1, .25, 2, -9, NaN, NaN, NaN, NaN]),
  velocities: new Float32Array([3, 4, 0, 1, 0, 0, 0, 1, NaN, NaN, NaN, NaN]),
  count: 2, floorY: 0, radiusM: .125, toleranceM: .001, supportRadiusM: .25,
  particleMassKg: .5, particleVolumeM3: .0005 });

test('census uses actual active particles and never inactive capacity or opaque padding', () => {
  const args = input(), before = args.positions.slice(), census = censusLiquidParticles(args);
  assert.equal(census.count, 2); assert.equal(census.massKg, 1);
  assert.equal(census.representedVolumeM3, .001);
  assert.equal(census.floorTouch, 1); assert.equal(census.belowFloor, 0);
  assert.equal(census.maxSpeedMps, 5);
  assert.deepEqual(census.support, { min: [-.25, -.125, -.25], max: [1.25, .5, 2.25] });
  assert.deepEqual(args.positions, before);
  assert.ok(Object.isFrozen(census.support.min));
  assert.match(census.scope, /not a visible-volume/);
});

test('floor contacts and penetrations are distinct, using physical radius and tolerance', () => {
  const args = input(); args.positions[1] = .12;
  const census = censusLiquidParticles(args);
  assert.equal(census.floorTouch, 1); assert.equal(census.belowFloor, 1);
});

test('empty census has finite zero totals and no fabricated bounds', () => {
  const census = censusLiquidParticles({ ...input(), count: 0 });
  assert.equal(census.massKg, 0); assert.equal(census.maxSpeedMps, 0);
  assert.equal(census.centers, null); assert.equal(census.support, null);
});

test('malformed active data and invalid physical parameters reject instead of certifying mass', () => {
  for (const changes of [{ count: 4 }, { count: -1 }, { floorY: NaN }, { radiusM: 0 },
    { toleranceM: -1 }, { supportRadiusM: Infinity }, { particleMassKg: 0 }, { particleVolumeM3: NaN }])
    assert.throws(() => censusLiquidParticles({ ...input(), ...changes }));
  const args = input(); args.velocities[2] = Infinity;
  assert.throws(() => censusLiquidParticles(args), /nonfinite active/);
});
