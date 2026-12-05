import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOREST_MATCHED_FAR_POSE_ENU,
  FOREST_MATCHED_FAR_POSE_UTC,
  FOREST_MATCHED_FAR_POSE_VERSION,
  buildForestMatchedFarPose,
  captureForestFarPoseEvidence,
  readRenderedCameraEvidence,
  resolveForestFarPoseQa,
} from '../env/browser/forest-lod-qa.mjs';

const LOOPBACK = '127.0.0.1';
const BASE_SEARCH = `?scene=forest&forestFarPoseQa=1&framePerf=1&worldTime=${encodeURIComponent(FOREST_MATCHED_FAR_POSE_UTC)}&autoIso=0`;

function stubSurfacePoint(east, up, north) {
  return { x: east, y: up + 0.02 * north, z: -north };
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
  const control = buildForestMatchedFarPose({
    localSurfacePoint: stubSurfacePoint,
    getBodyUp: () => ({ x: 0, y: 1, z: 0 }),
    lodPolicy: { role: 'control', forestTileLodActive: false },
  });
  const candidate = buildForestMatchedFarPose({
    localSurfacePoint: stubSurfacePoint,
    getBodyUp: () => ({ x: 0, y: 1, z: 0 }),
    lodPolicy: { role: 'candidate', forestTileLodActive: true },
  });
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