import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { packGlassViewCamera } from '../engine/game/glass-view-camera.mjs';
import {
  clusterFloorRayHitSites,
  buildFloorFocusedCamera,
  packFloorFocusedGlassViewCamera,
  floorRaySitesFromVerticalProbe,
  floorViewCameraLineOfSightClear,
  pickPrimaryValidatedFloorCluster,
  buildOverheadFloorFocusedCamera,
  packOverheadFloorFocusedGlassViewCamera,
  diffFloorViewRgbPixels,
  compositeFloorViewSideBySide,
  FLOOR_VIEW_DEFAULT_MERGE_RADIUS_M,
  FLOOR_VIEW_COMMITTED_FRAME,
  FLOOR_VIEW_AUTHORED_BACK_WALL,
} from './glass-sparse-floor-view.mjs';

const scene = createGlassLiquidScene();
const aspect = 1;

function ray(x, z, hit = true) {
  return { hit, valid: true, xz: [x, z], hitY: scene.floorY, kind: 'evidence' };
}

test('clusterFloorRayHitSites merges four cell-corner hits into one site', () => {
  const pitch = 0.008;
  const cx = 0.14;
  const cz = -0.06;
  const corners = [
    ray(cx, cz),
    ray(cx + pitch, cz),
    ray(cx, cz + pitch),
    ray(cx + pitch, cz + pitch),
  ];
  const report = clusterFloorRayHitSites(corners, { mergeRadius: FLOOR_VIEW_DEFAULT_MERGE_RADIUS_M });
  assert.equal(report.distinct, 1);
  assert.equal(report.inputRays, 4);
  assert.equal(report.sites[0].rayCount, 4);
  assert.ok(report.sites[0].coverage.spanX <= pitch * 1.01);
});

test('clusterFloorRayHitSites keeps two separated spills as distinct sites', () => {
  const report = clusterFloorRayHitSites([
    ray(0.12, 0.08),
    ray(0.121, 0.081),
    ray(-0.09, -0.11),
    ray(-0.088, -0.109),
  ]);
  assert.equal(report.distinct, 2);
  assert.ok(Math.hypot(
    report.sites[0].centroid[0] - report.sites[1].centroid[0],
    report.sites[0].centroid[1] - report.sites[1].centroid[1],
  ) > FLOOR_VIEW_DEFAULT_MERGE_RADIUS_M);
});

test('buildFloorFocusedCamera keeps authored eye and aims at floor centroid', () => {
  const cluster = clusterFloorRayHitSites([ray(0.1, 0.05), ray(-0.08, -0.07)]);
  const camera = buildFloorFocusedCamera(scene, cluster);
  assert.deepEqual(camera.position, scene.camera.position.map(Math.fround));
  assert.equal(camera.target[1], Math.fround(scene.floorY + 0.003));
  assert.ok(Number.isFinite(camera.orientation.eyeToCentroidM));
  assert.ok(camera.orientation.eyeToCentroidM > 0.05);
});

test('packFloorFocusedGlassViewCamera differs from authored pack when spills offset target', () => {
  const cluster = clusterFloorRayHitSites([ray(0.15, -0.12)]);
  const authored = packGlassViewCamera(scene, aspect);
  const floor = packFloorFocusedGlassViewCamera(scene, aspect, cluster);
  assert.equal(floor.packed.length, 20);
  assert.notDeepEqual([...floor.packed], [...authored]);
  const fwd = floor.packed.slice(16, 19);
  assert.ok(fwd.every(Number.isFinite));
});

test('floorRaySitesFromVerticalProbe prefers GPU hit XZ over CPU evidence', () => {
  const probe = {
    mode: 'gpu',
    plan: { rise: 0.04 },
    gpu: [
      { hit: false, valid: true, xz: [0.2, 0.12] },
      ray(0.13, 0.07),
      ray(0.134, 0.072),
      ray(-0.05, -0.09),
    ],
    evidence: [ray(9, 9)],
  };
  const sites = floorRaySitesFromVerticalProbe(probe);
  assert.equal(sites.source, 'gpu-hit-xz');
  assert.equal(sites.distinct, 2);
  assert.equal(sites.inputRays, 3);
  assert.equal(FLOOR_VIEW_COMMITTED_FRAME, 198);
});

test('floorRaySitesFromVerticalProbe returns empty when witness did not run', () => {
  const sites = floorRaySitesFromVerticalProbe('not-run');
  assert.equal(sites.distinct, 0);
  assert.equal(sites.source, 'not-run');
});

test('floorViewCameraLineOfSightClear flags authored eye blocked toward z=-0.9 spill', () => {
  const spillZ = -0.9;
  const target = [0.05, Math.fround(scene.floorY + 0.003), spillZ];
  const authored = floorViewCameraLineOfSightClear(scene.camera.position, target, scene.floorY);
  assert.equal(authored.clear, false);
  assert.equal(authored.reason, 'authored back wall occludes spill');
  assert.ok(authored.wallHitT > 0);
  const overheadEye = [0.05, Math.fround(scene.floorY + 0.38), spillZ];
  const overhead = floorViewCameraLineOfSightClear(overheadEye, target, scene.floorY);
  assert.equal(overhead.clear, true);
  assert.equal(FLOOR_VIEW_AUTHORED_BACK_WALL.z, -0.25);
});

test('pickPrimaryValidatedFloorCluster chooses denser spill site', () => {
  const cluster = clusterFloorRayHitSites([
    ray(0.12, 0.05),
    ray(0.121, 0.051),
    ray(-0.2, -0.9),
    ray(-0.201, -0.901),
    ray(-0.199, -0.899),
    ray(-0.2, -0.898),
  ]);
  const pick = pickPrimaryValidatedFloorCluster(cluster);
  assert.equal(pick.index, 1);
  assert.equal(pick.cluster.distinct, 1);
  assert.equal(pick.cluster.sites[0].rayCount, 4);
});

test('buildOverheadFloorFocusedCamera tilts above primary cluster with clear LOS', () => {
  const cluster = clusterFloorRayHitSites([ray(0.04, -0.91), ray(0.041, -0.909), ray(0.039, -0.911)]);
  const pick = pickPrimaryValidatedFloorCluster(cluster);
  const camera = buildOverheadFloorFocusedCamera(scene, pick);
  assert.equal(camera.mode, 'overhead');
  assert.ok(camera.orientation.lineOfSight.clear);
  assert.ok(camera.position[1] > scene.floorY + 0.2);
  assert.equal(camera.position[2], Math.fround(-0.91));
  assert.notDeepEqual(camera.position, scene.camera.position);
  const packed = packOverheadFloorFocusedGlassViewCamera(scene, aspect, pick);
  assert.equal(packed.packed.length, 20);
});

test('diffFloorViewRgbPixels and side-by-side composite preserve matched deltas', () => {
  const wet = new Uint8Array(16);
  const dry = new Uint8Array(16);
  wet.set([10, 20, 30, 255, 10, 20, 30, 255], 0);
  dry.set([12, 18, 30, 255, 10, 20, 30, 255], 0);
  const diff = diffFloorViewRgbPixels(wet, dry);
  assert.equal(diff.differingChannels, 2);
  assert.equal(diff.sumAbsRgb, 4);
  const side = compositeFloorViewSideBySide(wet, dry, 2, 2);
  assert.equal(side.width, 4);
  assert.equal(side.height, 2);
  assert.deepEqual([...side.data.subarray(0, 4)], [...wet.subarray(0, 4)]);
  assert.deepEqual([...side.data.subarray(8, 12)], [...dry.subarray(0, 4)]);
});