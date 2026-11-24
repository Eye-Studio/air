import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldAt, pourIntent, measureFloorConnectedFilm } from './glass-pour-gpu.mjs';

test('pour trajectory lifts, rotates a quarter turn and settles without reducing solver steps', () => {
  assert.equal(pourIntent(0).linearVelocity.y, .12);
  assert.equal(pourIntent(.75).angularVelocity.z * 2, -Math.PI / 2);
  assert.deepEqual(pourIntent(2.75), {});
});

test('diagnostic field interpolation includes the last boundary and rejects points outside', () => {
  const field = new Float32Array(64);
  field.set([1, 1, 2, 2, 2, .5]); field.set([1, 1, 1], 12);
  for (let i = 0; i < 8; i++) field[32 + i * 4] = i % 2;
  assert.equal(fieldAt(field, [.25, .4, .7]), .25);
  assert.equal(fieldAt(field, [1, 1, 1]), 1);
  assert.equal(fieldAt(field, [-.1, .4, .7]), 0);
});

/** Analytic dense field helper for floor-film gates only. */
function denseField({ dims = [2, 2, 2], origin = [0, 0, 0], step = [1, 1, 1], iso = .5, fill }) {
  const [nx, ny, nz] = dims;
  const field = new Float32Array(32 + nx * ny * nz * 4);
  field.set([1, 1, nx, ny, nz, iso]);
  field.set(origin, 8);
  field.set(step, 12);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    field[32 + ((z * ny + y) * nx + x) * 4] = fill(x, y, z);
  }
  return field;
}

test('analytic connected floor film reports footprint and defensible volume bounds', () => {
  // Full 1×1×1 cube above floor with all corners occupied: exact volume 1.
  const field = denseField({ fill: () => 1 });
  const r = measureFloorConnectedFilm(field, {
    floorY: 0,
    absoluteToleranceM3: 1e-9,
    targetVolumeM3: 1,
    massWindowFraction: .02,
  });
  assert.equal(r.measurable, true);
  assert.equal(r.reason, null);
  assert.equal(r.connectedPuddleAccepted, true);
  assert.equal(r.components.occupiedCount, 1);
  assert.equal(r.components.floorContactingCount, 1);
  assert.equal(r.contactFootprint.nodeCount, 4);
  assert.equal(r.contactFootprint.areaM2, 4);
  assert.equal(r.occupiedVolume.converged, true);
  assert.ok(r.occupiedVolume.lowerVolumeM3 <= 1 && r.occupiedVolume.upperVolumeM3 >= 1);
  assert.equal(r.occupiedVolume.estimateLabel, 'converged-interval-midpoint');
  assert.ok(Number.isFinite(r.occupiedVolume.estimateM3));
  assert.equal(r.occupiedVolume.massWindowAccepted, true);
  assert.equal(r.occupiedVolume.upperBoundAloneAccepted, false);
});

test('analytic fragmented floor drops are rejected as a connected puddle', () => {
  // Two disjoint occupied pillars on the floor plane (x=0 and x=3).
  const field = denseField({
    dims: [4, 2, 2],
    fill: (x, y) => (y === 0 && (x === 0 || x === 3) ? 1 : 0),
  });
  const r = measureFloorConnectedFilm(field, { floorY: 0, targetVolumeM3: 1 });
  assert.equal(r.measurable, false);
  assert.equal(r.reason, 'fragmented-drops');
  assert.equal(r.connectedPuddleAccepted, false);
  assert.equal(r.occupiedVolume, null);
  assert.equal(r.contactFootprint, null);
  assert.equal(r.components.occupiedCount, 2);
  assert.equal(r.components.floorContactingCount, 2);
});

test('airborne drop plus floor film is fragmented and not a connected puddle', () => {
  const field = denseField({
    dims: [3, 3, 2],
    fill: (x, y) => {
      if (y === 0 && x === 0) return 1;
      if (y === 2 && x === 2) return 1;
      return 0;
    },
  });
  const r = measureFloorConnectedFilm(field, { floorY: 0 });
  assert.equal(r.reason, 'fragmented-drops');
  assert.equal(r.connectedPuddleAccepted, false);
  assert.equal(r.measurable, false);
});

test('floor outside published field is out-of-domain, not filled', () => {
  const field = denseField({ origin: [0, 10, 0], fill: () => 1 });
  const r = measureFloorConnectedFilm(field, { floorY: 0 });
  assert.equal(r.measurable, false);
  assert.equal(r.reason, 'out-of-domain');
  assert.equal(r.connectedPuddleAccepted, false);
  assert.equal(r.occupiedVolume, null);
});

test('upper volume bound alone never accepts a mass window', () => {
  // Thin occupied film: volume << target; even a small upper must not pass alone.
  const field = denseField({
    dims: [2, 2, 2],
    step: [.1, .1, .1],
    fill: (x, y) => (y === 0 ? 1 : 0),
  });
  const r = measureFloorConnectedFilm(field, {
    floorY: 0,
    absoluteToleranceM3: 1e-12,
    targetVolumeM3: 1,
    massWindowFraction: .02,
  });
  assert.equal(r.measurable, true);
  assert.equal(r.occupiedVolume.upperBoundAloneAccepted, false);
  assert.equal(r.occupiedVolume.massWindowAccepted, false);
  assert.equal(r.connectedPuddleAccepted, false);
  assert.ok(r.occupiedVolume.upperVolumeM3 < 1);
  assert.ok(r.occupiedVolume.lowerVolumeM3 < 1 * .98);
});
