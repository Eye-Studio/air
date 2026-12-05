import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createForestScene } from '../engine/game/forest-scene.mjs';
import {
  FOREST_AUTHORED_TILE_GRID_MID_EN,
  FOREST_AUTHORED_TILE_PITCH_M,
  FOREST_AUTHORED_TERRAIN_HALF_EXTENT_M,
  FOREST_FAR_POSE_PRESET_IDS,
  FOREST_MATCHED_FAR_POSE_ENU,
  FOREST_MATCHED_FAR_POSE_UTC,
  FOREST_MATCHED_FAR_POSE_VERSION,
  FOREST_MATCHED_MID_POSE_ENU,
  FOREST_MATCHED_MID_POSE_TILE_PLAN_EXPECT,
  FOREST_MATCHED_MID_POSE_VERSION,
  FOREST_MATCHED_KM_NADIR_POSE_ENU,
  FOREST_MATCHED_KM_NADIR_POSE_TILE_PLAN_EXPECT,
  FOREST_MATCHED_KM_NADIR_POSE_VERSION,
  buildForestMatchedFarPose,
  forestQaAimWorldFromAnchoredEnu,
  captureForestFarPoseEvidence,
  forestQaEyeWorldFromEnu,
  installForestFarPoseQa,
  isForestEnuOnAuthoredPatch,
  readRenderedCameraEvidence,
  resolveForestFarPoseQa,
  summarizeAcceptedForestTileDrawsFromSnapshot,
} from '../env/browser/forest-lod-qa.mjs';
import { resolveForestTileLodQa } from '../env/browser/forest-world.mjs';
import {
  createForestTileGridPlacements,
  createForestTileSharedGeometry,
  FOREST_TILE_LOD_HOST_MAX_RANGES,
  FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL,
  FOREST_TILE_COMMAND_PLAN_ADAPTIVE,
  planForestTileLodCommands,
} from '../engine/render/forest-tile-lod.mjs';
import {
  buildForestLodHierarchy,
  FOREST_LOD_QA_VARIANTS,
} from '../engine/render/forest-lod.mjs';
import { buildForestAggregateProxyAtlas } from '../engine/render/forest-aggregate-proxy.mjs';
import { buildForestVoxelBrickAtlas } from '../engine/render/forest-voxel-bricks.mjs';
import { createStaticWorldLayer } from '../engine/render/static-world-layer.mjs';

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
    includeLodRepresentations: true,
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
  assert.equal(resolved.presetId, FOREST_MATCHED_FAR_POSE_VERSION);
  assert.deepEqual(resolved.enu, FOREST_MATCHED_FAR_POSE_ENU);
  assert.equal(resolved.utc, FOREST_MATCHED_FAR_POSE_UTC);
  const candidate = resolveForestFarPoseQa({
    hostname: LOOPBACK,
    search: `${BASE_SEARCH}&forestTiles=16&forestLod=tierCap`,
  });
  assert.equal(candidate.enabled, true);
  assert.equal(candidate.presetId, FOREST_MATCHED_FAR_POSE_VERSION);
  assert.equal(candidate.lodPolicy.tileLod, '16');
  assert.equal(candidate.lodPolicy.forestLodVariant, 'tierCap');
});

test('forestFarPosePreset admits mid pose; boot witness far preset unchanged without param', () => {
  assert.equal(FOREST_FAR_POSE_PRESET_IDS.length, 3);
  const midSearch = `${BASE_SEARCH}&forestFarPosePreset=${FOREST_MATCHED_MID_POSE_VERSION}&forestTiles=16`;
  const mid = resolveForestFarPoseQa({ hostname: LOOPBACK, search: midSearch });
  assert.equal(mid.enabled, true);
  assert.equal(mid.presetId, FOREST_MATCHED_MID_POSE_VERSION);
  assert.deepEqual(mid.enu, FOREST_MATCHED_MID_POSE_ENU);
  assert.equal(mid.lodPolicy.tileLod, '16');
  const dup = resolveForestFarPoseQa({
    hostname: LOOPBACK,
    search: `${midSearch}&forestFarPosePreset=${FOREST_MATCHED_FAR_POSE_VERSION}`,
  });
  assert.equal(dup.enabled, false);
  const unknown = resolveForestFarPoseQa({
    hostname: LOOPBACK,
    search: `${BASE_SEARCH}&forestFarPosePreset=forest-unknown-pose`,
  });
  assert.equal(unknown.enabled, false);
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

test('mid preset placement identity matches scale-gate pitch and grid centroid', () => {
  assert.equal(FOREST_AUTHORED_TILE_PITCH_M, 197);
  assert.equal(FOREST_AUTHORED_TILE_GRID_MID_EN, 295.5);
  const { eye, aim } = FOREST_MATCHED_MID_POSE_ENU;
  assert.equal(isForestEnuOnAuthoredPatch(eye.east, eye.north), false);
  assert.equal(isForestEnuOnAuthoredPatch(aim.east, aim.north), true);
  assert.equal(eye.up, 500);
  assert.equal(aim.east, FOREST_AUTHORED_TILE_PITCH_M * 0.45);
  assert.equal(eye.east, FOREST_AUTHORED_TILE_GRID_MID_EN);
  const host = stubHostInputs();
  const mid = buildForestMatchedFarPose({
    ...host,
    enu: FOREST_MATCHED_MID_POSE_ENU,
    presetId: FOREST_MATCHED_MID_POSE_VERSION,
  });
  assert.equal(mid.presetId, FOREST_MATCHED_MID_POSE_VERSION);
  assert.equal(mid.fovDeg, 70);
  assert.equal(host.samples.length, 1);
});

test('mid preset CPU 16-tile plan expect (not WebGPU)', () => {
  const scene = authoredForestScene();
  const source = scene.forest;
  const caps = FOREST_LOD_QA_VARIANTS.default;
  const hierarchy = buildForestLodHierarchy({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
  });
  const voxel = buildForestVoxelBrickAtlas(hierarchy, source);
  const aggregate = buildForestAggregateProxyAtlas(hierarchy, source);
  const shared = createForestTileSharedGeometry({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
    simplified: source.simplified,
    voxelBricks: voxel.byNodeId,
    aggregateProxies: aggregate.byNodeId,
    voxelAtlasBytes: voxel.uploadBytes,
    aggregateAtlasBytes: aggregate.uploadBytes,
  });
  const placements = createForestTileGridPlacements({
    scale: 16,
    pitchMeters: FOREST_AUTHORED_TILE_PITCH_M,
    originEast: 0,
    originNorth: 0,
  });
  const aspect = 632 / 352;
  const f = 1 / Math.tan((70 * Math.PI / 180) * 0.5);
  const eyeHeight = 500;
  const view = new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, -eyeHeight, 1]);
  const proj = new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, 20000 / (1 - 20000), -1,
    0, 0, (20000 * 1) / (1 - 20000), 0,
  ]);
  const viewProjection = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += proj[k * 4 + r] * view[c * 4 + k];
    viewProjection[c * 4 + r] = s;
  }
  const plan = planForestTileLodCommands({
    shared,
    tiles: placements.tiles,
    cameraOrigin: {
      east: FOREST_AUTHORED_TILE_GRID_MID_EN,
      north: FOREST_AUTHORED_TILE_GRID_MID_EN,
      up: 500,
    },
    viewProjection,
    width: 632,
    height: 352,
    maxPixelError: caps.maxPixelError,
    maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
    includeGrass: true,
    conservativeViewAdmission: false,
    selectorPath: 'prepared',
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.stats.admittedTiles, FOREST_MATCHED_MID_POSE_TILE_PLAN_EXPECT.admittedTiles);
  assert.equal(plan.stats.coveredTrees, FOREST_MATCHED_MID_POSE_TILE_PLAN_EXPECT.coveredTrees);
  assert.equal(plan.stats.totalRuns, FOREST_MATCHED_MID_POSE_TILE_PLAN_EXPECT.totalRuns);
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

test('km nadir preset identity, anchored aim, strict terrain sampling', () => {
  const { eye, aim } = FOREST_MATCHED_KM_NADIR_POSE_ENU;
  assert.equal(eye.up, 1000);
  assert.equal(eye.east, FOREST_AUTHORED_TILE_GRID_MID_EN);
  assert.equal(aim.east, FOREST_AUTHORED_TILE_GRID_MID_EN);
  assert.equal(isForestEnuOnAuthoredPatch(eye.east, eye.north), false);
  assert.equal(isForestEnuOnAuthoredPatch(aim.east, aim.north), false);
  const kmSearch = `${BASE_SEARCH}&forestFarPosePreset=${FOREST_MATCHED_KM_NADIR_POSE_VERSION}&forestTiles=16`;
  const km = resolveForestFarPoseQa({ hostname: LOOPBACK, search: kmSearch });
  assert.equal(km.enabled, true);
  assert.equal(km.presetId, FOREST_MATCHED_KM_NADIR_POSE_VERSION);
  assert.deepEqual(km.enu, FOREST_MATCHED_KM_NADIR_POSE_ENU);
  const host = stubHostInputs(0.02);
  const pose = buildForestMatchedFarPose({
    ...host,
    enu: FOREST_MATCHED_KM_NADIR_POSE_ENU,
    presetId: FOREST_MATCHED_KM_NADIR_POSE_VERSION,
  });
  assert.equal(pose.presetId, FOREST_MATCHED_KM_NADIR_POSE_VERSION);
  assert.equal(host.samples.length, 0);
  const anchoredAim = forestQaAimWorldFromAnchoredEnu(aim, host);
  assert.deepEqual(pose.aim, anchoredAim);
  assert.ok(Math.hypot(pose.right.x, pose.right.y, pose.right.z) > 0.9);
});

function countPlanSelectedIndices(plan) {
  let total = 0;
  for (const command of plan.commands ?? []) {
    const selection = command.selection;
    for (const tier of ['highRanges', 'simplifiedRanges', 'voxelRanges', 'aggregateRanges']) {
      for (const range of selection[tier] ?? []) total += range.indexCount;
    }
  }
  return total;
}

test('km nadir CPU 16-tile adaptive vs full (maxPixelError=2)', () => {
  const scene = authoredForestScene();
  const source = scene.forest;
  const caps = FOREST_LOD_QA_VARIANTS.default;
  assert.equal(caps.maxPixelError, 2);
  const hierarchy = buildForestLodHierarchy({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
  });
  const voxel = buildForestVoxelBrickAtlas(hierarchy, source);
  const aggregate = buildForestAggregateProxyAtlas(hierarchy, source);
  const shared = createForestTileSharedGeometry({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
    simplified: source.simplified,
    voxelBricks: voxel.byNodeId,
    aggregateProxies: aggregate.byNodeId,
    voxelAtlasBytes: voxel.uploadBytes,
    aggregateAtlasBytes: aggregate.uploadBytes,
  });
  const placements = createForestTileGridPlacements({
    scale: 16,
    pitchMeters: FOREST_AUTHORED_TILE_PITCH_M,
    originEast: 0,
    originNorth: 0,
  });
  const aspect = 632 / 352;
  const f = 1 / Math.tan((70 * Math.PI / 180) * 0.5);
  const eyeHeight = 1000;
  const view = new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, -eyeHeight, 1]);
  const proj = new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, 20000 / (1 - 20000), -1,
    0, 0, (20000 * 1) / (1 - 20000), 0,
  ]);
  const viewProjection = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += proj[k * 4 + r] * view[c * 4 + k];
    viewProjection[c * 4 + r] = s;
  }
  const common = {
    shared,
    tiles: placements.tiles,
    cameraOrigin: {
      east: FOREST_AUTHORED_TILE_GRID_MID_EN,
      north: FOREST_AUTHORED_TILE_GRID_MID_EN,
      up: 1000,
    },
    viewProjection,
    width: 632,
    height: 352,
    maxPixelError: caps.maxPixelError,
    maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
    includeGrass: true,
    conservativeViewAdmission: false,
    selectorPath: 'prepared',
  };
  const adaptive = planForestTileLodCommands({ ...common });
  const full = planForestTileLodCommands({
    ...common,
    commandPlan: FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL,
  });
  assert.equal(adaptive.ok, true);
  assert.equal(full.ok, true);
  assert.equal(adaptive.stats.admittedTiles, FOREST_MATCHED_KM_NADIR_POSE_TILE_PLAN_EXPECT.admittedTiles);
  assert.equal(adaptive.stats.coveredTrees, FOREST_MATCHED_KM_NADIR_POSE_TILE_PLAN_EXPECT.coveredTrees);
  assert.equal(adaptive.stats.totalRuns, FOREST_MATCHED_KM_NADIR_POSE_TILE_PLAN_EXPECT.totalRuns);
  assert.equal(countPlanSelectedIndices(adaptive), FOREST_MATCHED_KM_NADIR_POSE_TILE_PLAN_EXPECT.selectedIndexCountAdaptive);
  assert.equal(countPlanSelectedIndices(full), FOREST_MATCHED_KM_NADIR_POSE_TILE_PLAN_EXPECT.selectedIndexCountAuthoredFull);
});

test('summarizeAcceptedForestTileDrawsFromSnapshot counter semantics', () => {
  const rendered = readRenderedCameraEvidence({
    eye: { x: 2, y: 1002, z: 4 },
    forward: { x: 0, y: -1, z: 0 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 0, z: 1 },
    fovDeg: 70,
  });
  const baseSnapshot = {
    context: {
      scene: 'forest',
      fov: 70,
      cameraHeight: 1000,
      renderWidth: 632,
      renderHeight: 352,
      displayWidth: 1264,
      displayHeight: 704,
      pixelScale: 2,
      forestTileCoverage: [{
        ok: true,
        tileCount: 16,
        plannedTiles: 16,
        coveredTrees: 17408,
        totalRuns: 20,
        distinctModels: 16,
        commands: {
          source: 'accepted-forest-tile-draws',
          ok: true,
          commands: [
            {
              tileId: 'tile-0-0',
              runs: 2,
              high: [{ firstIndex: 10, indexCount: 3 }],
              simplified: [],
              voxel: [{ firstIndex: 0, indexCount: 3 }],
              aggregate: [],
            },
            {
              tileId: 'tile-3-0',
              runs: 1,
              high: [],
              simplified: [{ firstIndex: 0, indexCount: 6 }],
              voxel: [],
              aggregate: [],
            },
          ],
        },
      }],
    },
  };
  const summary = summarizeAcceptedForestTileDrawsFromSnapshot(baseSnapshot, rendered);
  assert.equal(summary.ok, true);
  assert.equal(summary.witness.coverageStatus, 'accepted');
  assert.equal(summary.witness.commandsStatus, 'accepted');
  assert.deepEqual(summary.witness.tileIds, ['tile-0-0', 'tile-3-0']);
  assert.equal(summary.witness.coveredTrees, 17408);
  assert.equal(summary.witness.perTier.high.indices, 3);
  assert.equal(summary.witness.perTier.high.ranges, 1);
  assert.equal(summary.witness.perTier.simplified.indices, 6);
  assert.equal(summary.witness.perTier.voxel.indices, 3);
  assert.equal(summary.witness.perTier.aggregate.indices, 0);
  assert.equal(summary.witness.acceptedTileRuns, 3);
  assert.equal(summary.camera.renderWidth, 632);
  assert.equal(summary.camera.rendered.fovDeg, 70);

  const missing = summarizeAcceptedForestTileDrawsFromSnapshot({
    context: {
      scene: 'forest',
      forestTileCoverage: [{ ok: true, tileCount: 16, plannedTiles: 0, coveredTrees: 0, totalRuns: 0, distinctModels: 0 }],
    },
  });
  assert.equal(missing.witness.commandsStatus, 'missing');
  assert.equal(missing.witness.coveredTrees, 0);

  const rejected = summarizeAcceptedForestTileDrawsFromSnapshot({
    context: {
      scene: 'forest',
      forestTileCoverage: [{
        ok: false,
        reason: 'range-budget',
        tileCount: 16,
        plannedTiles: 0,
        coveredTrees: 0,
        totalRuns: 0,
        distinctModels: 0,
      }],
    },
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.witness.coverageStatus, 'rejected');
  assert.equal(rejected.witness.reason, 'range-budget');
});

function freezeAcceptedDrawRange(firstIndex, indexCount) {
  return Object.freeze({ firstIndex, indexCount });
}

/** Same frozen shape as `static-world-layer.mjs` accepted-command witness (no inner tileCount). */
function acceptedCommandsWitnessFromPlan(plan, viewId = 'mono') {
  assert.equal(plan.ok, true);
  let distinctModels = 0;
  const modelSignatures = new Set();
  let emittedRuns = 0;
  const acceptedCommands = plan.commands.map((command) => {
    const sig = `${command.model[12]}|${command.model[13]}|${command.model[14]}`;
    if (!modelSignatures.has(sig)) {
      modelSignatures.add(sig);
      distinctModels += 1;
    }
    const selection = command.selection;
    emittedRuns += selection.stats.totalRuns;
    const ranges = (tier) => Object.freeze(
      selection[tier].map((range) => Object.freeze({
        firstIndex: range.firstIndex,
        indexCount: range.indexCount,
      })),
    );
    return Object.freeze({
      tileId: command.tileId,
      runs: command.runs,
      high: ranges('highRanges'),
      simplified: ranges('simplifiedRanges'),
      voxel: ranges('voxelRanges'),
      aggregate: ranges('aggregateRanges'),
    });
  });
  return Object.freeze({
    source: 'accepted-forest-tile-draws',
    viewId,
    ok: true,
    plannedTiles: plan.stats.tileCount,
    coveredTrees: plan.stats.coveredTrees,
    totalRuns: emittedRuns,
    distinctModels,
    commands: Object.freeze(acceptedCommands),
  });
}

function freezeAcceptedForestCommandsWitness({
  plannedTiles, coveredTrees, totalRuns, distinctModels, tiles,
}) {
  const commands = Object.freeze(tiles.map((tile) => Object.freeze({
    tileId: tile.tileId,
    runs: tile.runs,
    high: Object.freeze((tile.high ?? []).map(([firstIndex, indexCount]) => freezeAcceptedDrawRange(firstIndex, indexCount))),
    simplified: Object.freeze((tile.simplified ?? []).map(([firstIndex, indexCount]) => freezeAcceptedDrawRange(firstIndex, indexCount))),
    voxel: Object.freeze((tile.voxel ?? []).map(([firstIndex, indexCount]) => freezeAcceptedDrawRange(firstIndex, indexCount))),
    aggregate: Object.freeze((tile.aggregate ?? []).map(([firstIndex, indexCount]) => freezeAcceptedDrawRange(firstIndex, indexCount))),
  })));
  return Object.freeze({
    source: 'accepted-forest-tile-draws',
    viewId: 0,
    ok: true,
    plannedTiles,
    coveredTrees,
    totalRuns,
    distinctModels,
    commands,
  });
}

test('summarizeAcceptedForestTileDrawsFromSnapshot rejects malformed command witness', () => {
  const forestRow = (commands) => ({
    ok: true,
    tileCount: 16,
    plannedTiles: 16,
    coveredTrees: 17408,
    totalRuns: 3,
    distinctModels: 2,
    commands,
  });
  const ctx = { scene: 'forest', forestTileCoverage: [forestRow({
    source: 'accepted-forest-tile-draws',
    ok: true,
    totalRuns: 3,
    commands: [
      { tileId: 'tile-0-0', runs: 2, high: [], simplified: [], voxel: [], aggregate: [] },
      { tileId: 'tile-0-0', runs: 1, high: [], simplified: [], voxel: [], aggregate: [] },
    ],
  })] };
  assert.equal(summarizeAcceptedForestTileDrawsFromSnapshot({ context: ctx }).witness.commandsStatus, 'invalid');

  const nonTriangle = summarizeAcceptedForestTileDrawsFromSnapshot({
    context: { scene: 'forest', forestTileCoverage: [forestRow({
      source: 'accepted-forest-tile-draws',
      ok: true,
      totalRuns: 1,
      commands: [{ tileId: 'tile-1-0', runs: 1, high: [{ firstIndex: 0, indexCount: 4 }], simplified: [], voxel: [], aggregate: [] }],
    })] },
  });
  assert.equal(nonTriangle.witness.commandsStatus, 'invalid');

  const runMismatch = summarizeAcceptedForestTileDrawsFromSnapshot({
    context: { scene: 'forest', forestTileCoverage: [forestRow({
      source: 'accepted-forest-tile-draws',
      ok: true,
      totalRuns: 9,
      commands: [{ tileId: 'tile-2-0', runs: 1, high: [{ firstIndex: 0, indexCount: 3 }], simplified: [], voxel: [], aggregate: [] }],
    })] },
  });
  assert.equal(runMismatch.witness.commandsStatus, 'invalid');

  const legacyNumeric = summarizeAcceptedForestTileDrawsFromSnapshot({
    context: { scene: 'forest', forestTileCoverage: [forestRow({
      source: 'accepted-forest-tile-draws',
      ok: true,
      totalRuns: 1,
      commands: [{ tileId: 0, runs: 1, high: [{ firstIndex: 0, indexCount: 3 }], simplified: [], voxel: [], aggregate: [] }],
    })] },
  });
  assert.equal(legacyNumeric.witness.commandsStatus, 'invalid');
});

test('16-tile planner witness uses grid string ids through FramePerf and QA summarizer', () => {
  const scene = authoredForestScene();
  const source = scene.forest;
  const caps = FOREST_LOD_QA_VARIANTS.default;
  const hierarchy = buildForestLodHierarchy({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
  });
  const voxel = buildForestVoxelBrickAtlas(hierarchy, source);
  const aggregate = buildForestAggregateProxyAtlas(hierarchy, source);
  const shared = createForestTileSharedGeometry({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
    simplified: source.simplified,
    voxelBricks: voxel.byNodeId,
    aggregateProxies: aggregate.byNodeId,
    voxelAtlasBytes: voxel.uploadBytes,
    aggregateAtlasBytes: aggregate.uploadBytes,
  });
  const grid = createForestTileGridPlacements({
    scale: 16,
    pitchMeters: FOREST_AUTHORED_TILE_PITCH_M,
    originEast: 0,
    originNorth: 0,
  });
  const aspect = 632 / 352;
  const f = 1 / Math.tan((70 * Math.PI / 180) * 0.5);
  const eyeHeight = 500;
  const view = new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, -eyeHeight, 1]);
  const proj = new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, 20000 / (1 - 20000), -1,
    0, 0, (20000 * 1) / (1 - 20000), 0,
  ]);
  const viewProjection = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += proj[k * 4 + r] * view[c * 4 + k];
    viewProjection[c * 4 + r] = s;
  }
  const plan = planForestTileLodCommands({
    shared,
    tiles: grid.tiles,
    cameraOrigin: {
      east: FOREST_AUTHORED_TILE_GRID_MID_EN,
      north: FOREST_AUTHORED_TILE_GRID_MID_EN,
      up: eyeHeight,
    },
    viewProjection,
    width: 632,
    height: 352,
    maxPixelError: caps.maxPixelError,
    maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
    includeGrass: true,
    conservativeViewAdmission: false,
    selectorPath: 'prepared',
  });
  const witness = acceptedCommandsWitnessFromPlan(plan);
  assert.equal(witness.plannedTiles, 16);
  assert.equal(witness.coveredTrees, 17408);
  assert.ok(witness.commands.length > 0);
  assert.ok(witness.commands.every((row) => typeof row.tileId === 'string' && /^tile-\d+-\d+$/.test(row.tileId)));
  const tierIndices = { high: 0, simplified: 0, voxel: 0, aggregate: 0 };
  for (const row of witness.commands) {
    for (const tier of ['high', 'simplified', 'voxel', 'aggregate']) {
      for (const range of row[tier]) tierIndices[tier] += range.indexCount;
    }
  }
  assert.ok(tierIndices.high + tierIndices.simplified + tierIndices.voxel + tierIndices.aggregate > 0);

  const layer = createStaticWorldLayer({
    meshes: [{}, {}],
    meshClusters: [null, null],
    anchor: [0, 0, 0],
    axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    makeViewProjection: () => viewProjection,
    meshTileLod: {
      enabled: true,
      shared,
      tiles: grid.tiles,
      meshIndex: 0,
      simplifiedMeshIndex: 1,
      maxPixelError: caps.maxPixelError,
      maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
      litAcceptance: false,
    },
  });
  const frame = {
    renderWidth: 632, renderHeight: 352, fov: 70,
    sunDir: { x: 0, y: 1, z: 0 }, sunIntensity: 1, enableSun: true,
  };
  const capture = layer.captureFrame();
  capture.createForView({
    viewId: 'mono',
    renderOrigin: { x: 0, y: 0, z: 0 },
    camPos: { x: FOREST_AUTHORED_TILE_GRID_MID_EN, y: eyeHeight, z: -FOREST_AUTHORED_TILE_GRID_MID_EN },
    camRight: { x: 1, y: 0, z: 0 },
    camUp: { x: 0, y: 1, z: 0 },
    camForward: { x: 0, y: -1, z: 0 },
  }, frame);
  capture.commit();
  const submitted = layer.forestTileSubmittedCommands()?.[0];
  assert.ok(submitted);
  assert.equal(submitted.source, 'accepted-forest-tile-draws');
  assert.ok(submitted.commands.every((row) => typeof row.tileId === 'string'));
  layer.dispose();

  const presenterSource = readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8');
  const window = {};
  const document = { visibilityState: 'visible', hasFocus: () => true, body: { appendChild() {} }, createElement() { return { style: {}, textContent: '', setAttribute() {}, remove() {} }; } };
  vm.runInNewContext(presenterSource, { window, document, performance: { now: () => 0 } });
  const perf = window.EngineFramePerf;
  const owner = perf.createFramePerfSession();
  owner.noteCpuFrame({
    context: {
      scene: 'forest',
      fov: 70,
      cameraHeight: eyeHeight,
      renderWidth: 632,
      renderHeight: 352,
      forestTileCoverage: [Object.freeze({
        ok: true,
        tileCount: 16,
        plannedTiles: witness.plannedTiles,
        coveredTrees: witness.coveredTrees,
        totalRuns: witness.totalRuns,
        distinctModels: witness.distinctModels,
        commands: witness,
      })],
    },
  }, 1);
  const summary = summarizeAcceptedForestTileDrawsFromSnapshot(perf.snapshotActive(document));
  assert.equal(summary.ok, true);
  assert.equal(summary.witness.coverageStatus, 'accepted');
  assert.equal(summary.witness.commandsStatus, 'accepted');
  assert.equal(summary.witness.coveredTrees, 17408);
  assert.equal(summary.witness.plannedTiles, 16);
});

test('presenter snapshot retains frozen accepted commands for QA summarizer', () => {
  const presenterSource = readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8');
  const window = {};
  const document = { visibilityState: 'visible', hasFocus: () => true, body: { appendChild() {} }, createElement() { return { style: {}, textContent: '', setAttribute() {}, remove() {} }; } };
  vm.runInNewContext(presenterSource, { window, document, performance: { now: () => 0 } });
  const perf = window.EngineFramePerf;
  const owner = perf.createFramePerfSession();
  const witness = freezeAcceptedForestCommandsWitness({
    plannedTiles: 16,
    coveredTrees: 17408,
    totalRuns: 3,
    distinctModels: 2,
    tiles: [
      { tileId: 'tile-0-0', runs: 2, high: [[10, 3]], voxel: [[0, 3]] },
      { tileId: 'tile-3-0', runs: 1, simplified: [[0, 6]] },
    ],
  });
  owner.noteCpuFrame({
    context: {
      scene: 'forest',
      fov: 70,
      cameraHeight: 1000,
      renderWidth: 632,
      renderHeight: 352,
      forestTileCoverage: [Object.freeze({
        ok: true,
        tileCount: 16,
        plannedTiles: 16,
        coveredTrees: 17408,
        totalRuns: 3,
        distinctModels: 2,
        commands: witness,
      })],
    },
  }, 1);
  const snapshot = perf.snapshotActive(document);
  assert.equal(snapshot.context.forestTileCoverage[0].commands, witness);
  const rendered = readRenderedCameraEvidence({
    eye: { x: 0, y: 1000, z: 0 },
    forward: { x: 0, y: -1, z: 0 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 0, z: 1 },
    fovDeg: 70,
  });
  const summary = summarizeAcceptedForestTileDrawsFromSnapshot(snapshot, rendered);
  assert.equal(summary.ok, true);
  assert.equal(summary.witness.commandsStatus, 'accepted');
  assert.equal(summary.witness.perTier.high.indices, 3);
  assert.equal(summary.witness.acceptedTileRuns, 3);

  owner.noteCpuFrame({
    context: {
      scene: 'forest',
      forestTileCoverage: [Object.freeze({
        ok: false,
        reason: 'range-budget',
        tileCount: 16,
        plannedTiles: 0,
        coveredTrees: 0,
        totalRuns: 0,
        distinctModels: 0,
        commands: null,
      })],
    },
  }, 2);
  const rejected = perf.snapshotActive(document);
  assert.equal(rejected.context.forestTileCoverage[0].commands, null);
  assert.equal(rejected.context.forestTileCoverage[0].reason, 'range-budget');
  assert.equal(summarizeAcceptedForestTileDrawsFromSnapshot(rejected).witness.commandsStatus, 'missing');
});

test('forestTilePlan=full is loopback-only, 16-tile-only, default-off', () => {
  const mid = `${BASE_SEARCH}&forestFarPosePreset=${FOREST_MATCHED_MID_POSE_VERSION}&forestTiles=16`;
  assert.equal(resolveForestTileLodQa({ hostname: LOOPBACK, search: mid }).enabled, true);
  assert.equal(resolveForestTileLodQa({ hostname: LOOPBACK, search: mid }).forestTileLod.commandPlan,
    FOREST_TILE_COMMAND_PLAN_ADAPTIVE);
  const full = resolveForestTileLodQa({ hostname: LOOPBACK, search: `${mid}&forestTilePlan=full` });
  assert.equal(full.enabled, true);
  assert.equal(full.forestTileLod.commandPlan, FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL);
  const farPose = resolveForestFarPoseQa({ hostname: LOOPBACK, search: `${mid}&forestTilePlan=full` });
  assert.equal(farPose.lodPolicy.tilePlan, 'full');
  assert.equal(resolveForestTileLodQa({ hostname: 'example.com', search: `${mid}&forestTilePlan=full` }).enabled, false);
  assert.equal(resolveForestTileLodQa({ hostname: LOOPBACK, search: `${mid}&forestTilePlan=full&forestTilePlan=adaptive` }).enabled, false);
  assert.equal(resolveForestTileLodQa({ hostname: LOOPBACK, search: `${mid.replace('forestTiles=16', 'forestTiles=4')}&forestTilePlan=full` }).enabled, false);
  assert.equal(resolveForestTileLodQa({ hostname: LOOPBACK, search: `${mid}&forestTilePlan=unknown` }).enabled, false);
  const km = `${BASE_SEARCH}&forestFarPosePreset=${FOREST_MATCHED_KM_NADIR_POSE_VERSION}&forestTiles=16`;
  assert.equal(resolveForestTileLodQa({ hostname: LOOPBACK, search: `${km}&forestTilePlan=full` }).forestTileLod.commandPlan,
    FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL);
});