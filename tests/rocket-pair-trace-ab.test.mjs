import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {
  HARNESS_REVISION,
  SCOPE,
  DEFAULT_OUTPUT_ROOT,
  WEST_TILE_X,
  EAST_TILE_X,
  REGION_Y,
  TRACE_ARMS,
  ROCKET_DRY_TRACE_PARAMS,
  SCENE_GEOMETRY_ABSENT,
  DISPATCH_ABI_GAPS,
  TARGET_W,
  TARGET_H,
  VIEW_W,
  VIEW_H,
  EYE_OFFSET,
  buildTraceWgsl,
  assertOnlyTraceActorCoordinateQaShaderDiff,
  compareTraceDepthAndFlagBytes,
  summarizeTraceCapture,
  assertTraceCaptureWitness,
  unpackTraceGbufferReadback,
  sceneStorageBufferForBinding,
  SPHERE_STORAGE_BYTES,
  SPHERE_WGSL_STRIDE_BYTES,
  TRACE_PRIMARY_HIT0_FORMAT,
  TRACE_PRIMARY_GBUF_FORMAT,
  isActiveTracePixel,
  captureArtifactKey,
  run,
} from '../tools/rocket-pair-trace-ab.mjs';
import {
  REPLICATE_COUNT,
  loadPointTile,
  loadPadReliefContext,
  preflightPadContext,
} from '../tools/rocket-pair-atmosphere-ab.mjs';

const worktree = fileURLToPath(new URL('..', import.meta.url));
const assetRoot = process.env.AIR_POINT_PAIR_UNION_ROOT;

test('harness revision, trace arms, absent geometry and dispatch ABI gaps', () => {
  assert.match(HARNESS_REVISION, /rocket-glo30-trace-pair-ab-v1-dawn-schema4-actor-coordinate-qa/);
  assert.match(DEFAULT_OUTPUT_ROOT, /^D:\//);
  assert.deepEqual(TRACE_ARMS, ['baseline', 'actor-coordinate-qa']);
  assert.equal(ROCKET_DRY_TRACE_PARAMS.reliefSourceCapability, 'point-pair-v3-v4');
  assert.match(SCOPE, /traceMain/);
  assert.match(SCOPE, /2879\/2880|schema4/i);
  assert.ok(SCENE_GEOMETRY_ABSENT.length >= 4);
  assert.ok(DISPATCH_ABI_GAPS.missingForLiveAcceptance.length >= 4);
  assert.equal(DISPATCH_ABI_GAPS.syntheticResultsAreNotLiveAcceptance, true);
  assert.equal(captureArtifactKey('baseline', 2), 'baseline__r2');
  assert.equal(SPHERE_WGSL_STRIDE_BYTES, 64);
  assert.equal(SPHERE_STORAGE_BYTES, 2048);
  assert.equal(TRACE_PRIMARY_HIT0_FORMAT, 'rgba32float');
  assert.equal(TRACE_PRIMARY_GBUF_FORMAT, 'rgba16float');
});

test('runner source fails closed on dawn path, union root, timestamp-query, and live acceptance flags', async () => {
  const source = await readFile(new URL('../tools/rocket-pair-trace-ab.mjs', import.meta.url), 'utf8');
  for (const token of [
    'timestamp-query required', 'withDawnRuntime', "flag: 'wx'", 'backend=d3d12',
    'traceMain', 'rocketTraceActorCoordinateQA', 'compareTraceDepthAndFlagBytes',
    'summarizeTraceCapture', 'assertTraceCaptureWitness', 'sceneStorageBufferForBinding',
    'sphereBuffer', 'importDawnModule', 'createRequire', 'webgpu/index.js', 'popErrorScope',
    'validationErr.message', 'readRowHit2', 'unpackTraceGbufferReadback',
    'liveTraceAccepted: false', 'gpuDepthFlagAccepted: false', 'syntheticAccepted: false',
    'AIR_POINT_PAIR_UNION_ROOT', 'SCENE_GEOMETRY_ABSENT', 'DISPATCH_ABI_GAPS',
    'hit0', 'hit2', 'actor-coordinate-qa', '2879', '2880',
  ]) {
    assert.ok(source.includes(token), token);
  }
  await assert.rejects(run([]), /Absolute Dawn/);
  const prior = process.env.AIR_POINT_PAIR_UNION_ROOT;
  delete process.env.AIR_POINT_PAIR_UNION_ROOT;
  try {
    await assert.rejects(run(['C:/dawn.node', DEFAULT_OUTPUT_ROOT]), /AIR_POINT_PAIR_UNION_ROOT/);
  } finally {
    if (prior) process.env.AIR_POINT_PAIR_UNION_ROOT = prior;
  }
});

test('loopback Rocket boot query gates and pro trace compile admission', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const pro = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
  const webgpu = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const targets = readFileSync(new URL('../rhi/webgpu-frame-targets.js', import.meta.url), 'utf8');
  const oracleDoc = readFileSync(new URL('../docs/rocket-trace-browser-oracle.md', import.meta.url), 'utf8');
  assert.match(app, /rocketTraceActorCoordinateQABootQuery/);
  assert.match(app, /rocketTraceActorCoordinateQARoute:\s*rocketMission/);
  assert.match(app, /rocketTraceActorCoordinateQABootQuery\s*===\s*'1'/);
  assert.match(app, /rocketTraceActorCoordinateQABootQuery\s*!==\s*null/);
  assert.match(app, /!enableStereo\s*&&\s*!graphicsCompare\.state\.enabled/);
  assert.match(app, /getRocketTraceActorCoordinateQAReceipt/);
  assert.match(pro, /rocketTraceActorCoordinateQACompile\s*=\s*!pairOracleVariant && rocketTraceActorCoordinateQARoute\s*&&\s*passId\s*===\s*'trace'/);
  assert.match(pro, /bank\.reliefSourceCapability\s*===\s*'point-pair-v3-v4'/);
  assert.match(pro, /rocketTraceActorCoordinateQA:\s*tracePairOracleCompile/);
  assert.match(pro, /getRocketTraceActorCoordinateQAReceipt/);
  assert.match(webgpu, /rocketTraceActorCoordinateQARoute/);
  assert.match(app, /get\('rocketTracePairOracle'\)\s*===\s*'1'/);
  assert.match(app, /rocketTracePairOracleRoute/);
  assert.match(app, /getRocketTracePairOracleCapture/);
  assert.match(pro, /pairOracleVariant/);
  assert.match(pro, /tracePairOraclePipelineId/);
  assert.match(pro, /prepareRocketTracePairOracle/);
  assert.match(webgpu, /rocketTracePairOracleRoute/);
  assert.match(webgpu, /afterRocketTracePairOracleSubmit/);
  assert.match(targets, /createRocketTracePairOracle/);
  assert.match(targets, /onSubmittedWorkDone/);
  assert.match(targets, /copyTextureToBuffer/);
  assert.doesNotMatch(targets, /mapAsync[\s\S]{0,120}copyTextureToBuffer/);
  assert.match(oracleDoc, /liveTraceAccepted: false/);
  assert.match(oracleDoc, /trace__pair-oracle-qa/);
});

test('manifest builds isolated trace WGSL pair for rocketTraceActorCoordinateQA', async () => {
  const { ray, manifest, window: host } = await loadRayTransport('direct');
  const range = host.EngineWgslModuleSelector.functionRange;
  const baseline = buildTraceWgsl(manifest, ray, false);
  const qa = buildTraceWgsl(manifest, ray, true);
  assert.notEqual(createHash('sha256').update(baseline).digest('hex'),
    createHash('sha256').update(qa).digest('hex'));
  assertOnlyTraceActorCoordinateQaShaderDiff(baseline, qa, range);
  assert.throws(() => buildTraceWgsl(manifest, ray, 'yes'), /boolean/);
  assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', {
    ...ROCKET_DRY_TRACE_PARAMS,
    rocketTraceActorCoordinateQA: true,
    reliefSourceCapability: 'single-point-v3',
  }), /point-pair-v3-v4/);
  const atmosphere = manifest.buildRayPassWGSL(ray, 'atmosphere', {
    ...ROCKET_DRY_TRACE_PARAMS,
    rocketTraceActorCoordinateQA: true,
  });
  assert.doesNotMatch(atmosphere, /pointPairReliefTraceActorCoordinateQA:v1/);
});

test('trace capture witness rejects poison, all-zero, and miss captures', () => {
  const width = TARGET_W;
  const height = TARGET_H;
  const hit0 = Buffer.alloc(width * height * 16);
  const hit2 = Buffer.alloc(width * height * 16);
  const poisonBits = 0x7fc00000;
  let active = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!isActiveTracePixel(x, y, i)) continue;
      active++;
      const o = i * 16;
      hit0.writeFloatLE(12.5, o + 12);
      hit2.writeFloatLE(1, o + 8);
    }
  }
  assert.equal(summarizeTraceCapture(hit0, hit2).terrainHits, active);
  assertTraceCaptureWitness(hit0, hit2);
  const firstActive = (() => {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (isActiveTracePixel(x, y, i)) return i;
      }
    }
    return 0;
  })();
  const poison = Buffer.from(hit0);
  poison.writeUInt32LE(poisonBits, firstActive * 16);
  assert.throws(() => assertTraceCaptureWitness(poison, hit2), /sentinel poison/);
  const zeros = Buffer.alloc(hit0.length);
  assert.throws(() => assertTraceCaptureWitness(zeros, hit2), /all-zero/);
  const miss = Buffer.from(hit0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!isActiveTracePixel(x, y, i)) continue;
      miss.writeFloatLE(-1, i * 16 + 12);
      miss.writeFloatLE(0, i * 16 + 8);
    }
  }
  assert.throws(() => assertTraceCaptureWitness(miss, hit2), /terrain relief hits/);
});

test('rgba16 hit2 readback unpack matches float comparator layout', () => {
  const half = n => {
    const f = new Float32Array([n]);
    const u = new Uint32Array(f.buffer);
    const bits = u[0];
    const s = (bits >> 16) & 0x8000;
    let e = ((bits >> 23) & 0xff) - 127 + 15;
    let m = bits & 0x7fffff;
    if (e <= 0) return s;
    if (e >= 31) return s | 0x7c00;
    return s | (e << 10) | (m >> 13);
  };
  const tight0 = Buffer.alloc(TARGET_W * TARGET_H * 16);
  const tight2 = Buffer.alloc(TARGET_W * TARGET_H * 8);
  const i = 0;
  tight0.writeFloatLE(3, i * 16 + 12);
  tight2.writeUInt16LE(half(1), i * 8 + 4);
  const unpacked = unpackTraceGbufferReadback(tight0, tight2);
  assert.equal(unpacked.hit2.readFloatLE(i * 16 + 8), 1);
});

test('scene storage bindings mirror browser scene bind group', () => {
  const owner = {
    sphereBuffer: { tag: 1 }, boxBuffer: { tag: 6 }, characterBuffer: { tag: 7 },
    lineLightBuffer: { tag: 12 }, terrainBuffer: { tag: 16 }, waterBuffer: { tag: 17 },
    globalReliefBuffer: { tag: 18 },
  };
  assert.equal(sceneStorageBufferForBinding(owner, 1), owner.sphereBuffer);
  assert.equal(sceneStorageBufferForBinding(owner, 6), owner.boxBuffer);
  assert.equal(sceneStorageBufferForBinding(owner, 18), owner.globalReliefBuffer);
  assert.equal(sceneStorageBufferForBinding(owner, 3), null);
});

test('depth and flag byte comparator counts active pad pixels only', () => {
  const width = TARGET_W;
  const height = 8;
  const hit0a = Buffer.alloc(width * height * 16);
  const hit0b = Buffer.alloc(width * height * 16);
  const hit2a = Buffer.alloc(width * height * 16);
  const hit2b = Buffer.alloc(width * height * 16);
  let active = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!isActiveTracePixel(x, y, i)) continue;
      active++;
      const o = i * 16;
      hit0a.writeFloatLE(12.5, o + 12);
      hit0b.writeFloatLE(12.5, o + 12);
      hit2a.writeFloatLE(3, o + 8);
      hit2b.writeFloatLE(4, o + 8);
    }
  }
  assert.ok(active > 0);
  const same = compareTraceDepthAndFlagBytes(hit0a, hit0b, hit2a, hit2a);
  assert.equal(same.active, active);
  assert.equal(same.depthFlagByteDrift, 0);
  const drift = compareTraceDepthAndFlagBytes(hit0a, hit0b, hit2a, hit2b);
  assert.equal(drift.depthFlagByteDrift, active);
});

test('verified 2879/2880 tiles and schema4 pair preflight reuse atmosphere fixture', {
  skip: !assetRoot && 'Set AIR_POINT_PAIR_UNION_ROOT to rocket-pad-point-relief root',
  timeout: 120000,
}, async t => {
  if (!existsSync(worktree + '/assets/world/terrain/global/relief-10min.airdem')) {
    t.skip('Permanent ETOPO overview absent on this host');
    return;
  }
  const west = loadPointTile(assetRoot, WEST_TILE_X, REGION_Y);
  const east = loadPointTile(assetRoot, EAST_TILE_X, REGION_Y);
  assert.equal(west.meta.width, 513);
  assert.equal(east.meta.width, 513);
  const context = await loadPadReliefContext(worktree, assetRoot);
  const preflight = preflightPadContext(context);
  assert.equal(preflight.pairSchema, 4);
  assert.match(preflight.eastKey, new RegExp(`${EAST_TILE_X}`));
  assert.equal(VIEW_W, 24);
  assert.equal(VIEW_H, 6);
  assert.equal(EYE_OFFSET, 20);
  assert.equal(REPLICATE_COUNT, 4);
});