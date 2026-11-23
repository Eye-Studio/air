/**
 * Offline fail-closed Rocket pad browser timing receipt gate.
 * Consumer only: reads retained AB/result JSON; does not emit producers,
 * run browser/GPU, or treat HTTP 200 / ready / one HUD sample as acceptance.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Active point relief bank capabilities (RHI getReliefSourceStatus().current). */
export const POINT_RELIEF_BANKS = Object.freeze(['single-point-v3', 'point-pair-v3-v4']);

/**
 * Exact missing paired schema for accepted timing under an active point bank.
 * Existing one-shot fields are insufficient:
 * - metrics/evidence terrainResidency + framePerf context: one HUD/end snapshot
 * - qaRocketFrameReceipt.relief.publication + .current: one presentFrame boundary
 * - planetCameraRelief.generation: camera stream gen, not RHI timing cohort
 * framePerf GPU rings store ms only; context.reliefCurrent is overwritten latest.
 */
export const MISSING_PUBLICATION_COHORT_FIELD =
  'timing-window paired relief.publication + point-bank current across accepted GPU samples '
  + '(not one HUD/terrainResidency snapshot, not one qaRocketFrameReceipt)';

export const SCOPE =
  'offline fail-closed pad timing receipt; not GPU/visual/FPS/deploy acceptance';

const POINT_HOST_UNAVAILABLE = 'Point relief host unavailable';

function pickResidency(result) {
  return result?.metrics?.terrainResidency
    ?? result?.evidence?.terrainResidency
    ?? result?.ready?.terrainResidency
    ?? null;
}

function pickGpuFrame(result) {
  return result?.metrics?.gpuFrame
    ?? result?.evidence?.gpuFrame
    ?? result?.evidence?.snapshot?.gpuFrame
    ?? null;
}

function pickCameraRelief(residency, result) {
  return residency?.planetCameraRelief
    ?? result?.ready?.terrainResidency?.planetCameraRelief
    ?? null;
}

/**
 * Search only existing emitted shapes. Do not invent producers or promote
 * one-frame receipts into a timing cohort.
 * @returns {{ ok: boolean, evidence: object|null, missingField: string|null }}
 */
export function findPublicationCohortProof(result, { reliefCurrent, sampleCount } = {}) {
  // No retained browser AB schema pairs each accepted GPU sample (or closed
  // window) with RHI relief.publication + matching point bank current.
  const oneShot = result?.qaRocketFrameReceipt?.relief
    ?? result?.evidence?.qaRocketFrameReceipt?.relief
    ?? null;
  const residency = pickResidency(result);
  return {
    ok: false,
    evidence: {
      qaRocketFrameReceiptRelief: oneShot
        ? {
          publication: oneShot.publication ?? null,
          current: oneShot.current ?? null,
          state: oneShot.state ?? null,
          consumed: oneShot.consumed ?? null,
        }
        : null,
      terrainResidencyReliefCurrent: residency?.reliefCurrent ?? null,
      expectedReliefCurrent: reliefCurrent ?? null,
      expectedSampleCount: sampleCount ?? null,
      planetCameraReliefGeneration: pickCameraRelief(residency, result)?.generation ?? null,
    },
    missingField: MISSING_PUBLICATION_COHORT_FIELD,
  };
}

/**
 * Fail-closed evaluator for retained Rocket pad browser timing receipts.
 * @param {object} result retained A/B result JSON (e.g. A-baseline-result.json)
 */
export function evaluateRocketPadReliefReceipt(result) {
  const reasons = [];
  const residency = pickResidency(result);
  const camera = pickCameraRelief(residency, result);
  const reliefCurrent = residency?.reliefCurrent
    ?? result?.pose?.reliefCurrent
    ?? result?.ready?.context?.reliefCurrent
    ?? null;
  const gpuFrame = pickGpuFrame(result);
  const sampleCount = Number.isFinite(gpuFrame?.count) ? gpuFrame.count : 0;

  const fields = {
    httpStatus: result?.httpStatus ?? null,
    ok: result?.ok ?? null,
    coreReady: result?.coreReady ?? result?.ready?.coreReady ?? null,
    reflectionsFullyReady: result?.reflectionsFullyReady
      ?? result?.ready?.reflectionsFullyReady
      ?? null,
    reliefCurrent,
    reliefRequested: residency?.reliefRequested ?? null,
    reliefState: residency?.reliefState ?? null,
    viewReliefSchema: residency?.viewReliefSchema ?? null,
    planetCameraRelief: camera
      ? {
        error: camera.error ?? null,
        primaryPointActive: camera.primaryPointActive === true,
        cameraPointActive: camera.cameraPointActive === true,
        generation: camera.generation ?? null,
        readyKey: camera.readyKey ?? null,
        residentKey: camera.residentKey ?? null,
      }
      : null,
    gpuFrame: gpuFrame
      ? {
        count: gpuFrame.count ?? null,
        median: gpuFrame.median ?? null,
        p95: gpuFrame.p95 ?? null,
      }
      : null,
    qaRocketFrameReceiptRelief: result?.qaRocketFrameReceipt?.relief ?? null,
  };

  const insufficientAlone = {
    httpStatus200: result?.httpStatus === 200,
    okTrue: result?.ok === true,
    coreReady: fields.coreReady === true,
    reflectionsFullyReady: fields.reflectionsFullyReady === true,
  };

  if (camera?.error === POINT_HOST_UNAVAILABLE
      || String(camera?.error ?? '').includes(POINT_HOST_UNAVAILABLE)) {
    reasons.push(`point-host-unavailable: planetCameraRelief.error=${JSON.stringify(camera.error)}`);
  }

  if (camera?.primaryPointActive !== true) {
    reasons.push('inactive-point-bank: planetCameraRelief.primaryPointActive !== true');
  }

  if (!POINT_RELIEF_BANKS.includes(reliefCurrent)) {
    reasons.push(
      `inactive-point-relief-capability: reliefCurrent=${JSON.stringify(reliefCurrent)} `
      + `(need ${POINT_RELIEF_BANKS.join('|')})`,
    );
  }

  if (!(sampleCount >= 2) || !Number.isFinite(gpuFrame?.median)) {
    reasons.push(
      'timing-insufficient: metrics.gpuFrame needs count>=2 and finite median '
      + '(not HTTP/ready/one HUD sample)',
    );
  }

  const cohort = findPublicationCohortProof(result, { reliefCurrent, sampleCount });
  const missingFields = [];
  if (!cohort.ok) {
    missingFields.push(cohort.missingField);
    reasons.push(`missing-publication-cohort: ${cohort.missingField}`);
  }

  // Fail closed: never accept on HTTP/ready alone even if other reasons empty.
  if (reasons.length === 0
      && (insufficientAlone.httpStatus200 || insufficientAlone.okTrue
        || insufficientAlone.coreReady || insufficientAlone.reflectionsFullyReady)
      && camera?.primaryPointActive !== true) {
    reasons.push('insufficient-alone: httpStatus/ok/ready without active point bank');
  }

  return Object.freeze({
    accepted: reasons.length === 0,
    reasons: Object.freeze([...reasons]),
    missingFields: Object.freeze([...missingFields]),
    insufficientAlone: Object.freeze(insufficientAlone),
    fields: Object.freeze(fields),
    cohortEvidence: Object.freeze(cohort.evidence),
    scope: SCOPE,
  });
}

export function evaluateRocketPadReliefReceiptFile(path) {
  const raw = readFileSync(path, 'utf8');
  return evaluateRocketPadReliefReceipt(JSON.parse(raw));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const path = process.argv[2];
  if (!path) {
    console.error('usage: node tools/rocket-pad-relief-receipt.mjs <result.json>');
    process.exit(2);
  }
  const verdict = evaluateRocketPadReliefReceiptFile(path);
  console.log(JSON.stringify(verdict, null, 2));
  process.exit(verdict.accepted ? 0 : 1);
}
