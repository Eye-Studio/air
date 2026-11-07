import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { prepareCapturedHeightHierarchies } from '../tools/captured-height-hierarchies.mjs';
import { boundReliefPositionF32 } from '../tools/relief-position-envelope.mjs';
import { boundReliefRadialF32 } from '../tools/relief-radial-envelope.mjs';
import { prepareReliefCoreSourceCover, lookupReliefCoreSourceCover } from '../tools/relief-core-source-cover.mjs';
import { composeReliefWorldDomainFields as compose, assessReliefWorldFieldEvidence as assess } from '../tools/relief-world-domain-field.mjs';

function snapshot(height = 100) {
  const parent = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8)));
  const bytes = new Uint8Array(33 * 33 * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < 33 * 33; i++) view.setFloat32(i * 4, height, true);
  const field = createPointHeightField(bytes, { width: 33, height: 33, grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres', origin: [0, 1], step: [.01, -.01] }, { blendCells: 1 });
  return prepareCapturedHeightHierarchies(createPointRelief(parent, field, { radius: 6371000 }).gpuPacket(6371000));
}
const owned = snapshot();
function fixture() {
  const worldFrame = { radius: 6371000, cameraHeight: 1000, cameraPosition: [0, 0, 0], bodyCenter: [0, -2489465, -5864888.5] };
  const rows = ['normal', 'changed'].flatMap(group => ['leaf', 'hit-root-control', 'invalid', 'arithmetic-control'].map(kind => ({
    group, queryIndex: 7, leafIndex: kind === 'leaf' ? 0 : null, kind, expectedRoot: .5,
    origin: [-2, group === 'changed' ? 21 : 5, -31], direction: [1, Math.fround(.1), Math.fround(.1)],
    minimumT: kind === 'hit-root-control' ? .5 : 0, maximumT: kind === 'hit-root-control' ? .5 : 1,
  })));
  // These coordinates are a conditional synthetic projection, NOT evidence that
  // this world's ray maps into the actor source. Only the position box is derived.
  const projection = { rows: rows.map(row => {
    const position = boundReliefPositionF32(row).positionBox;
    return { positionFlag: 1, coordinateFlag: 1, positionLo: position.minimum, positionHi: position.maximum, coordinate: [15, 17, 15, 17] };
  }) };
  return { snapshot: owned, pointFrame: owned.sources.actor.frame, worldFrame, prepared: { count: rows.length, rows }, projection };
}
const flags = report => {
  assert.equal(report.requiresValidatedProjection, true);
  for (const key of ['canRejectRay', 'fieldCertificate', 'portableWgslCertificate', 'performanceAccepted']) assert.equal(report[key], false);
  assert.match(report.scope, /not GPU complete-field execution or skipping/);
};

test('owned constant source supports conditional positive normal/changed intervals and points', () => {
  const input = fixture(), report = compose(input);
  assert.deepEqual(report.all, { terrainRows: 4, supported: 4, positiveIntervals: 2, positivePoints: 2, positiveRootIntervals: 1 });
  assert.equal(report.normal.supported, 2); assert.equal(report.changed.supported, 2);
  assert.equal(report.sourceSha256, owned.logicalSha256);
  for (const row of report.rows.filter(row => row.field)) {
    assert.ok(row.height[0] <= 100 && row.height[1] >= 100);
    assert.ok(row.field[0] > 800); assert.equal(row.positiveInModel, true);
  }
  flags(report);
});

test('exact source/radial recomposition and strict threshold derivation retain ray correlation', () => {
  const input = fixture(), report = compose(input), cover = prepareReliefCoreSourceCover(owned);
  report.rows.forEach((row, i) => {
    if (row.threshold === null) return;
    const original = input.prepared.rows[i];
    const radial = boundReliefRadialF32(input.worldFrame, original);
    const reference = lookupReliefCoreSourceCover(cover, { x: [15, 17], y: [15, 17] }, radial.radial);
    assert.deepEqual(row.radial, radial.radial); assert.deepEqual(row.field, reference.field);
    assert.equal(row.threshold, Math.max(.05, Math.abs(original.maximumT) * 1e-6));
    assert.equal(row.positiveInModel, row.field !== null && row.field[0] > row.threshold);
  });
  for (const maximumT of [50000, 100000]) {
    const other = fixture(); other.prepared.rows[0].maximumT = maximumT;
    other.projection.rows[0].coordinateFlag = 0;
    const row = compose(other).rows[0];
    assert.equal(row.threshold, Math.max(.05, maximumT * 1e-6)); assert.equal(row.positiveInModel, false);
  }
});

test('unsupported/outside projections fall back and controls never become terrain positives', () => {
  const input = fixture();
  input.projection.rows[0] = { positionFlag: 1, coordinateFlag: 0 };
  input.projection.rows[1].coordinate = [0, 1, 15, 17];
  // Controls must be excluded without attempting projection or terrain math.
  input.projection.rows[2] = { positionFlag: 0, coordinateFlag: 0 };
  input.projection.rows[3] = { positionFlag: 0, coordinateFlag: 0 };
  const result = compose(input);
  assert.equal(result.rows[0].reason, 'GPU projection unresolved');
  assert.match(result.rows[1].reason, /Outside prepared/);
  for (const row of result.rows.slice(0, 4)) { assert.equal(row.field, null); assert.equal(row.positiveInModel, false); }
  assert.equal(result.all.terrainRows, 4); assert.equal(result.all.supported, 2);
  for (const row of result.rows.filter(r => ['invalid', 'arithmetic-control'].includes(r.kind))) {
    assert.equal(row.threshold, null); assert.equal(row.reason, 'Not a terrain query');
  }
  flags(result);
});

test('source ownership, frame generation and world-radius mismatches reject', () => {
  for (const edit of [x => { x.snapshot = { ...owned }; }, x => { x.pointFrame = snapshot(101).sources.actor.frame; x.pointFrame = Object.freeze(x.pointFrame.map((v, i) => i === 16 ? v + 1 : v)); },
    x => { x.pointFrame = new Float32Array(new SharedArrayBuffer(128)); }, x => { x.worldFrame.radius = 6371001; },
    x => { x.worldFrame.cameraHeight = Infinity; }, x => { x.worldFrame.bodyCenter = Array(3); }]) {
    const input = fixture(); edit(input); assert.throws(() => compose(input));
  }
});

test('malformed flags, intervals, rays and projection ranges reject rather than certify', () => {
  for (const edit of [x => { x.projection.rows[0].coordinateFlag = 2; },
    x => { x.projection.rows[0].positionFlag = 0; }, x => { x.projection.rows[0].coordinate = [17, 15, 15, 17]; },
    x => { x.projection.rows[0].positionLo = Array(3); }, x => { x.projection.rows[0].coordinate = Array(4); },
    x => { x.prepared.rows[0].direction = [0, 0, 0]; }, x => { x.prepared.rows[0].origin = Array(3); },
    x => { x.prepared.rows[0].minimumT = -1; }, x => { x.prepared.count--; }, x => { x.projection.rows.pop(); }]) {
    const input = fixture(); edit(input); assert.throws(() => compose(input));
  }
});

test('dense prepared terrain rows are mandatory; holes must not vanish from summaries', () => {
  const input = fixture(); delete input.prepared.rows[0];
  assert.throws(() => compose(input));
});

test('caller rays, projection ranges and frames remain unchanged', () => {
  const input = fixture(), before = JSON.stringify({ rows: input.prepared.rows, projection: input.projection, frame: input.pointFrame, world: input.worldFrame });
  const report = compose(input);
  assert.equal(JSON.stringify({ rows: input.prepared.rows, projection: input.projection, frame: input.pointFrame, world: input.worldFrame }), before);
  assert.throws(() => { report.rows[0].field[0] = -999; }, TypeError);
  assert.equal(JSON.stringify({ rows: input.prepared.rows, projection: input.projection, frame: input.pointFrame, world: input.worldFrame }), before);
});

function gateFixture() {
  const observation = () => ({ samples: 12, supported: 10, unresolved: 2,
    radialEscapes: 0, heightEscapes: 0, fieldEscapes: 0, unitWeightViolations: 0 });
  const summary = () => ({ terrainRows: 12, supported: 10, positiveIntervals: 4,
    positivePoints: 0, positiveRootIntervals: 0 });
  return { model: { normal: summary(), changed: { ...summary(), positivePoints: 4 } },
    observations: { normal: observation(), changed: observation() },
    overlap: { all: { events: 20, positiveEvents: 7, outsideEvents: 0, unsafePositiveEvents: 0 } }, stepFieldEscapes: 0 };
}

test('evidence gate separates safe all-unresolved evidence from nonvacuous success', () => {
  const input = gateFixture();
  for (const group of ['normal', 'changed']) {
    Object.assign(input.observations[group], { supported: 0, unresolved: 12 });
    Object.assign(input.model[group], { supported: 0, positiveIntervals: 0, positivePoints: 0 });
  }
  input.overlap.all.positiveEvents = 0;
  const before = JSON.stringify(input);
  assert.deepEqual(assess(input), { safetyPassed: true, nonVacuous: false, ok: false, performanceAccepted: false });
  assert.equal(JSON.stringify(input), before);
});

test('each missing support or overlap signal prevents vacuous gate success', () => {
  for (const edit of [x => { x.observations.normal.supported = 0; x.observations.normal.unresolved = 12; },
    x => { x.observations.changed.supported = 0; x.observations.changed.unresolved = 12; },
    x => { Object.assign(x.model.normal, { supported: 0, positiveIntervals: 0 }); },
    x => { Object.assign(x.model.changed, { supported: 0, positiveIntervals: 0, positivePoints: 0 }); },
    x => { x.model.normal.positiveIntervals = 0; }, x => { x.overlap.all.positiveEvents = 0; },
    x => { x.overlap.all.events = x.overlap.all.positiveEvents = 0; }]) {
    const input = gateFixture(); edit(input);
    const gate = assess(input); assert.equal(gate.safetyPassed, true); assert.equal(gate.nonVacuous, false); assert.equal(gate.ok, false);
  }
});

test('negative, malformed and inconsistent gate counters throw instead of passing', () => {
  const invalid = [-1, NaN, Infinity, .5, Number.MAX_SAFE_INTEGER + 1, undefined, '0'];
  for (const value of invalid) for (const edit of [x => { x.observations.normal.supported = value; },
    x => { x.observations.changed.fieldEscapes = value; }, x => { x.model.normal.positiveIntervals = value; },
    x => { x.overlap.all.positiveEvents = value; }, x => { x.stepFieldEscapes = value; }]) {
    const input = gateFixture(); edit(input); assert.throws(() => assess(input), TypeError);
  }
  for (const edit of [x => { x.observations.normal.unresolved++; },
    x => { x.model.normal.supported = 13; }, x => { x.model.changed.positivePoints = 10; },
    x => { x.model.normal.positiveRootIntervals = 5; }, x => { x.overlap.all.positiveEvents = 21; },
    x => { x.overlap.all.outsideEvents = 21; }, x => { x.overlap.all.unsafePositiveEvents = 8; },
    x => { x.stepFieldEscapes = 21; }, x => { delete x.observations.changed; }, x => { delete x.overlap.all; }]) {
    const input = gateFixture(); edit(input); assert.throws(() => assess(input), TypeError);
  }
});

test('known normal-root positives and every sampled safety violation fail; changed original-root points are allowed', () => {
  assert.deepEqual(assess(gateFixture()), { safetyPassed: true, nonVacuous: true, ok: true, performanceAccepted: false });
  for (const edit of [x => { x.model.normal.positivePoints = 1; }, x => { x.model.normal.positiveRootIntervals = 1; },
    ...['normal', 'changed'].flatMap(group => ['radialEscapes', 'heightEscapes', 'fieldEscapes', 'unitWeightViolations']
      .map(key => x => { x.observations[group][key] = 1; })),
    x => { x.overlap.all.outsideEvents = 1; }, x => { x.overlap.all.unsafePositiveEvents = 1; },
    x => { x.stepFieldEscapes = 1; }]) {
    const input = gateFixture(); edit(input);
    const gate = assess(input); assert.equal(gate.safetyPassed, false); assert.equal(gate.nonVacuous, true); assert.equal(gate.ok, false);
    assert.equal(gate.performanceAccepted, false);
  }
});
