import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldAt, pointInsideFieldGrid, pourIntent } from './glass-pour-gpu.mjs';
import {
  CLOCK_FRESHNESS,
  GEOMETRIC_FLOOR_TOLERANCE,
  POUR_FLOOR_CLASSES,
  assessGlassPourCompletion,
  assertGlassPourFloorCausality,
  classifyClockFreshness,
  classifyGlassPourFloorWitness,
  createGlassPourFloorFailureLatch,
  preserveGlassPourFloorRawCounts,
} from './helpers/glass-pour-floor-contract.mjs';

const fresh = (overrides = {}) => ({
  onFloor: 12,
  inVessel: 100,
  occupiedNodes: 0,
  centersUnderIso: 8,
  outsideVesselOnFloor: 4,
  colocatedOutsideVesselFloorBelowIso: 3,
  nodeCount: 8,
  finiteNodes: 8,
  writtenNodes: 8,
  surfaceFlags: 0,
  rootFlags: 0,
  clock: 4,
  expectedClock: 4,
  approximateMinimumNodes: 1000,
  nodeCapacity: 1048576,
  ...overrides,
});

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
  assert.equal(pointInsideFieldGrid(field, [.25, .4, .7]), true);
  assert.equal(pointInsideFieldGrid(field, [-.1, .4, .7]), false);
});

test('classifier distinguishes committed fresh finite floor geometry from failure modes', () => {
  const ok = classifyGlassPourFloorWitness(fresh());
  assert.equal(ok.kind, POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR);
  assert.equal(ok.committedFreshFiniteGeometry, true);
  assert.equal(ok.freshness, CLOCK_FRESHNESS.FRESH);
  assert.equal(ok.raw.onFloor, 12);
  assert.equal(classifyGlassPourFloorWitness(fresh({ onFloor: 0, colocatedOutsideVesselFloorBelowIso: 0 }))
    .kind, POUR_FLOOR_CLASSES.ZERO_FLOOR_WITNESS);
  assert.equal(classifyGlassPourFloorWitness(fresh({
    approximateMinimumNodes: 2000000, surfaceFlags: 1,
  })).kind, POUR_FLOOR_CLASSES.OVERFLOW);
  assert.equal(classifyGlassPourFloorWitness(fresh({ writtenNodes: 7 })).kind,
    POUR_FLOOR_CLASSES.DEFERRED_WORK);
  assert.equal(classifyGlassPourFloorWitness(fresh({ deferredWork: true })).kind,
    POUR_FLOOR_CLASSES.DEFERRED_WORK);
  assert.equal(classifyGlassPourFloorWitness(fresh({ surfaceFlags: 1 })).kind,
    POUR_FLOOR_CLASSES.PARTIAL_OR_STALE);
  assert.equal(classifyGlassPourFloorWitness(fresh({ finiteNodes: 7 })).kind,
    POUR_FLOOR_CLASSES.PARTIAL_OR_STALE);
});

test('vessel-only field with onFloor>0 does not classify as committed fresh geometry', () => {
  const vesselOnly = classifyGlassPourFloorWitness(fresh({
    onFloor: 40,
    inVessel: 40,
    outsideVesselOnFloor: 0,
    colocatedOutsideVesselFloorBelowIso: 0,
    centersUnderIso: 40,
    finiteNodes: 8,
  }));
  assert.equal(vesselOnly.kind, POUR_FLOOR_CLASSES.PARTIAL_OR_STALE);
  assert.equal(vesselOnly.committedFreshFiniteGeometry, false);
  assert.equal(vesselOnly.raw.colocatedOutsideVesselFloorBelowIso, 0);
});

test('stale feedback clock mismatches independently known expected clock', () => {
  const stale = classifyGlassPourFloorWitness(fresh({ clock: 3.5, expectedClock: 4 }));
  assert.equal(stale.kind, POUR_FLOOR_CLASSES.PARTIAL_OR_STALE);
  assert.equal(stale.freshness, CLOCK_FRESHNESS.STALE);
  assert.equal(classifyClockFreshness(stale.raw), CLOCK_FRESHNESS.STALE);
  const unknown = classifyGlassPourFloorWitness(fresh({ expectedClock: null }));
  assert.equal(unknown.kind, POUR_FLOOR_CLASSES.PARTIAL_OR_STALE);
  assert.equal(unknown.freshness, CLOCK_FRESHNESS.UNKNOWN);
  assert.equal(unknown.committedFreshFiniteGeometry, false);
});

test('positive co-located outside-vessel floor field fixture commits geometry only', () => {
  const field = new Float32Array(64);
  field.set([1, 1, 2, 2, 2, .5]);
  field.set([0, 0, 0], 8);
  field.set([1, 1, 1], 12);
  for (let i = 0; i < 8; i++) field[32 + i * 4] = 0.1;
  const point = [.25, GEOMETRIC_FLOOR_TOLERANCE * 0.5, .25];
  assert.equal(pointInsideFieldGrid(field, point), true);
  assert.ok(fieldAt(field, point) < field[5]);
  const ok = classifyGlassPourFloorWitness(fresh({
    onFloor: 1,
    outsideVesselOnFloor: 1,
    colocatedOutsideVesselFloorBelowIso: 1,
  }));
  assert.equal(ok.kind, POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR);
  assert.equal(ok.committedFreshFiniteGeometry, true);
  const incomplete = assessGlassPourCompletion({
    trajectoryComplete: false,
    classification: ok,
    failureLatched: false,
  });
  assert.equal(incomplete.geometryCommittedFresh, true);
  assert.equal(incomplete.pourComplete, false);
});

test('incomplete trajectory cannot be labelled pour complete', () => {
  const geometry = classifyGlassPourFloorWitness(fresh());
  const mid = assessGlassPourCompletion({
    trajectoryComplete: false,
    classification: geometry,
    failureLatched: false,
  });
  assert.equal(mid.pourComplete, false);
  assert.equal(mid.trajectoryComplete, false);
  const done = assessGlassPourCompletion({
    trajectoryComplete: true,
    classification: geometry,
    failureLatched: false,
  });
  assert.equal(done.pourComplete, true);
  const latched = assessGlassPourCompletion({
    trajectoryComplete: true,
    classification: geometry,
    failureLatched: true,
  });
  assert.equal(latched.pourComplete, false);
});

test('raw count preservation keeps diagnostic integers without inventing co-located zeros', () => {
  const raw = preserveGlassPourFloorRawCounts(fresh({ occupiedNodes: 0, centersUnderIso: 466 }));
  assert.equal(raw.occupiedNodes, 0);
  assert.equal(raw.centersUnderIso, 466);
  assert.equal(raw.onFloor, 12);
  assert.equal(raw.colocatedOutsideVesselFloorBelowIso, 3);
  const unknownSpatial = preserveGlassPourFloorRawCounts(fresh({
    colocatedOutsideVesselFloorBelowIso: null,
    outsideVesselOnFloor: null,
  }));
  assert.equal(unknownSpatial.colocatedOutsideVesselFloorBelowIso, null);
  assert.equal(unknownSpatial.outsideVesselOnFloor, null);
  assert.throws(() => preserveGlassPourFloorRawCounts({ onFloor: -1 }), /onFloor/);
  assert.throws(() => preserveGlassPourFloorRawCounts({ onFloor: 1, clock: NaN }), /clock/);
});

test('causality rejects geometry success without co-located spill field or known-fresh publication', () => {
  assert.doesNotThrow(() => assertGlassPourFloorCausality(classifyGlassPourFloorWitness(fresh())));
  assert.throws(() => assertGlassPourFloorCausality({
    kind: POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR,
    raw: preserveGlassPourFloorRawCounts(fresh({ onFloor: 0, colocatedOutsideVesselFloorBelowIso: 0 })),
  }), /onFloor/);
  assert.throws(() => assertGlassPourFloorCausality({
    kind: POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR,
    raw: preserveGlassPourFloorRawCounts(fresh({ colocatedOutsideVesselFloorBelowIso: 0 })),
  }), /colocated/);
  assert.throws(() => assertGlassPourFloorCausality({
    kind: POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR,
    raw: preserveGlassPourFloorRawCounts(fresh({ expectedClock: null })),
  }), /clock/);
  assert.throws(() => assertGlassPourFloorCausality({
    kind: POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR,
    raw: preserveGlassPourFloorRawCounts(fresh({ finiteNodes: 7 })),
  }), /finite/);
  assert.throws(() => assertGlassPourFloorCausality({
    kind: POUR_FLOOR_CLASSES.OVERFLOW,
    raw: preserveGlassPourFloorRawCounts(fresh()),
  }), /overflow/);
  assert.doesNotThrow(() => assertGlassPourFloorCausality(
    classifyGlassPourFloorWitness(fresh({ onFloor: 0, colocatedOutsideVesselFloorBelowIso: 0 }))));
});

test('latched failure survives a later retained coherent-looking publication', () => {
  const latch = createGlassPourFloorFailureLatch();
  const overflow = classifyGlassPourFloorWitness(fresh({
    approximateMinimumNodes: 2_000_000, surfaceFlags: 1, onFloor: 440,
  }));
  const afterOverflow = latch.observe(overflow);
  assert.equal(afterOverflow.latched, true);
  assert.equal(afterOverflow.failure.kind, POUR_FLOOR_CLASSES.OVERFLOW);
  assert.equal(afterOverflow.acceptsCommittedFresh, false);
  const retained = classifyGlassPourFloorWitness(fresh({ onFloor: 440 }));
  assert.equal(retained.kind, POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR);
  const afterRetained = latch.observe(retained);
  assert.equal(afterRetained.latched, true);
  assert.equal(afterRetained.failure.kind, POUR_FLOOR_CLASSES.OVERFLOW);
  assert.equal(afterRetained.acceptsCommittedFresh, false);
  assert.equal(afterRetained.current.kind, POUR_FLOOR_CLASSES.COMMITTED_FRESH_FINITE_FLOOR);
  const clean = createGlassPourFloorFailureLatch().observe(retained);
  assert.equal(clean.acceptsCommittedFresh, true);
});
