import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { packSparseRayFixture } from './sparse-ray-fixtures.mjs';
import {
  decodeCommittedSparseField,
  scanSparseFloorAdjacentOccupied,
  FLOOR_WITNESS_DEFAULT_CONTROLS,
} from './glass-sparse-floor-witness.mjs';
import {
  selectFloorVerticalRaySites,
  referenceFloorVerticalRayProbes,
} from './glass-sparse-floor-ray.mjs';

const scene = createGlassLiquidScene();
const dims = scene.dimensions;
const floorY = scene.floorY;

test('decodeCommittedSparseField accepts packed publication bytes', () => {
  const { words, status } = packSparseRayFixture([], { pitch: 0.008, tileCells: 2 });
  const bytes = words.buffer.slice(words.byteOffset, words.byteOffset + words.byteLength);
  const decoded = decodeCommittedSparseField(bytes, status.buffer);
  assert.equal(decoded.publication.length, words.length);
  assert.deepEqual([...decoded.status], [...status]);
});

test('decodeCommittedSparseField rejects truncated or bad status', () => {
  const { words, status } = packSparseRayFixture([{ xyz: [0, 0, 0], phi: () => -1 }]);
  const bytes = words.buffer.slice(words.byteOffset, words.byteOffset + words.byteLength);
  assert.throws(() => decodeCommittedSparseField(bytes.slice(0, 8), status.buffer), /length/);
  assert.throws(() => decodeCommittedSparseField(bytes, new ArrayBuffer(8)), /status/);
});

test('empty committed field: dry control passes, no floor-adjacent outside evidence', () => {
  const { words, status } = packSparseRayFixture([], { pitch: 0.008, tileCells: 8 });
  const report = scanSparseFloorAdjacentOccupied(words, status, { floorY, glassDimensions: dims });
  assert.equal(report.outsideVesselFloorAdjacent.positiveCells, 0);
  assert.equal(report.liquidPuddleIndicated, false);
  assert.equal(report.puddleClaim, false);
  assert.equal(report.verticalRayProbe, 'not-run');
  assert.ok(report.controls.dry.pass);
  assert.ok(report.controls.empty.pass);
});

test('floor band isolates iso-positive scalar outside glass, not fixture totals', () => {
  const pitch = 0.008;
  const band = pitch;
  const yIndex = Math.floor((floorY + band * 0.5) / pitch);
  const { words, status } = packSparseRayFixture([{
    xyz: [0, yIndex, 0],
    phi: (_x, y, z) => (y >= floorY && y <= floorY + band && Math.hypot(_x, z) > 0.06 ? 0.25 : -0.5),
  }], { pitch, tileCells: 8 });
  const report = scanSparseFloorAdjacentOccupied(words, status, {
    floorY, glassDimensions: dims, floorBandM: band, dryControl: FLOOR_WITNESS_DEFAULT_CONTROLS.dry,
  });
  assert.ok(report.outsideVesselFloorAdjacent.positiveCells > 0);
  assert.ok(report.outsideVesselFloorAdjacent.maxPhi > 0);
  assert.ok(report.controls.dry.pass);
  assert.equal(report.liquidPuddleIndicated, true);
  assert.equal(report.puddleClaim, false);
  assert.ok(report.outsideVesselFloorAdjacent.locations.length > 0);
  assert.equal(report.footprint.bandM, Math.fround(band));
});

test('dry control failure suppresses puddle indication even with positive floor cells', () => {
  const pitch = 0.008;
  const yIndex = Math.floor((floorY + pitch * 0.5) / pitch);
  const dryControl = [0.05, -0.006, 0.05];
  const { words, status } = packSparseRayFixture([{
    xyz: [0, yIndex, 0],
    phi: (x, y, z) => {
      if (Math.hypot(x - dryControl[0], y - dryControl[1], z - dryControl[2]) < pitch * 0.5) return 0.3;
      if (Math.hypot(x, z) > 0.06 && y >= floorY) return 0.2;
      return -1;
    },
  }], { pitch, tileCells: 8 });
  const report = scanSparseFloorAdjacentOccupied(words, status, {
    floorY, glassDimensions: dims, dryControl,
  });
  assert.ok(report.outsideVesselFloorAdjacent.positiveCells > 0);
  assert.equal(report.controls.dry.pass, false);
  assert.equal(report.liquidPuddleIndicated, false);
});

test('in-vessel cavity cells do not count as outside floor evidence', () => {
  const pitch = 0.008;
  const yIndex = 0;
  const { words, status } = packSparseRayFixture([{
    xyz: [0, yIndex, 0],
    phi: (x, y, z) => (Math.hypot(x, z) < 0.03 && y >= 0.004 && y <= 0.012 ? 0.4 : -0.5),
  }], { pitch, tileCells: 8 });
  const report = scanSparseFloorAdjacentOccupied(words, status, { floorY, glassDimensions: dims });
  assert.equal(report.outsideVesselFloorAdjacent.positiveCells, 0);
});

test('vertical site picker requires trilinear-positive floor samples, not peakPhi alone', () => {
  const pitch = 0.008;
  const band = pitch;
  const yIndex = Math.floor((floorY + band * 0.5) / pitch);
  const { words, status } = packSparseRayFixture([{
    xyz: [0, yIndex, 0],
    phi: (_x, y, z) => (y >= floorY && y <= floorY + band && Math.hypot(_x, z) > 0.06 ? 0.25 : -0.5),
  }], { pitch, tileCells: 8 });
  const report = scanSparseFloorAdjacentOccupied(words, status, {
    floorY, glassDimensions: dims, floorBandM: band,
  });
  assert.ok(report.outsideVesselFloorAdjacent.positiveCells > 0);
  assert.ok(report.outsideVesselFloorAdjacent.locations[0].bounds);
  const plan = selectFloorVerticalRaySites(words, status, report, { maxProbes: 4 });
  assert.ok(plan.evidence.length > 0);
  for (const site of plan.evidence) {
    assert.ok(site.scalarAtBand > 0);
    assert.ok(Math.hypot(site.xz[0], site.xz[1]) > 0.06);
  }
});

test('CPU vertical probes: dry miss, evidence hit above floor, scan evidence retained on miss', () => {
  const pitch = 0.008;
  const band = pitch;
  const yIndex = Math.floor((floorY + band * 0.5) / pitch);
  const { words, status } = packSparseRayFixture([{
    xyz: [0, yIndex, 0],
    phi: (_x, y, z) => (y >= floorY && y <= floorY + band && Math.hypot(_x, z) > 0.06 ? 0.25 : -0.5),
  }], { pitch, tileCells: 8 });
  const report = scanSparseFloorAdjacentOccupied(words, status, {
    floorY, glassDimensions: dims, floorBandM: band,
    dryControl: FLOOR_WITNESS_DEFAULT_CONTROLS.dry,
  });
  const plan = selectFloorVerticalRaySites(words, status, report, { maxProbes: 2 });
  const probes = referenceFloorVerticalRayProbes(words, status, plan);
  assert.equal(probes.counts.dryMiss, true);
  assert.ok(report.outsideVesselFloorAdjacent.positiveCells > 0);
  if (probes.counts.aboveFloorHits > 0) {
    assert.ok(probes.evidence.some(r => r.aboveFloor));
    assert.equal(probes.evidence.some(r => r.belowFloor), false);
  }
  assert.equal(report.puddleClaim, false);
});

test('scan without verticalRays keeps verticalRayProbe not-run marker', () => {
  const { words, status } = packSparseRayFixture([], { pitch: 0.008, tileCells: 4 });
  const report = scanSparseFloorAdjacentOccupied(words, status, { floorY, glassDimensions: dims });
  assert.equal(report.verticalRayProbe, 'not-run');
});