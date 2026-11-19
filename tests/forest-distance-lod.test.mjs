import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOREST_DISTANCE_LOD_BAND as BAND,
  FOREST_DISTANCE_LOD_FAR_KIND as FAR,
  FOREST_DISTANCE_LOD_POLICY as POLICY,
  applyForestDistanceLodHysteresis,
  createForestDistanceLodSelector,
  forestTreeLocalBounds,
  projectedHeightPixels,
} from '../engine/render/forest-distance-lod.mjs';

const tree = (id, east, north, height = 36, radius = 0.3, groundHeight = 0, extra = {}) =>
  ({ id, east, north, height, radius, groundHeight, indexStart: id * 192, indexCount: 192, ...extra });

test('tree bounds use east/up/south metadata already authored on forest.trees', () => {
  const bounds = forestTreeLocalBounds(tree(0, 12, -18, 40, 0.5, 1.25));
  const pad = 0.5 * Math.SQRT2;
  assert.deepEqual(bounds.min, [12 - pad, 1.25, 18 - pad]);
  assert.deepEqual(bounds.max, [12 + pad, 41.25, 18 + pad]);
});

test('projected height matches character-style screen-size formula', () => {
  const bounds = { min: [0, 0, 0], max: [1, 40, 1] };
  const pixels = projectedHeightPixels({
    bounds, cameraLocal: [0, 2, 100], fovYRadians: Math.PI / 3, renderHeight: 1080,
  });
  const expected = (40 / Math.hypot(0.5 - 0, 20 - 2, 0.5 - 100))
    / (2 * Math.tan(Math.PI / 6)) * 1080;
  assert.ok(Math.abs(pixels - expected) < 1e-9);
});

test('hysteresis retains near and proxy across enter/exit boundaries', () => {
  assert.equal(applyForestDistanceLodHysteresis(200, null), BAND.NEAR_MESH);
  assert.equal(applyForestDistanceLodHysteresis(150, BAND.NEAR_MESH), BAND.NEAR_MESH);
  assert.equal(applyForestDistanceLodHysteresis(139, BAND.NEAR_MESH), BAND.PROXY);
  assert.equal(applyForestDistanceLodHysteresis(70, BAND.PROXY), BAND.PROXY);
  assert.equal(applyForestDistanceLodHysteresis(47, BAND.PROXY), BAND.FAR_GROUP);
  assert.equal(applyForestDistanceLodHysteresis(63, BAND.FAR_GROUP), BAND.FAR_GROUP);
  assert.equal(applyForestDistanceLodHysteresis(64, BAND.FAR_GROUP), BAND.PROXY);
  assert.equal(applyForestDistanceLodHysteresis(180, BAND.PROXY), BAND.NEAR_MESH);
});

test('selector classifies near/proxy/far without dropping near coverage into groups', () => {
  const selector = createForestDistanceLodSelector({
    trees: [
      tree(0, 0, 0),
      tree(1, 40, 0),
      tree(2, 260, 0),
      tree(3, 264, 2),
      tree(4, 900, 0),
      tree(5, 908, 0),
    ],
  });
  const cameraLocal = [0, 2, 0];
  const fovYRadians = Math.PI / 3;
  const renderHeight = 1080;
  const first = selector.select({ viewId: 'mono', cameraLocal, fovYRadians, renderHeight });
  assert.equal(first.counts.total, 6);
  assert.ok(first.near.some(u => u.id === 0), 'closest tree stays near-mesh');
  assert.ok(first.counts.proxy >= 1, 'mid-range trees enter proxy band');
  assert.ok(first.near.every(u => u.band === BAND.NEAR_MESH));
  assert.ok(first.proxy.every(u => u.band === BAND.PROXY));
  const nearIds = new Set(first.near.map(u => u.id));
  const proxyIds = new Set(first.proxy.map(u => u.id));
  for (const group of first.farGroups) {
    for (const id of group.memberIds) {
      assert.equal(nearIds.has(id), false, 'far group must not absorb near');
      assert.equal(proxyIds.has(id), false, 'far group must not absorb proxy');
    }
    assert.ok(group.kind === FAR.VOXEL || group.kind === FAR.IMPOSTOR);
    assert.ok(group.memberIds.length >= 1);
  }
  assert.ok(first.farGroups.length >= 1);
  assert.ok(first.farGroups.some(g => g.memberIds.includes(4) && g.memberIds.includes(5)),
    'adjacent far trees share one cell group');
  assert.equal(
    first.counts.near + first.counts.proxy + first.counts.farUnits,
    first.counts.total,
  );
  selector.dispose();
});

test('view hysteresis and far-kind state do not leak across cameras', () => {
  const selector = createForestDistanceLodSelector({
    trees: [tree(0, 90, 0, 36), tree(1, 300, 0, 36), tree(2, 304, 4, 36)],
  });
  const fovYRadians = Math.PI / 3;
  const renderHeight = 1080;
  const left = selector.select({
    viewId: 'left', cameraLocal: [0, 2, 0], fovYRadians, renderHeight,
  });
  const right = selector.select({
    viewId: 'right', cameraLocal: [0, 2, 0], fovYRadians, renderHeight,
  });
  assert.notEqual(left.bands, right.bands);
  assert.equal(left.viewId, 'left');
  assert.equal(right.viewId, 'right');

  // Drive left into far retention while right re-enters independently.
  const leftFar = selector.select({
    viewId: 'left', cameraLocal: [-500, 2, 0], fovYRadians, renderHeight,
  });
  assert.equal(leftFar.bands.get(0), BAND.FAR_GROUP);
  const rightNear = selector.select({
    viewId: 'right', cameraLocal: [88, 2, 0], fovYRadians, renderHeight,
  });
  assert.equal(rightNear.bands.get(0), BAND.NEAR_MESH);
  assert.equal(selector.select({
    viewId: 'left', cameraLocal: [-500, 2, 0], fovYRadians, renderHeight,
  }).bands.get(0), BAND.FAR_GROUP);

  const groupKey = leftFar.farGroups[0]?.key;
  assert.ok(groupKey);
  const retained = selector.select({
    viewId: 'left',
    cameraLocal: [-500, 2, 0],
    fovYRadians,
    renderHeight,
    previous: leftFar,
  });
  assert.equal(retained.farGroupKinds.get(groupKey), leftFar.farGroupKinds.get(groupKey));
  assert.equal(rightNear.farGroupKinds.has(groupKey), false);
  selector.dispose();
});

test('explicit previous from another viewId is rejected', () => {
  const selector = createForestDistanceLodSelector({ trees: [tree(0, 0, 0)] });
  const left = selector.select({
    viewId: 'left', cameraLocal: [0, 2, 0], fovYRadians: Math.PI / 3, renderHeight: 720,
  });
  assert.throws(() => selector.select({
    viewId: 'right',
    cameraLocal: [0, 2, 0],
    fovYRadians: Math.PI / 3,
    renderHeight: 720,
    previous: left,
  }), /same viewId/);
  selector.dispose();
});

test('policy thresholds stay candidate-only and reject inverted hysteresis', () => {
  assert.equal(POLICY.nearEnterPx > POLICY.nearExitPx, true);
  assert.throws(() => createForestDistanceLodSelector({
    policy: { nearExitPx: 200, nearEnterPx: 180 },
    trees: [tree(0, 0, 0)],
  }), /descending/);
});

test('malformed camera, FOV, trees and disposed use fail closed', () => {
  assert.throws(() => forestTreeLocalBounds({ east: 0, north: 0, height: 0, radius: 1 }), /height/);
  assert.throws(() => projectedHeightPixels({
    bounds: { min: [0, 0, 0], max: [1, 1, 1] },
    cameraLocal: [0, 0],
    fovYRadians: Math.PI / 3,
    renderHeight: 720,
  }), /camera/);
  assert.throws(() => createForestDistanceLodSelector({ trees: [{ east: NaN, north: 0, height: 10, radius: 1 }] }));
  const selector = createForestDistanceLodSelector({ trees: [tree(0, 0, 0)] });
  selector.dispose();
  assert.throws(() => selector.select({
    cameraLocal: [0, 2, 0], fovYRadians: Math.PI / 3, renderHeight: 720,
  }), /disposed/);
});
