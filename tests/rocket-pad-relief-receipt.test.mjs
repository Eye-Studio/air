import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import {
  evaluateRocketPadReliefReceipt,
  evaluateRocketPadReliefReceiptFile,
  MISSING_PUBLICATION_COHORT_FIELD,
  POINT_RELIEF_BANKS,
} from '../tools/rocket-pad-relief-receipt.mjs';

const A_BASELINE =
  'D:/Air-QA-Temp-20261120/rocket-qa-pad-browser-ab-2026-11-20T16-29-48-126Z/A-baseline-result.json';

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
      terrainResidency: {
        reliefCurrent: 'single-point-v3',
        reliefState: 'ready',
        viewReliefSchema: 3,
        planetCameraRelief: {
          error: null,
          primaryPointActive: true,
          cameraPointActive: true,
          generation: 4,
        },
      },
      gpuFrame: { count: 120, median: 10.1, p95: 11.2 },
    },
  });
  assert.equal(verdict.accepted, false);
  assert.ok(POINT_RELIEF_BANKS.includes(verdict.fields.reliefCurrent));
  assert.equal(verdict.fields.planetCameraRelief.primaryPointActive, true);
  assert.equal(verdict.fields.gpuFrame.count, 120);
  assert.ok(verdict.reasons.some(r => r.startsWith('missing-publication-cohort:')));
  assert.deepEqual(verdict.missingFields, [MISSING_PUBLICATION_COHORT_FIELD]);
  // One qaRocketFrameReceipt is recorded as evidence, not as cohort proof.
  assert.equal(verdict.cohortEvidence.qaRocketFrameReceiptRelief.publication, 9);
});
