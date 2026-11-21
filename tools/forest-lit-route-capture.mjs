#!/usr/bin/env node
/**
 * Standalone QA capture producer for forest lit-route pair receipts.
 * Browser-evaluation helper only: no renderer edits, no browser launch.
 * Emit fields consumed by tools/forest-lit-route-pair.mjs; fail closed on absent real data.
 */
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {
  CAPTURE_FORMAT,
  DEFAULT_LIT_SCENE_CROP,
  FORMAT,
  NEAR_BLACK_MEAN_RGB255,
  MIN_GPU_SAMPLES,
} from './forest-lit-route-pair.mjs';

export {
  CAPTURE_FORMAT,
  DEFAULT_LIT_SCENE_CROP,
  FORMAT,
  NEAR_BLACK_MEAN_RGB255,
  MIN_GPU_SAMPLES,
};

export const PRODUCER = 'forest-lit-route-capture-v1';
/** Fixed UTC used by the retained fixed-route format reference (not synthetic acceptance). */
export const FIXED_ROUTE_UTC = '2026-11-14T13:00:00.000Z';
/**
 * Historical nadir height ladder from docs/forest-tile-lod.md (“50 m to 5 km and back”).
 * XY anchors are host-injected; this list is format reference only.
 */
export const FIXED_ROUTE_NADIR_HEIGHTS_M = Object.freeze([50, 100, 500, 1000, 2500, 5000, 1000, 50]);

const fail = (message) => {
  const error = new Error(message);
  error.code = 'FOREST_LIT_ROUTE_CAPTURE';
  throw error;
};
const requireThat = (ok, message) => {
  if (!ok) fail(message);
};
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isHex40 = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);

function cloneJson(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function coverageKeys(coverage) {
  requireThat(coverage && typeof coverage === 'object', 'forestTileCoverage required');
  const keys = ['ok', 'tileCount', 'plannedTiles', 'coveredTrees', 'totalRuns', 'distinctModels'];
  for (const key of keys) requireThat(key in coverage, `coverage.${key} required`);
  requireThat(coverage.ok === true, 'coverage.ok must be true (submitted plan failed)');
  for (const key of keys.slice(1)) {
    requireThat(Number.isInteger(coverage[key]) && coverage[key] >= 0, `coverage.${key}`);
  }
  return {
    ok: true,
    tileCount: coverage.tileCount,
    plannedTiles: coverage.plannedTiles,
    coveredTrees: coverage.coveredTrees,
    totalRuns: coverage.totalRuns,
    distinctModels: coverage.distinctModels,
  };
}

function requireBoundedDrawRanges(ranges, label) {
  requireThat(Array.isArray(ranges), `${label} array`);
  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i];
    requireThat(range && Number.isInteger(range.firstIndex) && range.firstIndex >= 0, `${label}[${i}].firstIndex`);
    requireThat(Number.isInteger(range.indexCount) && range.indexCount > 0, `${label}[${i}].indexCount`);
  }
  return ranges.map((range) => ({firstIndex: range.firstIndex, indexCount: range.indexCount}));
}

/**
 * Read accepted submitted-command witness tied to the same-frame coverage row.
 * Unavailable → null (coverage fallback). Stale/mismatched → fail closed.
 */
function readSubmittedCommandWitness(coverage, args = {}) {
  // Explicit args.commands (including null) wins; otherwise use same-frame coverage zip.
  const raw = args.commands !== undefined ? args.commands : (coverage.commands ?? null);
  if (raw == null) {
    return {
      status: 'unavailable',
      commands: null,
      note: 'Accepted draw-range witness absent; falling back to forestTileSubmittedCoverage stats only.',
    };
  }
  requireThat(raw && typeof raw === 'object', 'submitted command evidence object');
  if (raw.status === 'unavailable') {
    return {
      status: 'unavailable',
      commands: null,
      note: 'Accepted draw-range witness unavailable; falling back to forestTileSubmittedCoverage stats only.',
    };
  }
  requireThat(raw.source === 'accepted-forest-tile-draws', 'submitted commands source must be accepted-forest-tile-draws');
  requireThat(raw.ok === true, 'submitted commands ok must be true (rejected plans are not witnesses)');
  requireThat(Number.isInteger(raw.plannedTiles) && raw.plannedTiles >= 0, 'commands.plannedTiles');
  requireThat(Number.isInteger(raw.coveredTrees) && raw.coveredTrees >= 0, 'commands.coveredTrees');
  requireThat(Number.isInteger(raw.totalRuns) && raw.totalRuns >= 0, 'commands.totalRuns');
  requireThat(Number.isInteger(raw.distinctModels) && raw.distinctModels >= 0, 'commands.distinctModels');
  if (raw.viewId != null && coverage.viewId != null && raw.viewId !== coverage.viewId) {
    fail('submitted command evidence stale: viewId mismatch with forestTileCoverage');
  }
  if (raw.totalRuns !== coverage.totalRuns) {
    fail('submitted command evidence stale: totalRuns mismatch with forestTileCoverage');
  }
  if (raw.coveredTrees !== coverage.coveredTrees) {
    fail('submitted command evidence stale: coveredTrees mismatch with forestTileCoverage');
  }
  if (raw.plannedTiles !== coverage.plannedTiles) {
    fail('submitted command evidence stale: plannedTiles mismatch with forestTileCoverage');
  }
  if (raw.distinctModels !== coverage.distinctModels) {
    fail('submitted command evidence stale: distinctModels mismatch with forestTileCoverage');
  }
  requireThat(Array.isArray(raw.commands), 'commands.commands array of accepted tiles');
  const commands = raw.commands.map((command, index) => {
    requireThat(command && typeof command === 'object', `commands.commands[${index}]`);
    requireThat(command.tileId != null, `commands.commands[${index}].tileId`);
    requireThat(Number.isInteger(command.runs) && command.runs >= 0, `commands.commands[${index}].runs`);
    return {
      tileId: command.tileId,
      runs: command.runs,
      high: requireBoundedDrawRanges(command.high ?? [], `commands.commands[${index}].high`),
      simplified: requireBoundedDrawRanges(command.simplified ?? [], `commands.commands[${index}].simplified`),
      voxel: requireBoundedDrawRanges(command.voxel ?? [], `commands.commands[${index}].voxel`),
      aggregate: requireBoundedDrawRanges(command.aggregate ?? [], `commands.commands[${index}].aggregate`),
    };
  });
  return {
    status: 'accepted',
    commands: {
      source: 'accepted-forest-tile-draws',
      viewId: raw.viewId ?? coverage.viewId ?? null,
      ok: true,
      plannedTiles: raw.plannedTiles,
      coveredTrees: raw.coveredTrees,
      totalRuns: raw.totalRuns,
      distinctModels: raw.distinctModels,
      commands,
    },
    note: null,
  };
}

function readExposureLock(href, documentLike, explicit) {
  if (explicit && typeof explicit === 'object') {
    requireThat(explicit.autoIso === false || explicit.mode === 'manual', 'manual exposure required');
    return {
      mode: explicit.mode || 'manual',
      autoIso: false,
      value: explicit.value ?? null,
      source: 'explicit',
    };
  }
  const checkbox = documentLike?.getElementById?.('autoISO');
  if (checkbox && typeof checkbox.checked === 'boolean') {
    requireThat(checkbox.checked === false, 'real exposure lock: #autoISO must be unchecked');
  } else {
    fail('real exposure lock: #autoISO checkbox absent');
  }
  requireThat(typeof href === 'string' && href.length > 0, 'location href required');
  let url;
  try {
    url = new URL(href);
  } catch {
    fail('location href must be absolute');
  }
  const autoIso = url.searchParams.get('autoIso');
  requireThat(autoIso === '0' || autoIso === 'false', 'href autoIso=0|false required for durable manual exposure receipt');
  const iso = url.searchParams.get('iso');
  return {
    mode: 'manual',
    autoIso: false,
    value: iso == null ? null : Number(iso),
    source: 'checkbox+href',
    checkboxChecked: false,
  };
}

function readVisibility(documentLike, snapshot) {
  const visibilityState = documentLike?.visibilityState ?? snapshot?.visibilityState ?? null;
  requireThat(visibilityState === 'visible', `document must be visible (got ${visibilityState})`);
  let focused = null;
  if (typeof documentLike?.hasFocus === 'function') focused = documentLike.hasFocus();
  else if (typeof snapshot?.documentFocused === 'boolean') focused = snapshot.documentFocused;
  requireThat(focused === true, 'document must be focused for stable route capture');
  return {visibilityState, focused: true};
}

function quantilesFromSamples(samples) {
  const values = samples.map((sample, index) => {
    const ms = typeof sample === 'number' ? sample : sample?.gpuFrameMs;
    requireThat(isFiniteNumber(ms) && ms > 0, `gpu sample[${index}] must be finite > 0`);
    return ms;
  });
  const sorted = values.slice().sort((a, b) => a - b);
  const quantile = (p) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
  return {
    count: values.length,
    median: quantile(0.5),
    p95: quantile(0.95),
    values,
  };
}

function normalizeGpuPasses(gpuPasses) {
  requireThat(gpuPasses && typeof gpuPasses === 'object', 'gpuPasses required');
  const names = Object.keys(gpuPasses);
  requireThat(names.length > 0, 'gpuPasses nonempty');
  const out = {};
  for (const name of names) {
    const pass = gpuPasses[name];
    requireThat(pass && Number.isInteger(pass.count) && pass.count >= 0, `gpuPasses.${name}.count`);
    requireThat(isFiniteNumber(pass.median) && isFiniteNumber(pass.p95), `gpuPasses.${name} quantiles`);
    out[name] = {count: pass.count, median: pass.median, p95: pass.p95};
  }
  return out;
}

/**
 * Atomic in-page capture at a host-stabilized route pose.
 * Intended for `page.evaluate(captureForestLitRoutePoseAtStablePose, args)`.
 * Reads EngineFramePerf snapshot + copyActiveGpuFrameSamples in the same turn (no await between).
 *
 * @param {object} args
 * @param {number[]} args.pose stable [x,y,z] route pose already applied by the host
 * @param {object} [args.exposure] optional explicit manual exposure (still verifies checkbox when present)
 * @param {object} [args.litSceneCrop] HUD-excluded lit crop stats (required for pair-ready entry)
 * @param {object} [args.shot] {name,bytes,sha256} screenshot receipt
 * @param {object|null} [args.commands] optional submitted command evidence object
 * @param {boolean} [args.requireCommands=false] fail if commands absent
 * @param {number} [args.cameraHeightToleranceM=0.5]
 * @param {object} [globals] injectable globalThis for CPU tests
 */
export function captureForestLitRoutePoseAtStablePose(args = {}, globals = globalThis) {
  requireThat(args && typeof args === 'object', 'capture args object required');
  requireThat(Array.isArray(args.pose) && args.pose.length === 3 && args.pose.every(isFiniteNumber), 'pose [x,y,z] required');
  const doc = globals.document;
  requireThat(doc, 'document required');
  const loc = globals.location;
  requireThat(loc?.href, 'location.href required');
  const perf = globals.window?.EngineFramePerf ?? globals.EngineFramePerf;
  requireThat(perf && typeof perf.snapshotActive === 'function' && typeof perf.copyActiveGpuFrameSamples === 'function',
    'EngineFramePerf.snapshotActive/copyActiveGpuFrameSamples required');

  // Atomic: summary + raw samples in one synchronous evaluation (same callback).
  const snapshot = perf.snapshotActive(doc);
  const sampleExport = perf.copyActiveGpuFrameSamples();

  requireThat(snapshot && typeof snapshot === 'object', 'EngineFramePerf.snapshotActive returned null (no framePerf=1 session)');
  requireThat(sampleExport && typeof sampleExport === 'object', 'copyActiveGpuFrameSamples returned null (no active session)');
  requireThat(sampleExport.source === 'gpu-timestamp-query', 'gpu sample source must be gpu-timestamp-query');
  requireThat(Array.isArray(sampleExport.samples) || ArrayBuffer.isView(sampleExport.samples), 'gpu samples array required');

  const visibility = readVisibility(doc, snapshot);
  const exposure = readExposureLock(loc.href, doc, args.exposure);
  // When explicit exposure is supplied for tests, still prefer real checkbox if present.
  if (args.exposure && doc.getElementById?.('autoISO') && doc.getElementById('autoISO').checked !== false) {
    fail('real exposure lock: #autoISO must be unchecked');
  }

  const ctx = snapshot.context;
  requireThat(ctx && typeof ctx === 'object', 'snapshot.context required');
  requireThat(ctx.scene === 'forest' && ctx.backend === 'webgpu', 'context must be forest/webgpu');
  requireThat(
    Number.isInteger(ctx.renderWidth) && Number.isInteger(ctx.renderHeight)
      && Number.isInteger(ctx.displayWidth) && Number.isInteger(ctx.displayHeight)
      && isFiniteNumber(ctx.pixelScale) && isFiniteNumber(ctx.fov),
    'context resolution/fov required',
  );
  requireThat(isFiniteNumber(ctx.cameraHeight), 'context.cameraHeight required');
  const tol = isFiniteNumber(args.cameraHeightToleranceM) ? args.cameraHeightToleranceM : 0.5;
  requireThat(Math.abs(ctx.cameraHeight - args.pose[1]) <= tol,
    `pose height ${args.pose[1]} mismatch cameraHeight ${ctx.cameraHeight} (tol ${tol})`);

  const coverages = ctx.forestTileCoverage;
  requireThat(Array.isArray(coverages) && coverages.length === 1, 'single submitted forestTileCoverage required');
  const coverage = coverageKeys(coverages[0]);

  const gpuCapability = sampleExport.gpuCapability ?? snapshot.gpuCapability;
  requireThat(gpuCapability?.available === true, 'gpuCapability.available must be true (no CPU/RAF substitute)');
  const sampleStats = quantilesFromSamples(Array.from(sampleExport.samples));
  requireThat(sampleStats.count >= MIN_GPU_SAMPLES, 'gpu samples empty');
  const gpuFrame = snapshot.gpuFrame;
  requireThat(gpuFrame && Number.isInteger(gpuFrame.count) && gpuFrame.count === sampleStats.count,
    'gpuFrame.count must match raw sample length from the same callback');
  requireThat(isFiniteNumber(gpuFrame.median) && isFiniteNumber(gpuFrame.p95), 'gpuFrame quantiles required');
  requireThat(gpuFrame.median > 0 && gpuFrame.p95 >= gpuFrame.median, 'gpuFrame positive ordered quantiles');
  const gpuPasses = normalizeGpuPasses(snapshot.gpuPasses);

  const commandRead = readSubmittedCommandWitness(coverages[0], args);
  if (args.requireCommands) {
    requireThat(commandRead.status === 'accepted' && commandRead.commands,
      'submitted command evidence absent: accepted draw-range witness missing from same-frame forestTileCoverage (loopback QA export)');
  }
  const submittedCommandEvidence = {
    source: commandRead.status === 'accepted' ? 'forestTileSubmittedCommands' : 'forestTileSubmittedCoverage',
    status: commandRead.status,
    coverage,
    commands: commandRead.commands == null ? null : cloneJson(commandRead.commands),
    note: commandRead.note,
  };

  const href = String(loc.href);
  const entry = {
    pose: args.pose.map(Number),
    exposure: {
      mode: exposure.mode,
      autoIso: false,
    },
    visibility,
    samples: sampleStats.values,
    commands: submittedCommandEvidence.commands,
    submittedCommandEvidence,
    frame: {
      ok: true,
      href,
      context: {
        scene: ctx.scene,
        backend: ctx.backend,
        cameraMode: ctx.cameraMode ?? null,
        renderWidth: ctx.renderWidth,
        renderHeight: ctx.renderHeight,
        displayWidth: ctx.displayWidth,
        displayHeight: ctx.displayHeight,
        pixelScale: ctx.pixelScale,
        fov: ctx.fov,
        cameraHeight: ctx.cameraHeight,
        forestTileCoverage: [coverage],
      },
      gpuFrame: {count: gpuFrame.count, median: gpuFrame.median, p95: gpuFrame.p95},
      gpuPasses,
      gpuCapability: {
        available: true,
        reason: gpuCapability.reason ?? null,
      },
      sampleExport: {
        source: sampleExport.source,
        count: sampleStats.count,
      },
    },
  };

  if (args.litSceneCrop) {
    const crop = args.litSceneCrop;
    requireThat(crop && typeof crop === 'object', 'litSceneCrop object');
    requireThat(
      Number.isInteger(crop.width) && Number.isInteger(crop.height)
        && crop.width * crop.height === crop.pixels
        && crop.pixels === DEFAULT_LIT_SCENE_CROP.width * DEFAULT_LIT_SCENE_CROP.height,
      'litSceneCrop must be 450×547 (246150 px)',
    );
    requireThat(isFiniteNumber(crop.meanRgb255) && crop.meanRgb255 >= NEAR_BLACK_MEAN_RGB255, 'litSceneCrop near-black');
    entry.litSceneCrop = {
      x: crop.x ?? DEFAULT_LIT_SCENE_CROP.x,
      y: crop.y ?? DEFAULT_LIT_SCENE_CROP.y,
      width: crop.width,
      height: crop.height,
      pixels: crop.pixels,
      meanRgb255: crop.meanRgb255,
      rgbaSha256: crop.rgbaSha256 ?? null,
    };
  }
  if (args.shot) {
    requireThat(args.shot.name && Number.isInteger(args.shot.bytes) && typeof args.shot.sha256 === 'string', 'shot receipt');
    entry.shot = {name: args.shot.name, bytes: args.shot.bytes, sha256: args.shot.sha256};
  }

  entry.producer = PRODUCER;
  return entry;
}

/**
 * Source string for hosts that must inject via new Function / CDP Runtime.evaluate.
 * Equivalent to captureForestLitRoutePoseAtStablePose (no Node dependency).
 */
export function browserEvaluationSource() {
  return `${captureForestLitRoutePoseAtStablePose.toString()}; return captureForestLitRoutePoseAtStablePose;`;
}

/**
 * Fail-closed gate before writing a pose into route.json for the pair checker.
 */
export function assertPairReadyPoseEntry(entry) {
  requireThat(entry && typeof entry === 'object', 'pose entry required');
  requireThat(Array.isArray(entry.pose) && entry.pose.length === 3, 'pose');
  requireThat(entry.exposure?.autoIso === false || entry.exposure?.mode === 'manual', 'manual exposure');
  requireThat(entry.frame?.ok === true, 'frame.ok');
  requireThat(Array.isArray(entry.samples) && entry.samples.length >= MIN_GPU_SAMPLES, 'samples required');
  requireThat(entry.frame.gpuCapability?.available === true, 'gpuCapability');
  requireThat(entry.frame.gpuFrame?.count === entry.samples.length, 'sample/gpuFrame count');
  requireThat(Array.isArray(entry.frame.context?.forestTileCoverage) && entry.frame.context.forestTileCoverage.length === 1, 'coverage');
  coverageKeys(entry.frame.context.forestTileCoverage[0]);
  requireThat(entry.litSceneCrop && entry.litSceneCrop.pixels === DEFAULT_LIT_SCENE_CROP.width * DEFAULT_LIT_SCENE_CROP.height, 'litSceneCrop');
  requireThat(entry.litSceneCrop.meanRgb255 >= NEAR_BLACK_MEAN_RGB255, 'near-black lit crop');
  requireThat(entry.shot?.name && Number.isInteger(entry.shot.bytes) && typeof entry.shot.sha256 === 'string', 'shot');
  return entry;
}

/**
 * Build capture.json envelope matching forest-lit-route-pair CAPTURE_FORMAT.
 */
export function buildCaptureEnvelope({revision, dirty = false, labeledCurrent = false, exposure, litSceneCrop = DEFAULT_LIT_SCENE_CROP} = {}) {
  requireThat(isHex40(revision), 'revision must be 40-hex');
  requireThat(exposure?.autoIso === false || exposure?.mode === 'manual', 'manual exposure envelope');
  return {
    format: CAPTURE_FORMAT,
    producer: PRODUCER,
    revision,
    dirty: dirty === true,
    labeledCurrent: labeledCurrent === true,
    exposure: {mode: exposure.mode || 'manual', autoIso: false},
    litSceneCrop: {
      x: litSceneCrop.x ?? DEFAULT_LIT_SCENE_CROP.x,
      y: litSceneCrop.y ?? DEFAULT_LIT_SCENE_CROP.y,
      width: litSceneCrop.width ?? DEFAULT_LIT_SCENE_CROP.width,
      height: litSceneCrop.height ?? DEFAULT_LIT_SCENE_CROP.height,
    },
  };
}

/**
 * Integration contract for an external browser host (no launch here).
 * Returns the exact steps and query string the host must use.
 */
export function captureIntegrationContract() {
  return {
    producer: PRODUCER,
    pairFormat: FORMAT,
    captureFormat: CAPTURE_FORMAT,
    utc: FIXED_ROUTE_UTC,
    nadirHeightsM: [...FIXED_ROUTE_NADIR_HEIGHTS_M],
    litSceneCrop: {...DEFAULT_LIT_SCENE_CROP, pixels: DEFAULT_LIT_SCENE_CROP.width * DEFAULT_LIT_SCENE_CROP.height},
    requiredQuery: {
      scene: 'forest',
      forestTiles: '16',
      framePerf: '1',
      gpuPassPerf: '1',
      worldTime: FIXED_ROUTE_UTC,
      autoIso: '0',
    },
    browserEvaluation: {
      functionName: 'captureForestLitRoutePoseAtStablePose',
      module: 'tools/forest-lit-route-capture.mjs',
      atomicReads: ['EngineFramePerf.snapshotActive(document)', 'EngineFramePerf.copyActiveGpuFrameSamples()'],
      sameCallback: true,
      requireVisibleFocused: true,
      requireAutoIsoCheckboxOff: true,
    },
    hostSteps: [
      'Open loopback forest URL with requiredQuery (framePerf=1 session must already exist; do not create a second session).',
      'Uncheck #autoISO if staging did not already; keep autoIso=0 in the href for the receipt.',
      'For each stable nadir pose: inject camera, wait until GPU timestamp samples settle, then page.evaluate(captureForestLitRoutePoseAtStablePose, {pose}).',
      'Capture HUD-excluded left lit PNG crop (450×547), compute meanRgb255 + rgbaSha256; attach litSceneCrop + shot.',
      'assertPairReadyPoseEntry each pose; write results/route.json, results/capture.json (buildCaptureEnvelope), meta.json revision, pose PNGs.',
      'Offline gate: node tools/forest-lit-route-pair.mjs compare <baseline> <candidate> [currentRevision].',
    ],
    sourceLimits: {
      planCommandsOnWindow: false,
      forestTileLodStatusOnWindow: false,
      forestWorldOnWindow: false,
      submittedCoverageViaFramePerfContext: true,
      submittedCommandsViaFramePerfContext: true,
      submittedCommandsSource: 'accepted-forest-tile-draws',
      rejectedPlansAreNotWitnesses: true,
      copyActiveGpuFrameSamples: true,
      snapshotActiveQuantilesOnly: true,
      sceneDiagnosticsExposureIsCpuDecisionNotGpuFrame: true,
    },
    notAccepted: ['FPS', 'visual equivalence', 'deploy', 'synthetic samples', 'CPU/RAF substitute rings', 'desired/rejected plan.commands'],
  };
}

export function main(argv = process.argv.slice(2)) {
  if (argv[0] === 'integration-contract') {
    console.log(JSON.stringify(captureIntegrationContract(), null, 2));
    return 0;
  }
  if (argv[0] === 'browser-source') {
    console.log(browserEvaluationSource());
    return 0;
  }
  fail('Usage: forest-lit-route-capture.mjs integration-contract | browser-source');
}

const isDirect = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error.message || error);
    process.exitCode = 1;
  }
}
