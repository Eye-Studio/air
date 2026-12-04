import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {
  HARNESS_REVISION, SCOPE, DIAGNOSTIC_MODE, DIAGNOSTIC_LIMITER_MODE, SAFE_STEP_MODE, SAFE_STEP_ARMS,
  CAPTURED_REPLAY_MODE, CAPTURED_REPLAY_SAFE_STEP_MODE, CAPTURE_PAYLOAD_FORMAT,
  REPRESENTATIVE_CAPTURE_SERIAL, REPRESENTATIVE_CAPTURE_PAYLOAD_SHA256, CAPTURED_REPLAY_SLOT_COUNT,
  GLOBAL_RELIEF_OVERRELAX_BASELINE, GLOBAL_RELIEF_OVERRELAX_SAFE_STEP, SAFE_STEP_HORIZON_CONTROL_ID,
  FRAME_CONTROLS, REPLICATE_COUNT, loadPointTile,
  loadPadReliefContext, preflightPadContext, run, captureArtifactKey, diagnosticCaptureArtifactKey,
  diagnosticLimiterCaptureArtifactKey, safeStepDiagnosticCaptureArtifactKey,
  buildFiniteAtmosphereFrame, buildPadView, buildBaselineAtmosphereWgsl,
  applyAtmosphereSafeStepOverrelax, assertOnlyOverrelaxConstantDiff,
  applyCapturedReplayAtmospherePatch, decodeRocketPairCaptureDocument, loadRocketPairCapture,
  validateCapturedReplayRayCpu, buildCapturedReplayStagingMetadata,
  stratifiedCellCenterPixel, reconstructWorldBodyCenter, rebuildReliefFrameFromCapture,
  capturedReplayScreenUvCpu, CAPTURED_REPLAY_ATMOSPHERE_ANCHOR, CAPTURED_REPLAY_SCOPE,
  instrumentAtmosphereTraceCounts, instrumentAtmosphereLimiterCounts, stripAtmosphereLimiterCounts,
  validateTraceCountTuple, validateLimiterCountTuple, validateLimiterAggregate,
  TRACE_COUNT_COLOR_STORE, TRACE_COUNT_DIAGNOSTIC_STORE, TRACE_COUNT_LOOP, TRACE_COUNT_TRACE_MISS_RETURN,
  LIMITER_STEP_T, LIMITER_STEP_T_INSTRUMENTED, LIMITER_RETRY_CONTINUE, LIMITER_RETRY_INSTRUMENTED,
  LIMITER_DIAGNOSTIC_STORE, cameraRelativeBodyCenter, padCameraBasis,
} from '../tools/rocket-pair-atmosphere-ab.mjs';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const worktree = fileURLToPath(new URL('..', import.meta.url));
const assetRoot = process.env.AIR_POINT_PAIR_UNION_ROOT;

const REPRESENTATIVE_CAPTURE_PATH = 'D:/AirBmngSeamQA/rocket-pair-frame-35710.json';

test('harness revision and four finite atmosphere output controls', () => {
  assert.match(HARNESS_REVISION, /rocket-glo30-atmosphere-pair-ab-v4-dawn-captured-replay/);
  assert.equal(FRAME_CONTROLS.length, 4);
  assert.match(SCOPE, /exact shared atmosphereMain/i);
  assert.deepEqual(FRAME_CONTROLS.map(c => c.id),
    ['resolved-on', 'resolved-off', 'miss-on', 'miss-off']);
});

test('runner fails closed without assets, absolute dawn path, and timestamp-query', async () => {
  const source = await readFile(new URL('../tools/rocket-pair-atmosphere-ab.mjs', import.meta.url), 'utf8');
  for (const token of ['timestamp-query required', 'withDawnRuntime', "flag: 'wx'", 'device.popErrorScope()',
    'backend=d3d12', 'visualAccepted: false', 'traceCountsAccepted: false', 'limiterCountsAccepted: false',
    'AIR_POINT_PAIR_UNION_ROOT', 'playerLightPos', 'playerLightColor', 'assertFiniteUniform', 'captureArtifactKey',
    'timingsByControl', 'instrumentAtmosphereTraceCounts', 'instrumentAtmosphereLimiterCounts',
    'stripAtmosphereLimiterCounts', 'summarizeDiagnosticReadback', 'summarizeDiagnosticLimiterReadback',
    'trace-counts/', 'limiter-counts/', DIAGNOSTIC_MODE, DIAGNOSTIC_LIMITER_MODE, SAFE_STEP_MODE,
    'applyAtmosphereSafeStepOverrelax', 'assertOnlyOverrelaxConstantDiff', 'safeStepRejected',
    'safe-step-overrelax-ablation-rgb-drift', 'pair-atmosphere-safe-step.wgsl', GLOBAL_RELIEF_OVERRELAX_BASELINE,
    SAFE_STEP_HORIZON_CONTROL_ID,
    'pair-atmosphere-trace-counts.wgsl', 'pair-atmosphere-limiter-counts.wgsl',
    CAPTURED_REPLAY_MODE, CAPTURED_REPLAY_SAFE_STEP_MODE, CAPTURE_PAYLOAD_FORMAT,
    'pair-atmosphere-captured-replay.wgsl', 'captured-replay-metadata.json',
    'applyCapturedReplayAtmospherePatch', 'decodeRocketPairCaptureDocument',
    'Absolute capture path required', 'capturedReplayAccepted: false',
    'Atmosphere captured-replay anchors changed', 'Captured replay mode cannot combine',
    'Atmosphere trace count anchors changed', 'Atmosphere limiter count anchors changed',
    'resolved-only atmosphere must not change miss pixels', 'miss vs resolved surface',
    'limiter half channel overflow']) {
    assert.ok(source.includes(token), token);
  }
  assert.equal(diagnosticCaptureArtifactKey('resolved-on', 'pair'), 'resolved-on__pair__trace-counts');
  assert.equal(diagnosticLimiterCaptureArtifactKey('resolved-on', 'pair'), 'resolved-on__pair__limiter-counts');
  assert.equal(captureArtifactKey('resolved-on', 'pair'), 'resolved-on__pair');
  assert.equal(safeStepDiagnosticCaptureArtifactKey('resolved-on', 'baseline', 'limiter-counts'),
    'resolved-on__baseline__limiter-counts');
  assert.deepEqual(SAFE_STEP_ARMS, ['baseline', 'safe-step']);
  assert.doesNotMatch(captureArtifactKey('miss-on', 'single'), /:/);
  await assert.rejects(run([]), /Absolute Dawn/);
  await assert.rejects(run(['C:/dawn.node', 'C:/out', 'bogus']), /Unknown mode/);
  await assert.rejects(run(['C:/dawn.node', 'C:/out', SAFE_STEP_MODE + '-bogus']), /Unknown mode/);
  await assert.rejects(run(['C:/dawn.node', 'C:/out', CAPTURED_REPLAY_MODE]), /Absolute capture path/);
  await assert.rejects(run(['C:/dawn.node', 'C:/out', DIAGNOSTIC_MODE, 'C:/cap.json']), /cannot combine/);
  const prior = process.env.AIR_POINT_PAIR_UNION_ROOT;
  delete process.env.AIR_POINT_PAIR_UNION_ROOT;
  try {
    await assert.rejects(run(['C:/dawn.node', 'C:/out']), /AIR_POINT_PAIR_UNION_ROOT/);
  } finally {
    if (prior) process.env.AIR_POINT_PAIR_UNION_ROOT = prior;
  }
});

test('verified 2879/2880 tiles and ETOPO parent preflight', {
  skip: !assetRoot && 'Set AIR_POINT_PAIR_UNION_ROOT to rocket-pad-point-relief root',
  timeout: 120000,
}, async t => {
  if (!existsSync(worktree + '/assets/world/terrain/global/relief-10min.airdem')) {
    t.skip('Permanent ETOPO overview absent on this host');
    return;
  }
  const west = loadPointTile(assetRoot, 2879, 1072);
  const east = loadPointTile(assetRoot, 2880, 1072);
  assert.equal(west.meta.width, 513);
  assert.equal(east.meta.width, 513);
  const context = await loadPadReliefContext(worktree, assetRoot);
  const preflight = preflightPadContext(context);
  assert.equal(preflight.pairSchema, 4);
  assert.equal(preflight.singleSchema, 3);
  assert.equal(preflight.controls, 4);
  assert.match(preflight.eastKey, /2880\/1072/);
});

test('camera-relative pad view and finite frame satisfy uniform writer', () => {
  const eye = [1, 2, 3].map(Math.fround);
  const body = cameraRelativeBodyCenter(eye);
  assert.deepEqual(body, eye.map(v => -v));
  const basis = padCameraBasis(eye);
  const view = buildPadView(eye, basis, 800);
  assert.equal(view.camPos.x, 0);
  assert.equal(view.camPos.y, 0);
  assert.equal(view.camPos.z, 0);
  assert.equal(view.bodyCenter.x, body[0]);
  assert.equal(view.resolutionWidth, 24);
  assert.equal(view.resolutionHeight, 6);
  const frame = buildFiniteAtmosphereFrame();
  assert.ok(Number.isFinite(frame.playerLightPos.x));
  assert.ok(Number.isFinite(frame.playerLightColor.r));
  assert.equal(REPLICATE_COUNT, 4);
});

test('trace-count instrumentation matches assemble-shaders anchors and leaves baseline bytes intact', async () => {
  const h = await loadRayTransport('direct');
  const range = h.window.EngineWgslModuleSelector.functionRange;
  const params = { reliefSourceCapability: 'point-pair-v3-v4' };
  const baseline = buildBaselineAtmosphereWgsl(h.manifest, h.ray, params.reliefSourceCapability);
  const baselineSha = createHash('sha256').update(baseline).digest('hex');
  const instrumented = instrumentAtmosphereTraceCounts(baseline, range);
  assert.notEqual(instrumented, baseline);
  assert.equal(createHash('sha256').update(baseline).digest('hex'), baselineSha);
  assert.match(instrumented, /qaTraceQueries/);
  assert.match(instrumented, /qaTraceSteps/);
  assert.match(instrumented, /qaTraceInside/);
  assert.match(instrumented, /qaTraceCaps/);
  assert.equal(instrumented.split(TRACE_COUNT_COLOR_STORE).length, 1, 'HDR color store must be replaced in diagnostic shader');
  assert.ok(instrumented.includes(TRACE_COUNT_DIAGNOSTIC_STORE));
  const trace = range(baseline, 'intersectGlobalReliefDistance').text;
  assert.ok(trace.includes(TRACE_COUNT_LOOP));
  assert.ok(trace.includes(TRACE_COUNT_TRACE_MISS_RETURN));
  assert.throws(() => instrumentAtmosphereTraceCounts(baseline + TRACE_COUNT_COLOR_STORE, range),
    /Atmosphere trace count anchors changed/);
  assert.throws(() => instrumentAtmosphereTraceCounts(baseline.replace(TRACE_COUNT_LOOP, ''), range),
    /Atmosphere trace count anchors changed/);
  const assembler = await readFile(new URL('../native/tools/assemble-shaders.mjs', import.meta.url), 'utf8');
  for (const anchor of [TRACE_COUNT_LOOP, TRACE_COUNT_COLOR_STORE, 'qaTraceCaps += 1u',
    'qaTraceQueries += 1u', 'qaTraceSteps += 1u', 'qaTraceInside += select(0u, 1u, f < 0.0)']) {
    assert.ok(assembler.includes(anchor), `assemble-shaders missing shared anchor ${anchor}`);
  }
  for (const patch of ['qaTraceCaps += 1u', 'qaTraceQueries += 1u', 'qaTraceSteps += 1u',
    'qaTraceInside += select(0u, 1u, f < 0.0)', TRACE_COUNT_DIAGNOSTIC_STORE]) {
    assert.ok(instrumented.includes(patch), `instrumented shader missing ${patch}`);
  }
});

test('trace-count tuple validation enforces integer range and ordering', () => {
  validateTraceCountTuple(3, 10, 4, 1);
  assert.throws(() => validateTraceCountTuple(1, 10, 11, 0), /inside cannot exceed steps/);
  assert.throws(() => validateTraceCountTuple(1, 10, 1, 2), /caps cannot exceed queries/);
  assert.throws(() => validateTraceCountTuple(1, 4096, 0, 0), /steps out of range/);
  assert.throws(() => validateTraceCountTuple(1.5, 0, 0, 0), /queries must be a non-negative integer/);
});

test('limiter-count instrumentation anchors, partition validation, and strip round-trip', async () => {
  const h = await loadRayTransport('direct');
  const range = h.window.EngineWgslModuleSelector.functionRange;
  const baseline = buildBaselineAtmosphereWgsl(h.manifest, h.ray, 'point-pair-v3-v4');
  const baselineSha = createHash('sha256').update(baseline).digest('hex');
  const instrumented = instrumentAtmosphereLimiterCounts(baseline, range);
  assert.notEqual(instrumented, baseline);
  assert.equal(createHash('sha256').update(baseline).digest('hex'), baselineSha);
  assert.equal(stripAtmosphereLimiterCounts(instrumented, range), baseline);
  assert.match(instrumented, /qaLimiterQueries/);
  assert.match(instrumented, /qaLimiterZSteps/);
  assert.match(instrumented, /qaLimiterRateSteps/);
  assert.match(instrumented, /qaLimiterRetries/);
  assert.equal(instrumented.split(TRACE_COUNT_COLOR_STORE).length, 1, 'HDR color store must be replaced in limiter shader');
  assert.ok(instrumented.includes(LIMITER_DIAGNOSTIC_STORE));
  const trace = range(baseline, 'intersectGlobalReliefDistance').text;
  assert.ok(trace.includes(LIMITER_STEP_T));
  assert.ok(trace.includes(LIMITER_RETRY_CONTINUE));
  for (const patch of [LIMITER_STEP_T_INSTRUMENTED, LIMITER_RETRY_INSTRUMENTED, LIMITER_DIAGNOSTIC_STORE]) {
    assert.ok(instrumented.includes(patch), `instrumented shader missing ${patch}`);
  }
  assert.throws(() => instrumentAtmosphereLimiterCounts(baseline.replace(LIMITER_STEP_T, ''), range),
    /Atmosphere limiter count anchors changed/);
  assert.throws(() => instrumentAtmosphereLimiterCounts(baseline.replace(LIMITER_RETRY_CONTINUE, ''), range),
    /Atmosphere limiter count anchors changed/);
});

test('limiter-count tuple validation enforces partition sum and half-safe integers', () => {
  validateLimiterCountTuple(12, 350, 79, 3);
  validateLimiterAggregate({
    queryTotal: 864, zStepTotal: 23874, rateStepTotal: 7006, retryTotal: 1, stepPartitionTotal: 30880,
  });
  assert.throws(() => validateLimiterCountTuple(1, 4, 4, 9), /retries cannot exceed loop steps/);
  assert.throws(() => validateLimiterCountTuple(1, 3000, 0, 0), /representable in rgba16float/);
  assert.throws(() => validateLimiterAggregate({
    queryTotal: 1, zStepTotal: 2, rateStepTotal: 2, retryTotal: 0, stepPartitionTotal: 5,
  }), /partition must sum/);
});

test('safe-step ablation changes only GLOBAL_RELIEF_OVERRELAX after pair assembly', async () => {
  const h = await loadRayTransport('direct');
  const baseline = buildBaselineAtmosphereWgsl(h.manifest, h.ray, 'point-pair-v3-v4');
  const baselineSha = createHash('sha256').update(baseline).digest('hex');
  assert.ok(baseline.includes(GLOBAL_RELIEF_OVERRELAX_BASELINE));
  assert.equal(baseline.split(GLOBAL_RELIEF_OVERRELAX_BASELINE).length, 2);
  assert.doesNotMatch(baseline, /GLOBAL_RELIEF_OVERRELAX: f32 = 1\.0;/);
  const safe = applyAtmosphereSafeStepOverrelax(baseline);
  assertOnlyOverrelaxConstantDiff(baseline, safe);
  assert.ok(safe.includes(GLOBAL_RELIEF_OVERRELAX_SAFE_STEP));
  assert.equal(createHash('sha256').update(baseline).digest('hex'), baselineSha);
  const single = buildBaselineAtmosphereWgsl(h.manifest, h.ray, 'single-point-v3');
  assert.equal(single.split(GLOBAL_RELIEF_OVERRELAX_BASELINE).length, 2);
  assert.throws(() => applyAtmosphereSafeStepOverrelax(baseline.replace(GLOBAL_RELIEF_OVERRELAX_BASELINE, '')), /overrelax anchor/);
  assert.throws(() => applyAtmosphereSafeStepOverrelax(safe), /Safe-step constant already present/);
  const trace = h.window.EngineWgslModuleSelector.functionRange(baseline, 'intersectGlobalReliefDistance').text;
  assert.ok(trace.includes('let stepT = min(abs(f) / rate * factor, trace.z / rdLen);'));
  assert.ok(trace.includes('GLOBAL_RELIEF_OVERRELAX > 1.0'));
  assert.equal(h.window.EngineWgslModuleSelector.functionRange(safe, 'intersectGlobalReliefDistance').text, trace);
});

test('representative rocket capture decodes stratified primary rays and relief frame', {
  skip: !existsSync(REPRESENTATIVE_CAPTURE_PATH) && 'Representative capture file absent',
}, async () => {
  const capture = await loadRocketPairCapture(REPRESENTATIVE_CAPTURE_PATH);
  assert.equal(capture.serial, REPRESENTATIVE_CAPTURE_SERIAL);
  assert.equal(capture.payloadSha256, REPRESENTATIVE_CAPTURE_PAYLOAD_SHA256);
  assert.equal(capture.profile, 'point-pair-v3-v4');
  assert.equal(capture.samples.length, CAPTURED_REPLAY_SLOT_COUNT);
  assert.equal(capture.hits, 96);
  assert.equal(capture.misses, 32);
  assert.ok(capture.hitDepthSpanM.min >= 131 && capture.hitDepthSpanM.max <= 830.5);
  const body = reconstructWorldBodyCenter(capture.uniform);
  assert.ok(Math.abs(body.y + 6_371_000) < 120_000);
  const relief = rebuildReliefFrameFromCapture(capture.uniform);
  assert.equal(relief.renderOrigin[0] + relief.bodyCenter[0], body.x);
  const rayCheck = validateCapturedReplayRayCpu(capture);
  assert.equal(rayCheck.samples, 128);
  const meta = buildCapturedReplayStagingMetadata(capture);
  assert.match(meta.scope, /Not bit-identical/);
  assert.equal(meta.slots.length, 128);
  const corner = stratifiedCellCenterPixel(0, 0, capture.width, capture.height);
  assert.equal(capture.samples[0].x, corner.x);
  const uv = capturedReplayScreenUvCpu(capture.samples[0].x, capture.samples[0].y, capture.uniform);
  assert.ok(Number.isFinite(uv.x) && Number.isFinite(uv.y));
});

test('captured-replay atmosphere patch remaps slot pixels to full-frame rays only', {
  skip: !existsSync(REPRESENTATIVE_CAPTURE_PATH) && 'Representative capture file absent',
}, async () => {
  const h = await loadRayTransport('direct');
  const range = h.window.EngineWgslModuleSelector.functionRange;
  const baseline = buildBaselineAtmosphereWgsl(h.manifest, h.ray, 'point-pair-v3-v4');
  const capture = decodeRocketPairCaptureDocument(JSON.parse(
    readFileSync(REPRESENTATIVE_CAPTURE_PATH, 'utf8')));
  const patched = applyCapturedReplayAtmospherePatch(baseline, capture, range);
  assert.notEqual(patched, baseline);
  assert.match(patched, /capturedReplayScreenUv/);
  assert.match(patched, /textureLoad\(gbufHit3, slot\)/);
  assert.match(patched, /uCapturedReplayFrameResolution/);
  assert.ok(!patched.includes(CAPTURED_REPLAY_ATMOSPHERE_ANCHOR));
  assert.throws(() => applyCapturedReplayAtmospherePatch(baseline.replace(CAPTURED_REPLAY_ATMOSPHERE_ANCHOR, ''),
    capture, range), /captured-replay anchors/);
});

test('capture decoder rejects stale shape and absent atmosphere enable', {
  skip: !existsSync(REPRESENTATIVE_CAPTURE_PATH) && 'Representative capture file absent',
}, () => {
  const base = JSON.parse(readFileSync(REPRESENTATIVE_CAPTURE_PATH, 'utf8'));
  decodeRocketPairCaptureDocument(base);
  assert.throws(() => decodeRocketPairCaptureDocument({ ...base, profile: 'single-point-v3' }), /profile/);
  assert.throws(() => decodeRocketPairCaptureDocument({ ...base, grid: [8, 8] }), /grid/);
  const doc = { ...base, payload: Buffer.alloc(100).toString('base64') };
  assert.throws(() => decodeRocketPairCaptureDocument(doc), /byte length/);
});

test('exact atmosphere WGSL differs by relief capability only on globalReliefTraceSample', async () => {
  const h = await loadRayTransport('direct');
  const params = {
    maxSpheres: 32, worldGeometry: true, orbitalGeometry: false, primaryWater: false,
    lineLighting: false, globalRelief: true, cloudTransport: false, cooperativeAtmosphere: false,
    primarySkyDeferred: false, pruneStageFunctions: false,
  };
  const pair = h.manifest.buildRayPassWGSL(h.ray, 'atmosphere', { ...params, reliefSourceCapability: 'point-pair-v3-v4' });
  const single = h.manifest.buildRayPassWGSL(h.ray, 'atmosphere', { ...params, reliefSourceCapability: 'single-point-v3' });
  assert.notEqual(pair, single);
  assert.match(pair, /pointPairReliefSource:v3-v4-parent1/);
  assert.doesNotMatch(single, /pointPairReliefSource:v3-v4-parent1/);
  const range = h.window.EngineWgslModuleSelector.functionRange;
  assert.notEqual(range(pair, 'globalReliefTraceSample').text, range(single, 'globalReliefTraceSample').text);
  assert.match(range(pair, 'atmosphereMain').text, /fn atmosphereMain\(/);
  assert.match(range(single, 'atmosphereMain').text, /fn atmosphereMain\(/);
});
