import test from 'node:test';
import assert from 'node:assert/strict';
import {
  admittedFilmFieldStatusWords,
  analyzeFloorFilmFootprintCells,
  conciseAdmittedFilmFootprint,
  countDifferingRgbPixels,
  evaluateGameplayRetentionPour,
  evaluateOpticsFilmEvidence,
  fieldAt,
  measureAdmittedSceneFilmFootprint,
  packDiagnosticFilmPacketWords,
  pourIntent,
} from './glass-pour-gpu.mjs';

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

function retentionCheckpoints() {
  return [
    { stage: 'initial', film: { cellCount: 0, sampleCount: 0 }, inactiveSlots: 0 },
    {
      stage: 'afterPour', film: { cellCount: 2, sampleCount: 3, acceptedVolumeM3: 0.003 },
      inactiveSlots: 3, gameplayRetention: true, requestBitsAbsentMeansZero: true,
    },
    { stage: 'restEarly', film: { cellCount: 2, sampleCount: 3 }, inactiveSlots: 3 },
    { stage: 'restLate', film: { cellCount: 2, sampleCount: 3 }, inactiveSlots: 3 },
  ];
}

test('optics fail closed: lit scene nonBlackPixels alone are not floor-film proof', () => {
  const optics = evaluateOpticsFilmEvidence({
    required: true,
    imageCaptured: true,
    nonBlackPixels: 1200,
    dedicatedFilmHitPixels: 0,
  });
  assert.equal(optics.passed, false);
  assert.match(optics.failures.join(';'), /fail closed|dedicated film hit|paired/i);

  const pour = evaluateGameplayRetentionPour(retentionCheckpoints(), {
    requireGameplayRetentionFlag: true,
    forbidFixtureRequestBits: true,
    optics: {
      required: true,
      imageCaptured: true,
      nonBlackPixels: 1200,
      dedicatedFilmHitPixels: 0,
    },
  });
  assert.equal(pour.passed, false);
  assert.ok(pour.failures.some(f => /optics:/i.test(f)));
});

test('optics fail closed: suspended-water continuityWater/liquid proxies are not floor-film proof', () => {
  const optics = evaluateOpticsFilmEvidence({
    required: true,
    imageCaptured: true,
    filmHitPixels: 40,
    continuityWaterPixels: 25,
    liquidPixels: 15,
    nonBlackPixels: 0,
    dedicatedFilmHitPixels: 0,
  });
  assert.equal(optics.passed, false);
  assert.equal(optics.gates.refusedProxies.continuityWaterPixels, 25);
  assert.equal(optics.gates.refusedProxies.liquidPixels, 15);
  assert.equal(optics.gates.dedicatedAccepted, false);
  assert.equal(optics.gates.pairedAccepted, false);
});

test('optics accept dedicated film hit pixels without paired render', () => {
  const optics = evaluateOpticsFilmEvidence({
    required: true,
    imageCaptured: true,
    dedicatedFilmHitPixels: 3,
    nonBlackPixels: 0,
  });
  assert.equal(optics.passed, true);
  assert.equal(optics.gates.dedicatedAccepted, true);
});

test('optics accept same-pose paired ON/OFF with identical suspended field and qualifying diff', () => {
  const optics = evaluateOpticsFilmEvidence({
    required: true,
    imageCaptured: true,
    dedicatedFilmHitPixels: 0,
    paired: {
      opticsOnCaptured: true,
      opticsOffCaptured: true,
      samePose: true,
      identicalSuspendedField: true,
      differingPixels: 17,
      minDifferingPixels: 1,
    },
  });
  assert.equal(optics.passed, true);
  assert.equal(optics.gates.pairedAccepted, true);
});

test('optics reject incomplete paired evidence (pose/field/diff missing)', () => {
  const missingField = evaluateOpticsFilmEvidence({
    required: true,
    imageCaptured: true,
    paired: {
      opticsOnCaptured: true,
      opticsOffCaptured: true,
      samePose: true,
      identicalSuspendedField: false,
      differingPixels: 50,
      minDifferingPixels: 1,
    },
  });
  assert.equal(missingField.passed, false);

  const noDiff = evaluateOpticsFilmEvidence({
    required: true,
    imageCaptured: true,
    paired: {
      opticsOnCaptured: true,
      opticsOffCaptured: true,
      samePose: true,
      identicalSuspendedField: true,
      differingPixels: 0,
      minDifferingPixels: 1,
    },
  });
  assert.equal(noDiff.passed, false);
});

test('countDifferingRgbPixels ignores alpha and requires equal RGBA lengths', () => {
  const a = new Uint8ClampedArray([10, 20, 30, 255, 1, 2, 3, 255]);
  const b = new Uint8ClampedArray([10, 20, 30, 0, 9, 2, 3, 255]);
  assert.equal(countDifferingRgbPixels(a, b), 1);
  assert.throws(() => countDifferingRgbPixels(a, new Uint8Array(4)), /equal-length/);
});

const FOOTPRINT_VOL = Math.fround(1e-6);

test('admitted film footprint: current packet measurable; stale and count mismatch unmeasurable', () => {
  const cells = [
    { ix: 0, iz: 0, volumeM3: FOOTPRINT_VOL },
    { ix: 1, iz: 0, volumeM3: FOOTPRINT_VOL },
  ];
  const packetWords = packDiagnosticFilmPacketWords(cells, { maxCells: 4, revision: 1 });
  const current = measureAdmittedSceneFilmFootprint({
    packetWords,
    statusWords: admittedFilmFieldStatusWords({ cellCount: 2, sampleCount: 2, current: 1 }),
    sceneId: 'glass-liquid',
    maxCells: 4,
  });
  assert.equal(current.measurable, true);
  assert.equal(current.componentCount, 1);
  assert.equal(current.contactEdgeCount, 1);
  assert.equal(current.cellCount, 2);

  const stale = measureAdmittedSceneFilmFootprint({
    packetWords,
    statusWords: admittedFilmFieldStatusWords({ cellCount: 2, sampleCount: 2, current: 0 }),
    sceneId: 'glass-liquid',
    maxCells: 4,
  });
  assert.equal(stale.measurable, false);
  assert.equal(stale.reason, 'field-not-current');

  const mismatch = measureAdmittedSceneFilmFootprint({
    packetWords,
    statusWords: admittedFilmFieldStatusWords({ cellCount: 1, sampleCount: 2, current: 1 }),
    sceneId: 'glass-liquid',
    maxCells: 4,
  });
  assert.equal(mismatch.measurable, false);
  assert.equal(mismatch.reason, 'status-packet-cell-mismatch');
  assert.equal(mismatch.statusCellCount, 1);
  assert.equal(mismatch.packetCellCount, 2);

  const metric = conciseAdmittedFilmFootprint(current);
  assert.equal(metric.measurable, true);
  assert.equal('cells' in metric, false);
});

test('admitted film footprint: connected vs split share equal geometric volume', () => {
  const half = Math.fround(FOOTPRINT_VOL);
  const connectedCells = [
    { ix: 0, iz: 0, volumeM3: half },
    { ix: 1, iz: 0, volumeM3: half },
  ];
  const splitCells = [
    { ix: 0, iz: 0, volumeM3: half },
    { ix: 3, iz: 0, volumeM3: half },
  ];
  const connectedAnalysis = analyzeFloorFilmFootprintCells(connectedCells);
  const splitAnalysis = analyzeFloorFilmFootprintCells(splitCells);
  assert.equal(connectedAnalysis.measurable, true);
  assert.equal(splitAnalysis.measurable, true);
  assert.equal(connectedAnalysis.componentCount, 1);
  assert.equal(connectedAnalysis.contactEdgeCount, 1);
  assert.equal(connectedAnalysis.largestComponentCells, 2);
  assert.equal(splitAnalysis.componentCount, 2);
  assert.equal(splitAnalysis.contactEdgeCount, 0);
  assert.equal(splitAnalysis.largestComponentCells, 1);
  assert.equal(connectedAnalysis.geometricVolumeM3, splitAnalysis.geometricVolumeM3);
  assert.equal(connectedAnalysis.geometricVolumeM3, Math.fround(half + half));

  const identity = { maxCells: 4, revision: 1, sceneId: 'glass-liquid' };
  const connected = measureAdmittedSceneFilmFootprint({
    packetWords: packDiagnosticFilmPacketWords(connectedCells, identity),
    statusWords: admittedFilmFieldStatusWords({ cellCount: 2, sampleCount: 2, current: 1 }),
    ...identity,
  });
  const split = measureAdmittedSceneFilmFootprint({
    packetWords: packDiagnosticFilmPacketWords(splitCells, identity),
    statusWords: admittedFilmFieldStatusWords({ cellCount: 2, sampleCount: 2, current: 1 }),
    ...identity,
  });
  assert.equal(connected.measurable, true);
  assert.equal(split.measurable, true);
  assert.equal(connected.componentCount, 1);
  assert.equal(split.componentCount, 2);
  assert.equal(connected.geometricVolumeM3, split.geometricVolumeM3);
});
