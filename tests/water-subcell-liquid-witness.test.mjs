import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidGeometricSpec, reconstructLiquidGeometricReference } from '../engine/water/geometric-field.mjs';
import {
  SUBCELL_LIQUID_NEXT_MODEL_CONSTRAINTS,
  analyticSphereFloorCapVolumeM3,
  buildSubcellLiquidWitness,
  cellCenterPositiveNodePitchLimitM,
  particleOnF32Lattice,
} from '../engine/water/subcell-liquid-witness.mjs';

const f32 = Math.fround;
const spec = createLiquidGeometricSpec();
const pack = p => new Float32Array([...p, 1]);

test('authored glass pitch and influence erase a full isolated drop at cell-center phase',()=>{
  const authored=createLiquidGeometricSpec({influenceM:.016,particleVolumeM3:.008**3});
  const pitch=f32(.008);
  const w=buildSubcellLiquidWitness({spec:authored,pitch,
    particle:particleOnF32Lattice(pitch,[0,1,0],[.5,.5,.5]),floorY:0});
  assert.equal(w.analyticCapVolumeM3,w.analyticFullSphereM3);
  assert.equal(w.positiveNodeCount,0);
  assert.equal(w.vanished,true);
  assertEmptyOccupied(w.enclosure,w.analyticCapVolumeM3);
});

function assertConservative(enclosure) {
  assert.ok(enclosure.lowerVolumeM3 >= 0);
  assert.ok(enclosure.lowerVolumeM3 <= enclosure.upperVolumeM3);
  assert.ok(enclosure.uncertaintyM3 >= 0);
  if (enclosure.converged) assert.ok(enclosure.uncertaintyM3 <= 1e-9);
}

function assertEmptyOccupied(enclosure, analyticCapVolumeM3) {
  assert.equal(enclosure.lowerVolumeM3, 0);
  assert.ok(enclosure.upperVolumeM3 <= Number.MIN_VALUE);
  assert.ok(enclosure.upperVolumeM3 < analyticCapVolumeM3);
}

test('analytic floor cap matches the exact spherical-cap identities', () => {
  const r = 2;
  assert.equal(analyticSphereFloorCapVolumeM3(3, r, 0), 4 / 3 * Math.PI * 8);
  assert.equal(analyticSphereFloorCapVolumeM3(2, r, 0), 4 / 3 * Math.PI * 8);
  assert.equal(analyticSphereFloorCapVolumeM3(0, r, 0), 2 / 3 * Math.PI * 8);
  assert.equal(analyticSphereFloorCapVolumeM3(-2, r, 0), 0);
  assert.equal(analyticSphereFloorCapVolumeM3(-3, r, 0), 0);
  const height = 1.5;
  assert.equal(analyticSphereFloorCapVolumeM3(-.5, r, 0), Math.PI * height ** 2 * (3 * r - height) / 3);
  assert.equal(analyticSphereFloorCapVolumeM3(.5, r, 3), 0);
  const clipped = analyticSphereFloorCapVolumeM3(.5, r, 1);
  assert.ok(clipped > 0 && clipped < 4 / 3 * Math.PI * 8);
  assert.throws(() => analyticSphereFloorCapVolumeM3(0, 0), RangeError);
});

test('current isolated reconstruction remains radius minus distance on an f32 query', () => {
  const q = pack([f32(.002), 0, 0]);
  const field = reconstructLiquidGeometricReference(q, pack([0, 0, 0]), spec);
  assert.equal(field[0], f32(spec.radiusM - q[0]));
  assert.ok(field[0] > 0);
});

test('pitch below the cell-center limit keeps positive nodes and conservative occupied bounds', () => {
  const limit = cellCenterPositiveNodePitchLimitM(spec.radiusM);
  const pitch = f32(limit * .9);
  const particle = particleOnF32Lattice(pitch, [0, 0, 0], [.5, .5, .5]);
  const w = buildSubcellLiquidWitness({ spec, pitch, particle, floorY: 0 });
  assert.ok(pitch < limit);
  assert.ok(w.analyticCapVolumeM3 > 0);
  assert.ok(w.positiveNodeCount > 0);
  assert.equal(w.vanished, false);
  assert.equal(w.iso, 0);
  assertConservative(w.enclosure);
  assert.ok(w.enclosure.upperVolumeM3 > 0);
  assert.equal(w.enclosure.clipPlaneCount, 1);
});

test('pitch above the cell-center limit drops every positive node while the analytic cap stays finite', () => {
  const limit = cellCenterPositiveNodePitchLimitM(spec.radiusM);
  const pitch = f32(limit * 1.3);
  const particle = particleOnF32Lattice(pitch, [0, 0, 0], [.5, .5, .5]);
  const w = buildSubcellLiquidWitness({ spec, pitch, particle, floorY: 0 });
  assert.ok(pitch > limit);
  assert.ok(w.analyticCapVolumeM3 > 0);
  assert.ok(w.analyticCapVolumeM3 < w.analyticFullSphereM3);
  assert.equal(w.positiveNodeCount, 0);
  assert.ok(w.maxNodeScalar <= 0);
  assert.equal(w.vanished, true);
  assertConservative(w.enclosure);
  assertEmptyOccupied(w.enclosure, w.analyticCapVolumeM3);
  assert.equal(w.enclosure.initialAmbiguousCells, 0);
});

test('same coarse pitch on a lattice node still has a positive sample; only subcell phase vanishes', () => {
  const pitch = f32(cellCenterPositiveNodePitchLimitM(spec.radiusM) * 1.3);
  const heightIndex = 0;
  const aligned = buildSubcellLiquidWitness({
    spec, pitch, particle: particleOnF32Lattice(pitch, [0, heightIndex, 0], [0, .5, 0]), floorY: 0,
  });
  const escaped = buildSubcellLiquidWitness({
    spec, pitch, particle: particleOnF32Lattice(pitch, [0, heightIndex, 0], [.5, .5, .5]), floorY: 0,
  });
  assert.equal(aligned.particle[1], escaped.particle[1]);
  assert.equal(aligned.analyticCapVolumeM3, escaped.analyticCapVolumeM3);
  assert.ok(aligned.analyticCapVolumeM3 > 0);
  assert.ok(aligned.positiveNodeCount > 0);
  assert.equal(aligned.vanished, false);
  assert.ok(aligned.enclosure.upperVolumeM3 > 0);
  assert.equal(escaped.positiveNodeCount, 0);
  assert.equal(escaped.vanished, true);
  assertEmptyOccupied(escaped.enclosure, escaped.analyticCapVolumeM3);
});

test('translated subcell phases at a surviving height still vanish once the sphere sits in a coarse cell', () => {
  const pitch = f32(cellCenterPositiveNodePitchLimitM(spec.radiusM) * 1.3);
  const high = buildSubcellLiquidWitness({
    spec, pitch, particle: particleOnF32Lattice(pitch, [0, 1, 0], [.5, .5, .5]), floorY: 0,
  });
  assert.ok(high.particle[1] >= spec.radiusM);
  assert.equal(high.analyticCapVolumeM3, high.analyticFullSphereM3);
  assert.equal(high.positiveNodeCount, 0);
  assert.equal(high.vanished, true);
  assertEmptyOccupied(high.enclosure, high.analyticCapVolumeM3);
  const phases = [[0, .5, 0], [.5, .5, 0], [0, .5, .5], [.5, .5, .5]];
  const flags = phases.map(phase => buildSubcellLiquidWitness({
    spec, pitch, particle: particleOnF32Lattice(pitch, [0, 0, 0], phase), floorY: 0,
  }).vanished);
  assert.deepEqual(flags, [false, true, true, true]);
});

test('builder keeps current iso/radius and rejects non-canonical or iso-shifted requests', () => {
  assert.equal(SUBCELL_LIQUID_NEXT_MODEL_CONSTRAINTS.keepGeometricIso, 0);
  assert.equal(SUBCELL_LIQUID_NEXT_MODEL_CONSTRAINTS.missingPositiveNodesImpliesZeroOccupied, true);
  assert.equal(SUBCELL_LIQUID_NEXT_MODEL_CONSTRAINTS.cellCenterPitchMustStayBelow.timesRadius, 2 / Math.sqrt(3));
  const pitch = f32(spec.radiusM);
  assert.throws(() => buildSubcellLiquidWitness({ spec, pitch, particle: [0, 0, 0], iso: f32(-1e-4) }), RangeError);
  assert.throws(() => buildSubcellLiquidWitness({ spec, pitch: 0.1, particle: [0, 0, 0] }), RangeError);
  assert.throws(() => buildSubcellLiquidWitness({ spec, pitch, particle: [0, 0] }), RangeError);
  assert.throws(() => buildSubcellLiquidWitness({ spec, pitch: f32(2 ** -120), particle: [1, 0, 0] }), /bounded f32 lattice/);
  assert.throws(() => particleOnF32Lattice(.1, [0, 0, 0]), /canonical/);
  assert.throws(() => particleOnF32Lattice(pitch, [NaN, 0, 0]), /canonical/);
  assert.throws(() => particleOnF32Lattice(pitch, [0, 0, 0], [0, NaN, 0]), /canonical/);
});
