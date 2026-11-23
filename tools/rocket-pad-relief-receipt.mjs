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
 * Required cohort schema on gpuTimingCorrelation.samples[].context:
 * reliefPublication (RHI publication generation) + point-bank reliefCurrent +
 * actualSceneDraw. One HUD / qaRocketFrameReceipt / metrics.gpuFrame alone
 * cannot prove the timing window.
 */
export const MISSING_PUBLICATION_COHORT_FIELD =
  'gpuTimingCorrelation.samples window with paired reliefPublication + point-bank reliefCurrent '
  + '+ actualSceneDraw (not one HUD/terrainResidency snapshot, not one qaRocketFrameReceipt, '
  + 'not metrics.gpuFrame alone)';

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

function pickGpuTimingCorrelation(result) {
  return result?.metrics?.gpuTimingCorrelation
    ?? result?.evidence?.gpuTimingCorrelation
    ?? result?.evidence?.snapshot?.gpuTimingCorrelation
    ?? result?.gpuTimingCorrelation
    ?? null;
}

function pickCameraRelief(residency, result) {
  return residency?.planetCameraRelief
    ?? result?.ready?.terrainResidency?.planetCameraRelief
    ?? null;
}

function quantileSorted(sorted, length, q) {
  if (length <= 0) return NaN;
  if (length === 1) return sorted[0];
  const clamped = q <= 0 ? 0 : (q >= 1 ? 1 : q);
  const pos = (length - 1) * clamped;
  const lo = pos | 0;
  const hi = lo + 1 < length ? lo + 1 : lo;
  if (hi === lo) return sorted[lo];
  const t = pos - lo;
  return sorted[lo] * (1 - t) + sorted[hi] * t;
}

/** Percentiles from the exact correlation sample window only — never merge rings. */
export function summarizeCorrelationGpuFrameMs(samples) {
  if (!Array.isArray(samples) || samples.length === 0) {
    return { count: 0, median: NaN, p95: NaN };
  }
  const values = [];
  for (const sample of samples) {
    const ms = +sample?.gpuFrameMs;
    if (!Number.isFinite(ms) || ms < 0) {
      return { count: 0, median: NaN, p95: NaN };
    }
    values.push(ms);
  }
  values.sort((a, b) => a - b);
  return {
    count: values.length,
    median: quantileSorted(values, values.length, 0.5),
    p95: quantileSorted(values, values.length, 0.95),
  };
}

function oneShotReliefEvidence(result) {
  const oneShot = result?.qaRocketFrameReceipt?.relief
    ?? result?.evidence?.qaRocketFrameReceipt?.relief
    ?? null;
  return oneShot
    ? {
      publication: oneShot.publication ?? null,
      current: oneShot.current ?? null,
      state: oneShot.state ?? null,
      consumed: oneShot.consumed ?? null,
    }
    : null;
}

/**
 * Fail-closed publication cohort over gpuTimingCorrelation.samples.
 * Homogeneous positive reliefPublication + point-bank current + actual draw only.
 * @returns {{ ok: boolean, evidence: object|null, missingField: string|null, reason: string|null, windowGpuFrame: object|null }}
 */
export function findPublicationCohortProof(result, { reliefCurrent, sampleCount } = {}) {
  const corr = pickGpuTimingCorrelation(result);
  const samples = Array.isArray(corr?.samples) ? corr.samples : null;
  const residency = pickResidency(result);
  const baseEvidence = {
    qaRocketFrameReceiptRelief: oneShotReliefEvidence(result),
    terrainResidencyReliefCurrent: residency?.reliefCurrent ?? null,
    expectedReliefCurrent: reliefCurrent ?? null,
    expectedSampleCount: sampleCount ?? null,
    planetCameraReliefGeneration: pickCameraRelief(residency, result)?.generation ?? null,
    correlationCount: corr?.count ?? null,
    correlationSampleLength: samples?.length ?? null,
  };

  if (!samples || samples.length < 2
      || !Number.isFinite(corr?.count)
      || corr.count !== samples.length) {
    return {
      ok: false,
      evidence: baseEvidence,
      missingField: MISSING_PUBLICATION_COHORT_FIELD,
      reason: 'missing-publication-cohort',
      windowGpuFrame: null,
    };
  }

  let publication = null;
  let current = null;
  for (let i = 0; i < samples.length; i++) {
    const ctx = samples[i]?.context;
    if (!ctx || typeof ctx !== 'object') {
      return {
        ok: false,
        evidence: { ...baseEvidence, legacyIndex: i },
        missingField: MISSING_PUBLICATION_COHORT_FIELD,
        reason: 'legacy-missing-context',
        windowGpuFrame: null,
      };
    }
    const pub = ctx.reliefPublication;
    const bank = ctx.reliefCurrent;
    const drew = ctx.actualSceneDraw;
    if (!Number.isSafeInteger(pub) || typeof bank !== 'string' || typeof drew !== 'boolean') {
      return {
        ok: false,
        evidence: { ...baseEvidence, legacyIndex: i, context: ctx },
        missingField: MISSING_PUBLICATION_COHORT_FIELD,
        reason: 'legacy-missing-cohort-fields',
        windowGpuFrame: null,
      };
    }
    if (!(pub > 0)) {
      return {
        ok: false,
        evidence: { ...baseEvidence, staleIndex: i, reliefPublication: pub },
        missingField: null,
        reason: `stale-publication: reliefPublication=${pub} at sample ${i}`,
        windowGpuFrame: null,
      };
    }
    if (!POINT_RELIEF_BANKS.includes(bank)) {
      return {
        ok: false,
        evidence: { ...baseEvidence, inactiveIndex: i, reliefCurrent: bank },
        missingField: null,
        reason: `inactive-point-relief-capability: sample reliefCurrent=${JSON.stringify(bank)}`,
        windowGpuFrame: null,
      };
    }
    if (drew !== true) {
      return {
        ok: false,
        evidence: { ...baseEvidence, skippedIndex: i },
        missingField: null,
        reason: `skipped-scene-draw: actualSceneDraw!==true at sample ${i}`,
        windowGpuFrame: null,
      };
    }
    if (publication == null) {
      publication = pub;
      current = bank;
    } else if (pub !== publication || bank !== current) {
      return {
        ok: false,
        evidence: {
          ...baseEvidence,
          mixedIndex: i,
          expectedPublication: publication,
          expectedCurrent: current,
          samplePublication: pub,
          sampleCurrent: bank,
        },
        missingField: null,
        reason: `mixed-publication-cohort: sample ${i} publication=${pub}/${JSON.stringify(bank)} `
          + `vs window ${publication}/${JSON.stringify(current)}`,
        windowGpuFrame: null,
      };
    }
  }

  const windowGpuFrame = summarizeCorrelationGpuFrameMs(samples);
  if (!(windowGpuFrame.count >= 2) || !Number.isFinite(windowGpuFrame.median)) {
    return {
      ok: false,
      evidence: { ...baseEvidence, windowGpuFrame },
      missingField: null,
      reason: 'timing-insufficient: correlation sample window needs count>=2 and finite median',
      windowGpuFrame: null,
    };
  }

  return {
    ok: true,
    evidence: {
      ...baseEvidence,
      reliefPublication: publication,
      reliefCurrent: current,
      sampleCount: samples.length,
      windowGpuFrame,
    },
    missingField: null,
    reason: null,
    windowGpuFrame,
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
  const aggregateGpuFrame = pickGpuFrame(result);
  const sampleCount = Number.isFinite(aggregateGpuFrame?.count) ? aggregateGpuFrame.count : 0;

  const insufficientAlone = {
    httpStatus200: result?.httpStatus === 200,
    okTrue: result?.ok === true,
    coreReady: (result?.coreReady ?? result?.ready?.coreReady ?? null) === true,
    reflectionsFullyReady: (result?.reflectionsFullyReady
      ?? result?.ready?.reflectionsFullyReady
      ?? null) === true,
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

  const cohort = findPublicationCohortProof(result, { reliefCurrent, sampleCount });
  const missingFields = [];
  if (!cohort.ok) {
    if (cohort.missingField) missingFields.push(cohort.missingField);
    if (cohort.reason?.startsWith('missing-publication-cohort')
        || cohort.reason?.startsWith('legacy-')) {
      reasons.push(`missing-publication-cohort: ${cohort.missingField || cohort.reason}`);
    } else if (cohort.reason) {
      reasons.push(cohort.reason);
    } else {
      reasons.push(`missing-publication-cohort: ${MISSING_PUBLICATION_COHORT_FIELD}`);
    }
  }

  // Reported times come only from the accepted correlation window — never merge
  // with independent metrics.gpuFrame medians.
  const reportedGpuFrame = cohort.ok && cohort.windowGpuFrame
    ? {
      count: cohort.windowGpuFrame.count,
      median: cohort.windowGpuFrame.median,
      p95: cohort.windowGpuFrame.p95,
      source: 'gpuTimingCorrelation.samples',
    }
    : null;

  if (cohort.ok) {
    if (!(reportedGpuFrame.count >= 2) || !Number.isFinite(reportedGpuFrame.median)) {
      reasons.push(
        'timing-insufficient: gpuTimingCorrelation.samples needs count>=2 and finite median',
      );
    }
  } else if (!(sampleCount >= 2) || !Number.isFinite(aggregateGpuFrame?.median)) {
    reasons.push(
      'timing-insufficient: metrics.gpuFrame needs count>=2 and finite median '
      + '(not HTTP/ready/one HUD sample); correlation cohort missing',
    );
  }

  // Fail closed: never accept on HTTP/ready alone even if other reasons empty.
  if (reasons.length === 0
      && (insufficientAlone.httpStatus200 || insufficientAlone.okTrue
        || insufficientAlone.coreReady || insufficientAlone.reflectionsFullyReady)
      && camera?.primaryPointActive !== true) {
    reasons.push('insufficient-alone: httpStatus/ok/ready without active point bank');
  }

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
    gpuFrame: reportedGpuFrame,
    aggregateGpuFrame: aggregateGpuFrame
      ? {
        count: aggregateGpuFrame.count ?? null,
        median: aggregateGpuFrame.median ?? null,
        p95: aggregateGpuFrame.p95 ?? null,
      }
      : null,
    qaRocketFrameReceiptRelief: result?.qaRocketFrameReceipt?.relief ?? null,
    reliefPublication: cohort.evidence?.reliefPublication ?? null,
  };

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
