import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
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
  VIEW_W,
  VIEW_H,
  EYE_OFFSET,
  buildTraceWgsl,
  assertOnlyTraceActorCoordinateQaShaderDiff,
  compareTraceDepthAndFlagBytes,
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
});

test('runner source fails closed on dawn path, union root, timestamp-query, and live acceptance flags', async () => {
  const source = await readFile(new URL('../tools/rocket-pair-trace-ab.mjs', import.meta.url), 'utf8');
  for (const token of [
    'timestamp-query required', 'withDawnRuntime', "flag: 'wx'", 'backend=d3d12',
    'traceMain', 'rocketTraceActorCoordinateQA', 'compareTraceDepthAndFlagBytes',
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