import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {deflateSync} from 'node:zlib';
import {
  CAPTURE_FORMAT,
  DEFAULT_LIT_SCENE_CROP,
  NEAR_BLACK_MEAN_RGB255,
  compareForestLitRoutePair,
  cropRasterMeanRgb,
  decodePngRaster,
  inspectRetainedFixedRouteTemp,
  loadForestLitRouteCapture,
} from '../tools/forest-lit-route-pair.mjs';
import {
  FIXED_ROUTE_UTC,
  PRODUCER,
  assertPairReadyPoseEntry,
  buildCaptureEnvelope,
  captureForestLitRoutePoseAtStablePose,
  captureIntegrationContract,
} from '../tools/forest-lit-route-capture.mjs';
import {
  RUNNER,
  SESSION_ISOLATED,
  SESSION_OWNED,
  admitBrowserSession,
  buildDefaultNadirPoses,
  buildLitRouteTargetPath,
  captureLitRouteWithHost,
  litCropFromPngBytes,
  probeActualRunReadiness,
  resolveLiveGateRunnerReference,
  runnerIntegrationContract,
  writeRevisionTaggedCapture,
} from '../tools/forest-lit-route-runner.mjs';

const REV_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const REV_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const REV_OLD = 'cccccccccccccccccccccccccccccccccccccccc';
const UTC = '2026-11-14T13:00:00.000Z';
const CROP_PIXELS = DEFAULT_LIT_SCENE_CROP.width * DEFAULT_LIT_SCENE_CROP.height;

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Solid RGB PNG for crop/mean tests. */
function solidPng(width, height, rgb) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const o = y * (stride + 1) + 1 + x * 3;
      raw[o] = rgb[0];
      raw[o + 1] = rgb[1];
      raw[o + 2] = rgb[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function coverage(overrides = {}) {
  return {
    ok: true,
    tileCount: 16,
    plannedTiles: 16,
    coveredTrees: 17408,
    totalRuns: 20,
    distinctModels: 16,
    ...overrides,
  };
}

function poseEntry({pose, coverage: cov, meanRgb255 = 32, samples = null, commands = null}) {
  const href = `http://127.0.0.1:9/ground/?scene=forest&forestTiles=16&framePerf=1&gpuPassPerf=1&worldTime=${encodeURIComponent(UTC)}&autoIso=0`;
  const count = samples ? samples.length : 8;
  return {
    pose,
    exposure: {mode: 'manual', autoIso: false},
    litSceneCrop: {
      ...DEFAULT_LIT_SCENE_CROP,
      pixels: CROP_PIXELS,
      meanRgb255,
      rgbaSha256: '0'.repeat(64),
    },
    commands,
    samples,
    frame: {
      ok: true,
      href,
      context: {
        scene: 'forest',
        backend: 'webgpu',
        cameraMode: 'free',
        renderWidth: 632,
        renderHeight: 352,
        displayWidth: 1264,
        displayHeight: 705,
        pixelScale: 2,
        fov: 120,
        cameraHeight: pose[1],
        forestTileCoverage: [cov],
      },
      gpuFrame: {count, median: 3.0, p95: 4.0},
      gpuPasses: {
        'static-sun-shadow': {count, median: 0.3, p95: 0.5},
        'pro-trace': {count, median: 0.1, p95: 0.2},
      },
      gpuCapability: {available: true, reason: null},
    },
    shot: {name: `pose-${pose[1]}.png`, bytes: 12, sha256: '1'.repeat(64)},
  };
}

function writeCapture(dir, {revision, dirty = false, labeledCurrent = false, poses, routeOverride = null}) {
  const results = join(dir, 'results');
  mkdirSync(results, {recursive: true});
  const route = routeOverride || poses;
  writeFileSync(join(results, 'route.json'), JSON.stringify(route));
  writeFileSync(join(results, 'meta.json'), JSON.stringify({
    VARIANT: 'tiles-16',
    targetPath: `/ground/?scene=forest&forestTiles=16&worldTime=${encodeURIComponent(UTC)}`,
    packageHashes: {
      buildInfo: {schemaVersion: 1, revision, dirty, builtAt: '2026-11-21T00:00:00.000Z'},
    },
    labeledCurrent,
  }));
  writeFileSync(join(results, 'capture.json'), JSON.stringify({
    format: CAPTURE_FORMAT,
    revision,
    dirty,
    labeledCurrent,
    exposure: {mode: 'manual', autoIso: false},
  }));
  writeFileSync(join(results, 'summary.json'), JSON.stringify({verdict: 'ran'}));
}

function loadPairDirs(mutate = {}) {
  const root = mkdtempSync(join(tmpdir(), 'forest-lit-pair-'));
  const baselineDir = join(root, 'baseline');
  const candidateDir = join(root, 'candidate');
  const poses = [
    poseEntry({pose: [0, 50, 0], coverage: coverage(), samples: [2.5, 3, 3, 3.2, 2.8, 3.1, 2.9, 3]}),
    poseEntry({pose: [98, 100, -98], coverage: coverage({totalRuns: 32}), samples: [3.5, 3.6, 3.4, 3.7, 3.5, 3.6, 3.5, 3.8]}),
  ];
  writeCapture(baselineDir, {revision: REV_A, poses: mutate.baselinePoses || poses, labeledCurrent: mutate.baselineCurrent});
  writeCapture(candidateDir, {
    revision: mutate.candidateRevision || REV_B,
    poses: mutate.candidatePoses || poses,
    labeledCurrent: mutate.candidateCurrent,
    dirty: mutate.candidateDirty,
  });
  return {
    root,
    baseline: loadForestLitRouteCapture(baselineDir),
    candidate: loadForestLitRouteCapture(candidateDir),
  };
}

test('PNG crop mean rejects near-black and accepts documented 246150 lit crop', () => {
  const png = solidPng(500, 600, [40, 40, 40]);
  const raster = decodePngRaster(png);
  const ok = cropRasterMeanRgb(raster, DEFAULT_LIT_SCENE_CROP);
  assert.equal(ok.pixels, CROP_PIXELS);
  assert.equal(ok.meanRgb255, 40);
  assert.equal(ok.nearBlack, false);
  const black = cropRasterMeanRgb(decodePngRaster(solidPng(500, 600, [0, 0, 0])), DEFAULT_LIT_SCENE_CROP);
  assert.equal(black.nearBlack, true);
  assert.ok(black.meanRgb255 < NEAR_BLACK_MEAN_RGB255);
});

test('comparable pair: distinct revisions, same route/camera/UTC/exposure/resolution/LOD/GPU samples', () => {
  const {root, baseline, candidate} = loadPairDirs();
  try {
    const report = compareForestLitRoutePair(baseline, candidate);
    assert.equal(report.status, 'forest-lit-route-pair-comparable');
    assert.equal(report.baselineRevision, REV_A);
    assert.equal(report.candidateRevision, REV_B);
    assert.equal(report.poseCount, 2);
    assert.equal(report.fpsAccepted, false);
    assert.equal(report.poses[0].hasSamples, true);
    assert.equal(report.poses[0].coverage.coveredTrees, 17408);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test('fail closed: same revision, missing exposure, near-black, coverage mismatch, incomparable samples', () => {
  const root = mkdtempSync(join(tmpdir(), 'forest-lit-pair-neg-'));
  try {
    const poses = [
      poseEntry({pose: [0, 50, 0], coverage: coverage(), samples: [2, 2, 2, 2, 2, 2, 2, 2]}),
      poseEntry({pose: [1, 100, -1], coverage: coverage(), samples: [2, 2, 2, 2, 2, 2, 2, 2]}),
    ];
    writeCapture(join(root, 'a'), {revision: REV_A, poses});
    writeCapture(join(root, 'same'), {revision: REV_A, poses});
    assert.throws(
      () => compareForestLitRoutePair(loadForestLitRouteCapture(join(root, 'a')), loadForestLitRouteCapture(join(root, 'same'))),
      /distinct revision/,
    );

    const noExposure = structuredClone(poses);
    for (const entry of noExposure) {
      delete entry.exposure;
      entry.frame.href = `http://127.0.0.1:9/ground/?scene=forest&forestTiles=16&worldTime=${encodeURIComponent(UTC)}`;
    }
    const noExpDir = join(root, 'noexp');
    writeCapture(noExpDir, {revision: REV_B, poses: noExposure});
    writeFileSync(join(noExpDir, 'results', 'capture.json'), JSON.stringify({
      format: CAPTURE_FORMAT,
      revision: REV_B,
      dirty: false,
      labeledCurrent: false,
    }));
    assert.throws(() => loadForestLitRouteCapture(noExpDir), /exposure/);

    const black = structuredClone(poses);
    black[0].litSceneCrop.meanRgb255 = 1;
    writeCapture(join(root, 'black'), {revision: REV_B, poses: black});
    assert.throws(() => loadForestLitRouteCapture(join(root, 'black')), /near-black/);

    const cov = structuredClone(poses);
    cov[1].frame.context.forestTileCoverage[0].totalRuns = 19;
    writeCapture(join(root, 'cov'), {revision: REV_B, poses: cov});
    assert.throws(
      () => compareForestLitRoutePair(loadForestLitRouteCapture(join(root, 'a')), loadForestLitRouteCapture(join(root, 'cov'))),
      /LOD coverage/,
    );

    const noSamples = poses.map((entry) => {
      const copy = structuredClone(entry);
      delete copy.samples;
      return copy;
    });
    writeCapture(join(root, 'nosamples'), {revision: REV_B, poses: noSamples});
    assert.throws(
      () => compareForestLitRoutePair(loadForestLitRouteCapture(join(root, 'a')), loadForestLitRouteCapture(join(root, 'nosamples'))),
      /incomparable FPS/,
    );
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test('fail closed: old artifact mislabelled as current', () => {
  const {root, baseline, candidate} = loadPairDirs({candidateCurrent: true, candidateRevision: REV_OLD});
  try {
    assert.throws(
      () => compareForestLitRoutePair(baseline, candidate, {currentRevision: REV_B}),
      /mislabelled as current/,
    );
    const ok = compareForestLitRoutePair(
      baseline,
      loadForestLitRouteCapture(join(root, 'candidate')),
      {currentRevision: REV_OLD},
    );
    // dirty default false — still comparable when revision matches label
    assert.equal(ok.candidateRevision, REV_OLD);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test('retained TEMP fixed-route is read-only probed and fail-closed for lit-pair gaps when incomplete', () => {
  const report = inspectRetainedFixedRouteTemp();
  assert.equal(typeof report.root, 'string');
  assert.ok(report.root.replace(/\\/g, '/').endsWith('/air-forest-fixed-route-tiles-16'));
  if (!report.available) {
    assert.equal(report.usableAsLitPairCapture, false);
    assert.ok(report.gaps.length >= 1);
    return;
  }
  // Historical fixed-route smoke is format reference only until exposure/samples/crops qualify.
  if (!report.usableAsLitPairCapture) {
    assert.ok(report.gaps.some((gap) => /exposure|samples|lit|revision|near-black|crop/i.test(gap)));
    assert.match(report.status, /incomplete|unreadable/);
    if (report.revision) assert.match(report.revision, /^[a-f0-9]{40}$/);
  } else {
    assert.ok(/^[a-f0-9]{40}$/.test(report.revision));
    assert.ok(report.poseCount >= 2);
  }
});

function acceptedCommandsWitness(overrides = {}) {
  const base = coverage();
  return {
    source: 'accepted-forest-tile-draws',
    viewId: 'mono',
    ok: true,
    plannedTiles: base.plannedTiles,
    coveredTrees: base.coveredTrees,
    totalRuns: base.totalRuns,
    distinctModels: base.distinctModels,
    commands: [{
      tileId: 'tile-0',
      runs: 2,
      high: [{firstIndex: 0, indexCount: 3}],
      simplified: [],
      voxel: [],
      aggregate: [],
    }],
    ...overrides,
  };
}

function mockCaptureGlobals({
  samples = [2.5, 3, 3.2, 2.8],
  coverageOverrides = {},
  commands = undefined,
  autoIsoChecked = false,
  visibilityState = 'visible',
  focused = true,
  cameraHeight = 50,
  href = null,
  snapshotNull = false,
  samplesNull = false,
  gpuAvailable = true,
} = {}) {
  const cov = coverage(coverageOverrides);
  if (commands !== undefined) cov.commands = commands;
  const hrefValue = href || `http://127.0.0.1:9/ground/?scene=forest&forestTiles=16&framePerf=1&gpuPassPerf=1&worldTime=${encodeURIComponent(FIXED_ROUTE_UTC)}&autoIso=0`;
  const count = samples.length;
  let atomicCalls = 0;
  const snapshot = {
    visibilityState,
    documentFocused: focused,
    context: {
      scene: 'forest',
      backend: 'webgpu',
      cameraMode: 'free',
      renderWidth: 632,
      renderHeight: 352,
      displayWidth: 1264,
      displayHeight: 705,
      pixelScale: 2,
      fov: 120,
      cameraHeight,
      forestTileCoverage: [cov],
    },
    gpuFrame: {count, median: 3, p95: 3.2},
    gpuPasses: {'static-sun-shadow': {count, median: 0.3, p95: 0.5}},
    gpuCapability: {available: gpuAvailable, reason: gpuAvailable ? null : 'missing'},
  };
  return {
    atomicCalls: () => atomicCalls,
    globals: {
      document: {
        visibilityState,
        hasFocus: () => focused,
        getElementById: (id) => (id === 'autoISO' ? {checked: autoIsoChecked} : null),
      },
      location: {href: hrefValue},
      window: {
        EngineFramePerf: {
          snapshotActive() {
            atomicCalls += 1;
            return snapshotNull ? null : snapshot;
          },
          copyActiveGpuFrameSamples() {
            atomicCalls += 1;
            if (samplesNull) return null;
            return {
              samples: samples.slice(),
              count: samples.length,
              source: 'gpu-timestamp-query',
              gpuCapability: {available: gpuAvailable, reason: gpuAvailable ? null : 'missing'},
            };
          },
        },
      },
    },
  };
}

test('capture producer: atomic snapshot+samples emit pair fields; fail closed on absent real data', () => {
  const {globals, atomicCalls} = mockCaptureGlobals();
  const entry = captureForestLitRoutePoseAtStablePose({
    pose: [0, 50, 0],
    litSceneCrop: {...DEFAULT_LIT_SCENE_CROP, pixels: CROP_PIXELS, meanRgb255: 32, rgbaSha256: 'a'.repeat(64)},
    shot: {name: 'pose-50.png', bytes: 12, sha256: 'b'.repeat(64)},
  }, globals);
  assert.equal(atomicCalls(), 2);
  assert.equal(entry.producer, PRODUCER);
  assert.equal(entry.exposure.autoIso, false);
  assert.equal(entry.visibility.visibilityState, 'visible');
  assert.equal(entry.samples.length, 4);
  assert.equal(entry.frame.gpuFrame.count, 4);
  assert.equal(entry.frame.context.forestTileCoverage[0].coveredTrees, 17408);
  assert.equal(entry.submittedCommandEvidence.source, 'forestTileSubmittedCoverage');
  assert.equal(entry.submittedCommandEvidence.status, 'unavailable');
  assert.equal(entry.commands, null);
  assert.match(entry.submittedCommandEvidence.note, /falling back/);
  assertPairReadyPoseEntry(entry);

  const env = buildCaptureEnvelope({revision: REV_A, exposure: entry.exposure});
  assert.equal(env.format, CAPTURE_FORMAT);
  assert.equal(env.producer, PRODUCER);

  assert.throws(
    () => captureForestLitRoutePoseAtStablePose({pose: [0, 50, 0]}, mockCaptureGlobals({snapshotNull: true}).globals),
    /snapshotActive returned null/,
  );
  assert.throws(
    () => captureForestLitRoutePoseAtStablePose({pose: [0, 50, 0]}, mockCaptureGlobals({samplesNull: true}).globals),
    /copyActiveGpuFrameSamples returned null/,
  );
  assert.throws(
    () => captureForestLitRoutePoseAtStablePose({pose: [0, 50, 0]}, mockCaptureGlobals({autoIsoChecked: true}).globals),
    /autoISO/,
  );
  assert.throws(
    () => captureForestLitRoutePoseAtStablePose({pose: [0, 50, 0]}, mockCaptureGlobals({visibilityState: 'hidden'}).globals),
    /visible/,
  );
  assert.throws(
    () => captureForestLitRoutePoseAtStablePose({pose: [0, 50, 0]}, mockCaptureGlobals({gpuAvailable: false, samples: [1, 2]}).globals),
    /gpuCapability/,
  );
  assert.throws(
    () => captureForestLitRoutePoseAtStablePose({pose: [0, 50, 0], requireCommands: true}, globals),
    /submitted command evidence absent/,
  );
  assert.throws(
    () => assertPairReadyPoseEntry({...entry, litSceneCrop: undefined}),
    /litSceneCrop/,
  );
});

test('capture producer: accepted command witness, stale mismatch, and differing ranges', () => {
  const lit = {...DEFAULT_LIT_SCENE_CROP, pixels: CROP_PIXELS, meanRgb255: 32, rgbaSha256: 'a'.repeat(64)};
  const shot = {name: 'pose-50.png', bytes: 12, sha256: 'b'.repeat(64)};
  const witness = acceptedCommandsWitness();
  const withCommands = captureForestLitRoutePoseAtStablePose({
    pose: [0, 50, 0], litSceneCrop: lit, shot,
  }, mockCaptureGlobals({commands: witness}).globals);
  assert.equal(withCommands.submittedCommandEvidence.source, 'forestTileSubmittedCommands');
  assert.equal(withCommands.submittedCommandEvidence.status, 'accepted');
  assert.equal(withCommands.commands.source, 'accepted-forest-tile-draws');
  assert.deepEqual(withCommands.commands.commands[0].high, [{firstIndex: 0, indexCount: 3}]);
  assertPairReadyPoseEntry(withCommands);

  assert.throws(
    () => captureForestLitRoutePoseAtStablePose({pose: [0, 50, 0], litSceneCrop: lit, shot},
      mockCaptureGlobals({commands: acceptedCommandsWitness({totalRuns: 999})}).globals),
    /stale: totalRuns/,
  );
  assert.throws(
    () => captureForestLitRoutePoseAtStablePose({pose: [0, 50, 0], litSceneCrop: lit, shot},
      mockCaptureGlobals({
        coverageOverrides: {viewId: 'mono'},
        commands: acceptedCommandsWitness({viewId: 'stale-view'}),
      }).globals),
    /stale: viewId/,
  );
  assert.throws(
    () => captureForestLitRoutePoseAtStablePose({
      pose: [0, 50, 0], litSceneCrop: lit, shot, requireCommands: true, commands: null,
    }, mockCaptureGlobals().globals),
    /submitted command evidence absent/,
  );

  const other = captureForestLitRoutePoseAtStablePose({
    pose: [0, 50, 0], litSceneCrop: lit, shot,
  }, mockCaptureGlobals({
    commands: acceptedCommandsWitness({
      commands: [{
        tileId: 'tile-0',
        runs: 2,
        high: [{firstIndex: 9, indexCount: 3}],
        simplified: [],
        voxel: [],
        aggregate: [],
      }],
    }),
  }).globals);
  assert.notDeepEqual(withCommands.commands.commands[0].high, other.commands.commands[0].high);
  assert.notEqual(JSON.stringify(withCommands.commands), JSON.stringify(other.commands));
});

test('capture producer integration contract documents exact host steps and source limits', () => {
  const contract = captureIntegrationContract();
  assert.equal(contract.producer, PRODUCER);
  assert.equal(contract.utc, FIXED_ROUTE_UTC);
  assert.equal(contract.requiredQuery.autoIso, '0');
  assert.equal(contract.browserEvaluation.sameCallback, true);
  assert.equal(contract.sourceLimits.planCommandsOnWindow, false);
  assert.equal(contract.sourceLimits.submittedCoverageViaFramePerfContext, true);
  assert.equal(contract.sourceLimits.submittedCommandsViaFramePerfContext, true);
  assert.equal(contract.sourceLimits.submittedCommandsSource, 'accepted-forest-tile-draws');
  assert.equal(contract.sourceLimits.rejectedPlansAreNotWitnesses, true);
  assert.ok(contract.hostSteps.length >= 4);
});

test('producer pose entry loads through forest-lit-route-pair checker fields', () => {
  const root = mkdtempSync(join(tmpdir(), 'forest-lit-capture-'));
  try {
    const {globals} = mockCaptureGlobals({samples: [2.5, 3, 3, 3.2, 2.8, 3.1, 2.9, 3]});
    const pose = captureForestLitRoutePoseAtStablePose({
      pose: [0, 50, 0],
      litSceneCrop: {...DEFAULT_LIT_SCENE_CROP, pixels: CROP_PIXELS, meanRgb255: 40, rgbaSha256: 'c'.repeat(64)},
      shot: {name: 'pose-50.png', bytes: 8, sha256: 'd'.repeat(64)},
    }, globals);
    const pose2Globals = mockCaptureGlobals({
      samples: [3.5, 3.6, 3.4, 3.7, 3.5, 3.6, 3.5, 3.8],
      cameraHeight: 100,
      coverageOverrides: {totalRuns: 32},
    }).globals;
    const pose2 = captureForestLitRoutePoseAtStablePose({
      pose: [0, 100, 0],
      litSceneCrop: {...DEFAULT_LIT_SCENE_CROP, pixels: CROP_PIXELS, meanRgb255: 40, rgbaSha256: 'e'.repeat(64)},
      shot: {name: 'pose-100.png', bytes: 8, sha256: 'f'.repeat(64)},
    }, pose2Globals);
    writeCapture(join(root, 'baseline'), {revision: REV_A, poses: [pose, pose2]});
    writeCapture(join(root, 'candidate'), {revision: REV_B, poses: [structuredClone(pose), structuredClone(pose2)]});
    writeFileSync(join(root, 'baseline', 'results', 'capture.json'), JSON.stringify(buildCaptureEnvelope({
      revision: REV_A, exposure: pose.exposure,
    })));
    writeFileSync(join(root, 'candidate', 'results', 'capture.json'), JSON.stringify(buildCaptureEnvelope({
      revision: REV_B, exposure: pose.exposure,
    })));
    const report = compareForestLitRoutePair(
      loadForestLitRouteCapture(join(root, 'baseline')),
      loadForestLitRouteCapture(join(root, 'candidate')),
    );
    assert.equal(report.status, 'forest-lit-route-pair-comparable');
    assert.equal(report.poses[0].hasSamples, true);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test('runner session policy admits owned/isolated only; refuses user-Chrome attach', () => {
  const owned = admitBrowserSession({
    kind: SESSION_OWNED,
    ownedPid: 4242,
    userDataDir: join(tmpdir(), 'forest-lit-owned-profile'),
    cdpPort: 49512,
  });
  assert.equal(owned.admitted, true);
  assert.equal(owned.kind, SESSION_OWNED);
  const isolated = admitBrowserSession({
    kind: SESSION_ISOLATED,
    isolatedSession: true,
    hostInjected: true,
  });
  assert.equal(isolated.admitted, true);
  assert.throws(() => admitBrowserSession({kind: 'attach', cdpPort: 9222}), /user Chrome|isolated|owned/i);
  assert.throws(() => admitBrowserSession({kind: SESSION_ISOLATED}), /isolatedSession:true/);
  assert.throws(
    () => admitBrowserSession({kind: SESSION_OWNED, ownedPid: 1, userDataDir: 'x', attachToUserChrome: true}),
    /attachToUserChrome/,
  );
  const contract = runnerIntegrationContract();
  assert.equal(contract.runner, RUNNER);
  assert.equal(contract.requiredQuery.autoIso, '0');
  assert.match(buildLitRouteTargetPath(), /autoIso=0/);
  assert.equal(buildDefaultNadirPoses().length, 8);
});

test('runner with injected host writes revision-tagged pair-ready capture', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forest-lit-runner-'));
  const png = solidPng(500, 600, [42, 40, 38]);
  const crop = litCropFromPngBytes(png);
  assert.equal(crop.pixels, CROP_PIXELS);
  assert.ok(crop.meanRgb255 >= 8);

  const samplesA = [2.5, 3, 3, 3.2, 2.8, 3.1, 2.9, 3];
  const samplesB = [3.5, 3.6, 3.4, 3.7, 3.5, 3.6, 3.5, 3.8];
  let stabilizeCalls = 0;
  const host = {
    async stabilizePose(pose) {
      stabilizeCalls += 1;
      return {ok: true, pose};
    },
    async waitForGpuSettle() {},
    async evaluateCapture({pose}) {
      const height = pose[1];
      const samples = height === 50 ? samplesA : samplesB;
      const {globals} = mockCaptureGlobals({
        samples,
        cameraHeight: height,
        coverageOverrides: height === 100 ? {totalRuns: 32} : {},
      });
      return captureForestLitRoutePoseAtStablePose({pose}, globals);
    },
    async screenshot(name) {
      return {
        name,
        bytes: png.length,
        sha256: createHash('sha256').update(png).digest('hex'),
        pngBytes: png,
      };
    },
  };

  try {
    const result = await captureLitRouteWithHost({
      host,
      session: {kind: SESSION_ISOLATED, isolatedSession: true, hostInjected: true},
      revision: REV_A,
      dirty: false,
      runRoot: join(root, 'baseline'),
      poses: [[0, 50, 0], [0, 100, 0]],
    });
    assert.equal(result.pairReady, true);
    assert.equal(result.poseCount, 2);
    assert.equal(stabilizeCalls, 2);
    assert.equal(result.fpsAccepted, false);

    const candidatePoses = result.poses.map((entry) => structuredClone(entry));
    writeRevisionTaggedCapture({
      runRoot: join(root, 'candidate'),
      revision: REV_B,
      poses: candidatePoses,
      exposure: candidatePoses[0].exposure,
    });
    // Copy PNGs for candidate load-with-derive path safety.
    writeFileSync(join(root, 'candidate', 'results', 'pose-0.png'), png);
    writeFileSync(join(root, 'candidate', 'results', 'pose-1.png'), png);

    const report = compareForestLitRoutePair(
      loadForestLitRouteCapture(join(root, 'baseline')),
      loadForestLitRouteCapture(join(root, 'candidate')),
    );
    assert.equal(report.status, 'forest-lit-route-pair-comparable');
    assert.equal(report.baselineRevision, REV_A);
    assert.equal(report.candidateRevision, REV_B);
    assert.equal(report.poses[0].hasSamples, true);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test('runner probe fail-closes live owned capture without permission; live-gate TEMP is reference-only', () => {
  const liveGate = resolveLiveGateRunnerReference();
  assert.equal(typeof liveGate.available, 'boolean');
  if (liveGate.available) {
    assert.match(liveGate.runnerPath.replace(/\\/g, '/'), /forest-lod-live-gate-tools\/run-forest-lod-gate\.mjs$/);
  }
  const probe = probeActualRunReadiness({TEMP: process.env.TEMP, TMP: process.env.TMP});
  assert.equal(probe.runner, RUNNER);
  assert.equal(probe.ready, false);
  assert.ok(probe.blockers.some((b) => /owned Chrome|DIST|RUN_ROOT|live-gate/i.test(b)));
  assert.equal(probe.gpuCaptureAttempted, false);
  assert.equal(probe.fpsAccepted, false);
});
