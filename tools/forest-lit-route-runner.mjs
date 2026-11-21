#!/usr/bin/env node
/**
 * Compact adapter: TEMP forest-lod-live-gate owned-browser capture pattern →
 * forest-lit-route capture/pair receipts. No new browser stack or duplicate schemas.
 *
 * Sessions: test-owned browser process, or an explicitly supplied isolated session.
 * Never attaches to user Chrome. Fail closed when ownership/host/revision unavailable.
 * Tests may inject a host; live CDP spawn is optional and stops on permission denial.
 */
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  DEFAULT_LIT_SCENE_CROP,
  NEAR_BLACK_MEAN_RGB255,
  cropRasterMeanRgb,
  decodePngRaster,
  compareForestLitRoutePair,
  loadForestLitRouteCapture,
} from './forest-lit-route-pair.mjs';
import {
  FIXED_ROUTE_NADIR_HEIGHTS_M,
  FIXED_ROUTE_UTC,
  assertPairReadyPoseEntry,
  browserEvaluationSource,
  buildCaptureEnvelope,
  captureForestLitRoutePoseAtStablePose,
  captureIntegrationContract,
} from './forest-lit-route-capture.mjs';

export const RUNNER = 'forest-lit-route-runner-v1';
export const LIVE_GATE_TEMP_DIR = 'forest-lod-live-gate-tools';
export const LIVE_GATE_RUNNER_NAME = 'run-forest-lod-gate.mjs';
export const SESSION_OWNED = 'owned';
export const SESSION_ISOLATED = 'isolated';

const fail = (message) => {
  const error = new Error(message);
  error.code = 'FOREST_LIT_ROUTE_RUNNER';
  throw error;
};
const requireThat = (ok, message) => {
  if (!ok) fail(message);
};
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isHex40 = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

/** Read-only TEMP roots that may hold the previously permitted live-gate runner. */
export function candidateLiveGateTempRoots(env = process.env) {
  const roots = [];
  const push = (base) => {
    if (typeof base === 'string' && base.length > 0) roots.push(resolve(join(base, LIVE_GATE_TEMP_DIR)));
  };
  if (env.AIR_FOREST_LIVE_GATE_TEMP) roots.push(resolve(env.AIR_FOREST_LIVE_GATE_TEMP));
  push(env.TEMP);
  push(env.TMP);
  push(env.TMPDIR);
  if (env.LOCALAPPDATA) push(join(env.LOCALAPPDATA, 'Temp'));
  if (env.USERPROFILE) push(join(env.USERPROFILE, 'AppData', 'Local', 'Temp'));
  push(tmpdir());
  return [...new Set(roots)];
}

export function resolveLiveGateRunnerReference(env = process.env) {
  for (const root of candidateLiveGateTempRoots(env)) {
    const runnerPath = join(root, LIVE_GATE_RUNNER_NAME);
    if (existsSync(runnerPath)) {
      return {
        available: true,
        root,
        runnerPath,
        pattern: 'owned-chrome-cdp-static-dist',
        note: 'Read-only OS TEMP reference for owned-browser capture pattern; not a user-Chrome attach target.',
      };
    }
  }
  return {
    available: false,
    root: null,
    runnerPath: null,
    pattern: null,
    note: 'TEMP forest-lod-live-gate-tools/run-forest-lod-gate.mjs absent',
  };
}

/**
 * Fail closed unless the session is test-owned or an explicitly marked isolated session.
 * Attaching to an existing user Chrome CDP endpoint is rejected.
 */
export function admitBrowserSession(session = {}) {
  requireThat(session && typeof session === 'object', 'browser session object required');
  const kind = session.kind;
  if (kind === SESSION_OWNED) {
    requireThat(Number.isInteger(session.ownedPid) && session.ownedPid > 0, 'owned session requires ownedPid');
    requireThat(typeof session.userDataDir === 'string' && session.userDataDir.length > 0, 'owned session requires userDataDir');
    requireThat(session.attachToUserChrome !== true, 'owned session must not set attachToUserChrome');
    return Object.freeze({
      kind: SESSION_OWNED,
      ownedPid: session.ownedPid,
      userDataDir: session.userDataDir,
      cdpPort: session.cdpPort ?? null,
      admitted: true,
    });
  }
  if (kind === SESSION_ISOLATED) {
    requireThat(session.isolatedSession === true, 'isolated session requires isolatedSession:true');
    requireThat(session.attachToUserChrome !== true, 'isolated session must not attach to user Chrome');
    return Object.freeze({
      kind: SESSION_ISOLATED,
      isolatedSession: true,
      cdpPort: session.cdpPort ?? null,
      hostInjected: session.hostInjected === true,
      admitted: true,
    });
  }
  fail('browser session refused: only test-owned browser process or explicitly supplied isolated session; no attaching to user Chrome');
}

export function buildLitRouteTargetPath(contract = captureIntegrationContract()) {
  const q = contract.requiredQuery;
  const params = new URLSearchParams({
    scene: q.scene,
    forestTiles: String(q.forestTiles),
    framePerf: String(q.framePerf),
    gpuPassPerf: String(q.gpuPassPerf),
    worldTime: q.worldTime,
    autoIso: String(q.autoIso),
  });
  return `/ground/?${params.toString()}`;
}

export function buildDefaultNadirPoses(heights = FIXED_ROUTE_NADIR_HEIGHTS_M) {
  requireThat(Array.isArray(heights) && heights.length >= 2, 'nadir height ladder required');
  return heights.map((height) => {
    requireThat(isFiniteNumber(height) && height > 0, 'nadir height');
    return Object.freeze([0, height, 0]);
  });
}

/**
 * In-page free-cam nadir pose hook reused by owned CDP hosts (live-gate motion pattern).
 * Host evaluates this after ensuring free camera mode; does not invent a second camera API.
 */
export function nadirPoseInjectionSource(pose) {
  requireThat(Array.isArray(pose) && pose.length === 3 && pose.every(isFiniteNumber), 'pose [x,y,z]');
  return `(() => {
    const pose = ${JSON.stringify(pose)};
    const toggle = document.getElementById('cameraModeToggle');
    const label = toggle ? String(toggle.textContent || '') : '';
    const wantsFree = !/free|свобод/i.test(label);
    if (toggle && wantsFree) toggle.click();
    const iso = document.getElementById('autoISO');
    if (iso && iso.checked) iso.checked = false;
    const hook = window.EngineCamera?.qaInjectFreeEye
      || window.EngineMotionHistory?.qaInjectFreeEye
      || window.__airForestLitInjectFreeEye;
    if (typeof hook === 'function') {
      hook({eye: {x: pose[0], y: pose[1], z: pose[2]}, yawDeg: 180, pitchDeg: -89.9, rollDeg: 0});
      return {ok: true, mode: 'hook', pose};
    }
    // Fail closed when no existing motion/pose hook is published on the page.
    return {ok: false, error: 'no existing free-eye motion/pose hook on page', pose};
  })()`;
}

export function litCropFromPngBytes(pngBytes, crop = DEFAULT_LIT_SCENE_CROP) {
  requireThat(Buffer.isBuffer(pngBytes) || pngBytes instanceof Uint8Array, 'PNG bytes required');
  const raster = decodePngRaster(pngBytes);
  const stats = cropRasterMeanRgb(raster, crop);
  requireThat(!stats.nearBlack && stats.meanRgb255 >= NEAR_BLACK_MEAN_RGB255, 'lit crop near-black');
  return {
    x: stats.crop.x,
    y: stats.crop.y,
    width: stats.crop.width,
    height: stats.crop.height,
    pixels: stats.pixels,
    meanRgb255: stats.meanRgb255,
    rgbaSha256: stats.sha256,
  };
}

export function writeRevisionTaggedCapture({
  runRoot,
  revision,
  dirty = false,
  labeledCurrent = false,
  poses,
  exposure,
  variant = 'tiles-16',
  targetPath = null,
  packageHashes = null,
  extraMeta = null,
} = {}) {
  requireThat(typeof runRoot === 'string' && runRoot.length > 0, 'runRoot required');
  requireThat(isHex40(revision), 'revision must be 40-hex');
  requireThat(Array.isArray(poses) && poses.length >= 2, 'at least two pair-ready poses');
  for (let i = 0; i < poses.length; i++) assertPairReadyPoseEntry(poses[i]);
  const resultsDir = join(runRoot, 'results');
  mkdirSync(resultsDir, {recursive: true});
  const envelope = buildCaptureEnvelope({revision, dirty, labeledCurrent, exposure: exposure || poses[0].exposure});
  const contract = captureIntegrationContract();
  const meta = {
    VARIANT: variant,
    runner: RUNNER,
    targetPath: targetPath || buildLitRouteTargetPath(contract),
    packageHashes: packageHashes || {
      buildInfo: {schemaVersion: 1, revision, dirty: dirty === true, builtAt: new Date().toISOString()},
    },
    labeledCurrent: labeledCurrent === true,
    ...(extraMeta && typeof extraMeta === 'object' ? extraMeta : {}),
  };
  writeFileSync(join(resultsDir, 'route.json'), JSON.stringify(poses, null, 2));
  writeFileSync(join(resultsDir, 'capture.json'), JSON.stringify(envelope, null, 2));
  writeFileSync(join(resultsDir, 'meta.json'), JSON.stringify(meta, null, 2));
  writeFileSync(join(resultsDir, 'summary.json'), JSON.stringify({
    verdict: 'pair-ready-capture',
    runner: RUNNER,
    revision,
    dirty: dirty === true,
    poseCount: poses.length,
    fpsAccepted: false,
    visualAccepted: false,
    at: new Date().toISOString(),
  }, null, 2));
  return {resultsDir, envelope, meta, poseCount: poses.length};
}

/**
 * Drive an injectable host through stabilize → capture → lit crop → pair-ready write.
 * Host contract (live-gate shaped): bringToFront?, stabilizePose(pose), waitForGpuSettle?,
 * evaluateCapture(args)|evaluate(source), screenshot(name) → {name,bytes,sha256,pngBytes}.
 */
export async function captureLitRouteWithHost({
  host,
  session,
  revision,
  dirty = false,
  labeledCurrent = false,
  runRoot,
  poses = null,
  requireCommands = false,
  variant = 'tiles-16',
  packageHashes = null,
} = {}) {
  const admitted = admitBrowserSession(session);
  requireThat(host && typeof host === 'object', 'injectable host required');
  requireThat(typeof host.stabilizePose === 'function', 'host.stabilizePose required (existing motion/pose hook)');
  requireThat(
    typeof host.screenshot === 'function',
    'host.screenshot required (owned Page.captureScreenshot pattern)',
  );
  requireThat(
    typeof host.evaluateCapture === 'function' || typeof host.evaluate === 'function',
    'host.evaluateCapture or host.evaluate required',
  );
  requireThat(isHex40(revision), 'revision must be 40-hex');
  requireThat(typeof runRoot === 'string' && runRoot.length > 0, 'runRoot required');

  const routePoses = poses || buildDefaultNadirPoses();
  const captureFnSource = browserEvaluationSource();
  const writtenPoses = [];

  for (let index = 0; index < routePoses.length; index++) {
    const pose = routePoses[index];
    if (typeof host.bringToFront === 'function') await host.bringToFront();
    const stabilized = await host.stabilizePose(pose, {index});
    requireThat(stabilized?.ok !== false, `stabilizePose failed for pose[${index}]`);
    if (typeof host.waitForGpuSettle === 'function') await host.waitForGpuSettle({pose, index});

    let entry;
    if (typeof host.evaluateCapture === 'function') {
      entry = await host.evaluateCapture({pose, requireCommands});
    } else {
      const fn = await host.evaluate(`(${captureFnSource})`);
      requireThat(typeof fn === 'function' || typeof fn === 'string', 'evaluate must return capture function or source');
      if (typeof host.evaluateInPageCapture === 'function') {
        entry = await host.evaluateInPageCapture({pose, requireCommands});
      } else {
        // Node-injected hosts may call the module capture with page globals.
        requireThat(typeof host.pageGlobals === 'object', 'host.pageGlobals required when evaluateCapture absent');
        entry = captureForestLitRoutePoseAtStablePose({pose, requireCommands}, host.pageGlobals);
      }
    }
    requireThat(entry && typeof entry === 'object', `capture entry missing for pose[${index}]`);

    const shotName = `pose-${index}.png`;
    const shot = await host.screenshot(shotName, {pose, index});
    const pngBytes = shot?.pngBytes || shot?.bytesBuffer || null;
    requireThat(pngBytes, 'screenshot pngBytes required for lit crop');
    const pngBuf = Buffer.from(pngBytes);
    const shotSha = sha256(pngBuf);
    requireThat(Number.isInteger(shot.bytes) ? shot.bytes === pngBuf.length : true, 'screenshot bytes length');
    if (typeof shot.sha256 === 'string') requireThat(shot.sha256 === shotSha, 'screenshot sha256 must match pngBytes');
    const litSceneCrop = litCropFromPngBytes(pngBuf);
    entry.litSceneCrop = litSceneCrop;
    entry.shot = {name: shotName, bytes: pngBuf.length, sha256: shotSha};
    assertPairReadyPoseEntry(entry);
    writtenPoses.push(entry);

    const resultsDir = join(runRoot, 'results');
    mkdirSync(resultsDir, {recursive: true});
    writeFileSync(join(resultsDir, shotName), pngBuf);
  }

  const written = writeRevisionTaggedCapture({
    runRoot,
    revision,
    dirty,
    labeledCurrent,
    poses: writtenPoses,
    exposure: writtenPoses[0].exposure,
    variant,
    packageHashes,
    extraMeta: {session: admitted, liveGatePattern: 'forest-lod-live-gate-owned-cdp'},
  });
  return {
    runner: RUNNER,
    session: admitted,
    revision,
    dirty: dirty === true,
    poseCount: writtenPoses.length,
    resultsDir: written.resultsDir,
    poses: writtenPoses,
    pairReady: true,
    fpsAccepted: false,
    visualAccepted: false,
  };
}

/**
 * Probe whether a live owned capture can proceed in this environment.
 * Does not spawn Chrome, install, override security, or attach to user tabs.
 */
export function probeActualRunReadiness(env = process.env) {
  const liveGate = resolveLiveGateRunnerReference(env);
  const blockers = [];
  if (!liveGate.available) blockers.push('previously permitted TEMP live-gate runner absent');
  if (!env.FOREST_LOD_DIST && !env.AIR_FOREST_LIT_DIST) {
    blockers.push('FOREST_LOD_DIST / AIR_FOREST_LIT_DIST not set (no staged dist for owned Chrome)');
  }
  if (!env.FOREST_LOD_RUN_ROOT && !env.AIR_FOREST_LIT_RUN_ROOT) {
    blockers.push('FOREST_LOD_RUN_ROOT / AIR_FOREST_LIT_RUN_ROOT not set');
  }
  // Worktree CLI denies taskkill; owned Chrome cleanup from live-gate pattern cannot run here.
  if (env.AIR_FOREST_LIT_ALLOW_OWNED_CHROME !== '1') {
    blockers.push('owned Chrome spawn not permitted in this session (set AIR_FOREST_LIT_ALLOW_OWNED_CHROME=1 only when coordinator authorizes; cleanup/taskkill may still be denied)');
  }
  return {
    runner: RUNNER,
    liveGate,
    targetPath: buildLitRouteTargetPath(),
    utc: FIXED_ROUTE_UTC,
    nadirHeightsM: [...FIXED_ROUTE_NADIR_HEIGHTS_M],
    ready: blockers.length === 0,
    blockers,
    gpuCaptureAttempted: false,
    visualAccepted: false,
    fpsAccepted: false,
    scope: 'Adapter + injected-host tests only until owned capture is explicitly permitted',
  };
}

export function runnerIntegrationContract() {
  const capture = captureIntegrationContract();
  return {
    runner: RUNNER,
    captureProducer: capture.producer,
    pairFormat: capture.pairFormat,
    captureFormat: capture.captureFormat,
    sessionPolicy: {
      allowed: [SESSION_OWNED, SESSION_ISOLATED],
      forbidden: ['attach', 'user-chrome', 'shared-profile'],
      requireExplicitIsolatedFlag: true,
    },
    liveGateReference: LIVE_GATE_TEMP_DIR + '/' + LIVE_GATE_RUNNER_NAME,
    motionPoseHook: 'host.stabilizePose → optional page EngineCamera/EngineMotionHistory qaInjectFreeEye',
    captureHook: 'browserEvaluationSource / captureForestLitRoutePoseAtStablePose',
    screenshotHook: 'Page.captureScreenshot owned pattern',
    requiredQuery: capture.requiredQuery,
    hostSteps: [
      'admitBrowserSession(owned|isolated)',
      'stabilizePose via existing motion/pose hook (no user-Chrome attach)',
      'evaluate captureForestLitRoutePoseAtStablePose atomically',
      'screenshot + litCropFromPngBytes(450×547)',
      'writeRevisionTaggedCapture → offline forest-lit-route-pair compare',
    ],
    notAccepted: ['FPS', 'visual equivalence', 'deploy', 'user Chrome attach', 'synthetic samples'],
  };
}

export function main(argv = process.argv.slice(2), env = process.env) {
  if (argv[0] === 'probe' || argv[0] === 'status') {
    const report = probeActualRunReadiness(env);
    console.log(JSON.stringify(report, null, 2));
    return report.ready ? 0 : 2;
  }
  if (argv[0] === 'integration-contract') {
    console.log(JSON.stringify(runnerIntegrationContract(), null, 2));
    return 0;
  }
  if (argv[0] === 'live-gate-ref') {
    console.log(JSON.stringify(resolveLiveGateRunnerReference(env), null, 2));
    return resolveLiveGateRunnerReference(env).available ? 0 : 2;
  }
  if (argv[0] === 'capture') {
    const readiness = probeActualRunReadiness(env);
    console.log(JSON.stringify({
      verdict: 'refused',
      reason: 'live owned capture stopped: use injected host in tests, or authorize owned Chrome via coordinator',
      readiness,
      runnableWhenPermitted: [
        'AIR_FOREST_LIT_ALLOW_OWNED_CHROME=1 FOREST_LOD_DIST=<staged> FOREST_LOD_RUN_ROOT=<unique-temp> node tools/forest-lit-route-runner.mjs capture',
        'node --test tests/forest-lit-route-pair.test.mjs',
        'node tools/forest-lit-route-pair.mjs compare <baseline> <candidate>',
      ],
    }, null, 2));
    return 2;
  }
  if (argv[0] === 'compare') {
    requireThat(argv.length === 3 || argv.length === 4, 'Usage: compare <baselineDir> <candidateDir> [currentRevision]');
    const baseline = loadForestLitRouteCapture(argv[1], {deriveLitCropsFromShots: true});
    const candidate = loadForestLitRouteCapture(argv[2], {deriveLitCropsFromShots: true});
    const report = compareForestLitRoutePair(baseline, candidate, {currentRevision: argv[3] || null});
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }
  fail('Usage: forest-lit-route-runner.mjs probe | integration-contract | live-gate-ref | capture | compare <b> <c> [rev]');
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
