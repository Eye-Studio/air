import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import {
  evaluateRocketPadReliefReceipt,
  evaluateRocketPadReliefReceiptFile,
  MISSING_PUBLICATION_COHORT_FIELD,
  POINT_RELIEF_BANKS,
  summarizeCorrelationGpuFrameMs,
} from '../tools/rocket-pad-relief-receipt.mjs';

const A_BASELINE =
  'D:/Air-QA-Temp-20261120/rocket-qa-pad-browser-ab-2026-11-20T16-29-48-126Z/A-baseline-result.json';

function pointResidency(overrides = {}) {
  return {
    reliefCurrent: 'single-point-v3',
    reliefState: 'ready',
    viewReliefSchema: 3,
    planetCameraRelief: {
      error: null,
      primaryPointActive: true,
      cameraPointActive: true,
      generation: 4,
    },
    ...overrides,
  };
}

function cohortSample(gpuFrameMs, contextOverrides = {}) {
  return {
    sequence: 0,
    gpuFrameMs,
    gpuPassMs: {},
    gpuPassTruncated: false,
    context: {
      reliefCurrent: 'single-point-v3',
      reliefPublication: 7,
      actualSceneDraw: true,
      ...contextOverrides,
    },
    phases: null,
  };
}

test('A-baseline retained receipt rejects: point host unavailable', () => {
  assert.equal(existsSync(A_BASELINE), true, 'retained A-baseline path must exist');
  const verdict = evaluateRocketPadReliefReceiptFile(A_BASELINE);
  assert.equal(verdict.accepted, false);
  assert.ok(verdict.reasons.some(r => r.startsWith('point-host-unavailable:')));
  assert.equal(verdict.fields.planetCameraRelief?.primaryPointActive, false);
  assert.equal(verdict.fields.planetCameraRelief?.error, 'Point relief host unavailable');
  assert.equal(verdict.fields.reliefCurrent, 'regional-v1');
  assert.ok(verdict.insufficientAlone.httpStatus200);
  assert.ok(verdict.insufficientAlone.okTrue);
  assert.ok(verdict.insufficientAlone.coreReady);
  assert.ok(verdict.missingFields.includes(MISSING_PUBLICATION_COHORT_FIELD));
});

test('HTTP 200 / ok / ready alone never accepts', () => {
  const verdict = evaluateRocketPadReliefReceipt({
    ok: true,
    httpStatus: 200,
    coreReady: true,
    reflectionsFullyReady: true,
    ready: { coreReady: true, reflectionsFullyReady: true },
  });
  assert.equal(verdict.accepted, false);
  assert.ok(verdict.reasons.some(r => r.startsWith('inactive-point-bank:')));
  assert.ok(verdict.reasons.some(r => r.startsWith('timing-insufficient:')));
  assert.ok(verdict.reasons.some(r => r.startsWith('missing-publication-cohort:')));
});

test('one HUD sample + regional bank rejects (not accepted timing)', () => {
  const verdict = evaluateRocketPadReliefReceipt({
    ok: true,
    httpStatus: 200,
    metrics: {
      terrainResidency: {
        reliefCurrent: 'regional-v1',
        reliefState: 'unrequested',
        viewReliefSchema: 1,
        planetCameraRelief: {
          error: null,
          primaryPointActive: false,
          cameraPointActive: false,
          generation: 1,
        },
      },
      gpuFrame: { count: 1, median: 12.5, p95: 12.5 },
    },
  });
  assert.equal(verdict.accepted, false);
  assert.ok(verdict.reasons.some(r => r.startsWith('timing-insufficient:')));
  assert.ok(verdict.reasons.some(r => r.startsWith('inactive-point-relief-capability:')));
});

test('active point flags + multi-sample timings still reject without paired cohort field', () => {
  const verdict = evaluateRocketPadReliefReceipt({
    ok: true,
    httpStatus: 200,
    qaRocketFrameReceipt: {
      relief: {
        publication: 9,
        current: 'single-point-v3',
        state: 'ready',
        consumed: true,
      },
      viewReliefSchema: 3,
    },
    metrics: {
      terrainResidency: pointResidency(),
      gpuFrame: { count: 120, median: 10.1, p95: 11.2 },
    },
  });
  assert.equal(verdict.accepted, false);
  assert.ok(POINT_RELIEF_BANKS.includes(verdict.fields.reliefCurrent));
  assert.equal(verdict.fields.planetCameraRelief.primaryPointActive, true);
  assert.equal(verdict.fields.aggregateGpuFrame.count, 120);
  assert.equal(verdict.fields.gpuFrame, null);
  assert.ok(verdict.reasons.some(r => r.startsWith('missing-publication-cohort:')));
  assert.deepEqual(verdict.missingFields, [MISSING_PUBLICATION_COHORT_FIELD]);
  assert.equal(verdict.cohortEvidence.qaRocketFrameReceiptRelief.publication, 9);
});

test('homogeneous correlation window accepts and reports times from that window only', () => {
  const samples = [
    cohortSample(10),
    cohortSample(12),
    cohortSample(14),
  ];
  const window = summarizeCorrelationGpuFrameMs(samples);
  const verdict = evaluateRocketPadReliefReceipt({
    ok: true,
    httpStatus: 200,
    metrics: {
      terrainResidency: pointResidency(),
      // Deliberately different aggregate median — must not be used when cohort exists.
      gpuFrame: { count: 120, median: 99.9, p95: 120 },
      gpuTimingCorrelation: { capacity: 120, count: 3, dropped: 0, samples },
    },
  });
  assert.equal(verdict.accepted, true);
  assert.deepEqual(verdict.reasons, []);
  assert.deepEqual(verdict.missingFields, []);
  assert.equal(verdict.fields.gpuFrame.source, 'gpuTimingCorrelation.samples');
  assert.equal(verdict.fields.gpuFrame.count, 3);
  assert.equal(verdict.fields.gpuFrame.median, window.median);
  assert.equal(verdict.fields.gpuFrame.p95, window.p95);
  assert.equal(verdict.fields.gpuFrame.median, 12);
  assert.notEqual(verdict.fields.gpuFrame.median, 99.9);
  assert.equal(verdict.fields.reliefPublication, 7);
  assert.equal(verdict.fields.aggregateGpuFrame.median, 99.9);
});

test('mixed publication / current / skipped / stale / legacy correlation windows reject', () => {
  const base = {
    ok: true,
    httpStatus: 200,
    metrics: {
      terrainResidency: pointResidency(),
      gpuFrame: { count: 3, median: 10, p95: 11 },
    },
  };

  const mixedPub = evaluateRocketPadReliefReceipt({
    ...base,
    metrics: {
      ...base.metrics,
      gpuTimingCorrelation: {
        capacity: 8,
        count: 2,
        dropped: 0,
        samples: [
          cohortSample(10, { reliefPublication: 7 }),
          cohortSample(11, { reliefPublication: 8 }),
        ],
      },
    },
  });
  assert.equal(mixedPub.accepted, false);
  assert.ok(mixedPub.reasons.some(r => r.startsWith('mixed-publication-cohort:')));

  const mixedBank = evaluateRocketPadReliefReceipt({
    ...base,
    metrics: {
      ...base.metrics,
      gpuTimingCorrelation: {
        capacity: 8,
        count: 2,
        dropped: 0,
        samples: [
          cohortSample(10, { reliefCurrent: 'single-point-v3' }),
          cohortSample(11, { reliefCurrent: 'point-pair-v3-v4' }),
        ],
      },
    },
  });
  assert.equal(mixedBank.accepted, false);
  assert.ok(mixedBank.reasons.some(r => r.startsWith('mixed-publication-cohort:')));

  const skipped = evaluateRocketPadReliefReceipt({
    ...base,
    metrics: {
      ...base.metrics,
      gpuTimingCorrelation: {
        capacity: 8,
        count: 2,
        dropped: 0,
        samples: [
          cohortSample(10),
          cohortSample(11, { actualSceneDraw: false }),
        ],
      },
    },
  });
  assert.equal(skipped.accepted, false);
  assert.ok(skipped.reasons.some(r => r.startsWith('skipped-scene-draw:')));

  const stale = evaluateRocketPadReliefReceipt({
    ...base,
    metrics: {
      ...base.metrics,
      gpuTimingCorrelation: {
        capacity: 8,
        count: 2,
        dropped: 0,
        samples: [
          cohortSample(10, { reliefPublication: 0 }),
          cohortSample(11, { reliefPublication: 0 }),
        ],
      },
    },
  });
  assert.equal(stale.accepted, false);
  assert.ok(stale.reasons.some(r => r.startsWith('stale-publication:')));

  const legacy = evaluateRocketPadReliefReceipt({
    ...base,
    metrics: {
      ...base.metrics,
      gpuTimingCorrelation: {
        capacity: 8,
        count: 2,
        dropped: 0,
        samples: [
          {
            sequence: 0,
            gpuFrameMs: 10,
            gpuPassMs: {},
            gpuPassTruncated: false,
            context: { reliefCurrent: 'single-point-v3' },
            phases: null,
          },
          cohortSample(11),
        ],
      },
    },
  });
  assert.equal(legacy.accepted, false);
  assert.ok(legacy.reasons.some(r => r.startsWith('missing-publication-cohort:')));
  assert.ok(legacy.missingFields.includes(MISSING_PUBLICATION_COHORT_FIELD));
});
