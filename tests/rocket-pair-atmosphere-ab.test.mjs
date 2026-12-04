import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  HARNESS_REVISION, SCOPE, FRAME_CONTROLS, REPLICATE_COUNT, loadPointTile, loadPadReliefContext,
  preflightPadContext, run, captureArtifactKey, buildFiniteAtmosphereFrame, buildPadView,
  cameraRelativeBodyCenter, padCameraBasis,
} from '../tools/rocket-pair-atmosphere-ab.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const worktree = fileURLToPath(new URL('..', import.meta.url));
const assetRoot = process.env.AIR_POINT_PAIR_UNION_ROOT;

test('harness revision and four finite atmosphere output controls', () => {
  assert.match(HARNESS_REVISION, /rocket-glo30-atmosphere-pair-ab-v1/);
  assert.equal(FRAME_CONTROLS.length, 4);
  assert.match(SCOPE, /exact shared atmosphereMain/i);
  assert.deepEqual(FRAME_CONTROLS.map(c => c.id),
    ['resolved-on', 'resolved-off', 'miss-on', 'miss-off']);
});

test('runner fails closed without assets, absolute dawn path, and timestamp-query', async () => {
  const source = await readFile(new URL('../tools/rocket-pair-atmosphere-ab.mjs', import.meta.url), 'utf8');
  for (const token of ['timestamp-query required', 'withDawnRuntime', "flag: 'wx'", 'device.popErrorScope()',
    'backend=d3d12', 'visualAccepted: false', 'AIR_POINT_PAIR_UNION_ROOT', 'playerLightPos',
    'playerLightColor', 'assertFiniteUniform', 'captureArtifactKey', 'timingsByControl',
    'resolved-only atmosphere must not change miss pixels', 'miss vs resolved surface']) {
    assert.ok(source.includes(token), token);
  }
  assert.equal(captureArtifactKey('resolved-on', 'pair'), 'resolved-on__pair');
  assert.doesNotMatch(captureArtifactKey('miss-on', 'single'), /:/);
  await assert.rejects(run([]), /Absolute Dawn/);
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
