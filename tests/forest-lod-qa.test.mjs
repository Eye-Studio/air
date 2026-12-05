import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createForestScene } from '../engine/game/forest-scene.mjs';
import {
  FOREST_AUTHORED_TERRAIN_HALF_EXTENT_M,
  FOREST_MATCHED_FAR_POSE_ENU,
  FOREST_MATCHED_FAR_POSE_UTC,
  FOREST_MATCHED_FAR_POSE_VERSION,
  buildForestMatchedFarPose,
  captureForestFarPoseEvidence,
  forestQaEyeWorldFromEnu,
  installForestFarPoseQa,
  isForestEnuOnAuthoredPatch,
  readRenderedCameraEvidence,
  resolveForestFarPoseQa,
} from '../env/browser/forest-lod-qa.mjs';

const LOOPBACK = '127.0.0.1';
const BASE_SEARCH = `?scene=forest&forestFarPoseQa=1&framePerf=1&worldTime=${encodeURIComponent(FOREST_MATCHED_FAR_POSE_UTC)}&autoIso=0`;

function stubPatchLocalToWorld({ x, y, z }) {
  return { x, y: y + 0.01 * x, z };
}

function stubHostInputs(terrainOriginHeight = 0) {
  const samples = [];
  const strictSurfacePoint = (east, up, north) => {
    assert.ok(
      isForestEnuOnAuthoredPatch(east, north),
      `terrain sample outside ±${FOREST_AUTHORED_TERRAIN_HALF_EXTENT_M}m: east=${east} north=${north}`,
    );
    samples.push({ east, north, up });
    return { x: east, y: terrainOriginHeight + up + 0.02 * north, z: -north };
  };
  return {
    patchLocalToWorld: stubPatchLocalToWorld,
    terrainOriginHeight,
    localSurfacePoint: strictSurfacePoint,
    getBodyUp: () => ({ x: 0, y: 1, z: 0 }),
    samples,
  };
}

function authoredForestScene() {
  const scope = { window: {} };
  for (const name of ['world', 'scene', 'terrain/runtime-patch']) {
    vm.runInNewContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), scope);
  }
  return createForestScene({
    apis: scope.window,
    maxSpheres: 32,
    playerIndex: 0,
    bodyCenter: { x: 0, y: 0, z: 0 },
    bodyRadius: 6371000,
    normalize3: scope.window.EngineWorld.normalize3,
    playerCollisionRadius: 0.36,
    playerGroundOffset: 0.89,
    sceneSeed: 42,
  });
}

test('resolveForestFarPoseQa is default-off and fails closed off loopback', () => {
  assert.equal(resolveForestFarPoseQa({ hostname: 'example.com', search: BASE_SEARCH }).enabled, false);
  assert.equal(resolveForestFarPoseQa({ hostname: LOOPBACK, search: '' }).enabled, false);
  assert.equal(resolveForestFarPoseQa({ hostname: LOOPBACK, search: '?scene=forest' }).enabled, false);
  assert.equal(resolveForestFarPoseQa({ hostname: LOOPBACK, search: '?scene=forest&forestFarPoseQa=1' }).enabled, false);
});

test('resolveForestFarPoseQa admits loopback forest + framePerf + fixed worldTime', () => {
  const resolved = resolveForestFarPoseQa({ hostname: LOOPBACK, search: BASE_SEARCH });
  assert.equal(resolved.enabled, true);
  assert.equal(resolved.version, FOREST_MATCHED_FAR_POSE_VERSION);
  assert.equal(resolved.utc, FOREST_MATCHED_FAR_POSE_UTC);
  const candidate = resolveForestFarPoseQa({
    hostname: LOOPBACK,
    search: `${BASE_SEARCH}&forestTiles=16&forestLod=tierCap`,
  });
  assert.equal(candidate.enabled, true);
  assert.equal(candidate.lodPolicy.tileLod, '16');
  assert.equal(candidate.lodPolicy.forestLodVariant, 'tierCap');
});

test('control vs candidate buildForestMatchedFarPose ENU identity (LOD policy does not move pose)', () => {
  const host = stubHostInputs();
  const control = buildForestMatchedFarPose({
    ...host,
    lodPolicy: { role: 'control', forestTileLodActive: false },
  });
  const candidate = buildForestMatchedFarPose({
    ...host,
    lodPolicy: { role: 'candidate', forestTileLodActive: true },
  });
  assert.equal(host.samples.length, 2);
  assert.deepEqual(host.samples[0], host.samples[1]);
  assert.deepEqual(control.enu, candidate.enu);
  assert.deepEqual(control.enu, FOREST_MATCHED_FAR_POSE_ENU);
  assert.deepEqual(control.eye, candidate.eye);
  assert.deepEqual(control.forward, candidate.forward);
  assert.deepEqual(control.fovDeg, candidate.fovDeg);
  assert.notDeepEqual(control.lodPolicy, candidate.lodPolicy);
});

test('captureForestFarPoseEvidence uses rendered camera vectors, not href tier', () => {
  const rendered = readRenderedCameraEvidence({
    eye: { x: 1, y: 2, z: 3 },
    forward: { x: 0, y: 0, z: -1 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
    fovDeg: 52,
    cameraMode: 'free',
  });
  const globals = {
    location: { href: `http://${LOOPBACK}/ground/${BASE_SEARCH}&forestTiles=16` },
    document: {},
    window: {
      EngineFramePerf: {
        snapshotActive() {
          return {
            context: {
              scene: 'forest',
              fov: 99,
              cameraHeight: 9,
              forestTileCoverage: [{
                ok: true, tileCount: 16, plannedTiles: 4, coveredTrees: 100, totalRuns: 8, distinctModels: 3,
                commands: { source: 'accepted-forest-tile-draws', ok: true },
              }],
            },
            gpuFrame: { count: 2, median: 2, p95: 3 },
            gpuPasses: { primary: { count: 2, median: 1, p95: 2 } },
          };
        },
        copyActiveGpuFrameSamples() {
          return { source: 'gpu-timestamp-query', samples: [2, 3], gpuCapability: { available: true } };
        },
      },
    },
  };
  const entry = captureForestFarPoseEvidence({ getRenderedCamera: () => rendered }, globals);
  assert.equal(entry.renderedCamera.fovDeg, 52);
  assert.equal(entry.frame.contextFov, 99);
  assert.equal(entry.renderedCamera.eye.x, 1);
  assert.equal(entry.presetENU.fovDeg, FOREST_MATCHED_FAR_POSE_ENU.fovDeg);
  assert.equal(entry.frame.forestTileCoverage?.[0]?.plannedTiles, 4);
});

test('preset eye ENU is off authored patch; aim is on patch', () => {
  const { eye, aim } = FOREST_MATCHED_FAR_POSE_ENU;
  assert.equal(isForestEnuOnAuthoredPatch(eye.east, eye.north), false);
  assert.equal(isForestEnuOnAuthoredPatch(aim.east, aim.north), true);
  assert.equal(FOREST_AUTHORED_TERRAIN_HALF_EXTENT_M, 120);
});

test('buildForestMatchedFarPose samples terrain only for on-patch aim', () => {
  const host = stubHostInputs(0.04);
  const pose = buildForestMatchedFarPose(host);
  const eyeDirect = forestQaEyeWorldFromEnu(FOREST_MATCHED_FAR_POSE_ENU.eye, host);
  assert.deepEqual(pose.eye, eyeDirect);
  assert.equal(host.samples.length, 1);
  assert.equal(host.samples[0].east, FOREST_MATCHED_FAR_POSE_ENU.aim.east);
});

test('authored forest scene host: eye via patch frame, no out-of-patch sample', () => {
  const scene = authoredForestScene();
  const patch = scene.terrainPatch;
  const origin = patch.queryLocal(0, 0);
  assert.ok(origin);
  const samples = [];
  const guardedSurface = (east, up, north) => {
    assert.ok(isForestEnuOnAuthoredPatch(east, north));
    samples.push({ east, north });
    return scene.localSurfacePoint(east, up, north);
  };
  const control = buildForestMatchedFarPose({
    localSurfacePoint: guardedSurface,
    patchLocalToWorld: (local) => patch.localToWorld(local),
    terrainOriginHeight: origin.height,
    getBodyUp: () => ({ ...patch.frame.up }),
  });
  const candidate = buildForestMatchedFarPose({
    localSurfacePoint: guardedSurface,
    patchLocalToWorld: (local) => patch.localToWorld(local),
    terrainOriginHeight: origin.height,
    getBodyUp: () => ({ ...patch.frame.up }),
    lodPolicy: { forestTileLodActive: true },
  });
  assert.deepEqual(control.enu, candidate.enu);
  assert.deepEqual(control.eye, candidate.eye);
  assert.deepEqual(control.forward, candidate.forward);
  assert.equal(samples.length, 2);
  for (const { east, north } of samples) {
    assert.ok(isForestEnuOnAuthoredPatch(east, north));
  }
});

test('installForestFarPoseQa fails closed without throwing', () => {
  const bad = installForestFarPoseQa({
    document: { createElement: () => ({ style: {}, addEventListener() {}, remove() {}, append() {} }) },
    preset: { enabled: true },
    localSurfacePoint: () => ({ x: 0, y: 0, z: 0 }),
    patchLocalToWorld: null,
    terrainOriginHeight: Number.NaN,
    getBodyUp: () => ({ x: 0, y: 1, z: 0 }),
    applyPose() {},
    getRenderedCamera: () => readRenderedCameraEvidence({
      eye: { x: 0, y: 0, z: 0 },
      forward: { x: 0, y: 0, z: -1 },
      right: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
      fovDeg: 52,
    }),
  });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /host hooks/);
});