import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createReliefLodRegion, planReliefLodRegion } from '../engine/terrain/relief-lod-cover.mjs';
import { sphericalReliefBounds, classifyReliefPatch, projectReliefLodError } from '../engine/terrain/relief-lod-projection.mjs';

const geo = { frameId: 'cover-edge-body', sourceKey: 'cover-edge-dem', radius: 6371000,
  south: -.5, north: .5, west: -.5, longitudeSpan: 1 };
const camera = { frameId: geo.frameId, width: 1080, height: 1080, fovYDeg: 55, near: .1,
  position: { x: 0, y: 0, z: geo.radius + 1e6 }, forward: { x: 0, y: 0, z: -1 },
  right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } };

async function fixture(fn = () => 0, width = 9, height = 9, geography = geo) {
  const source = { width, height, heights: Float32Array.from({ length: width * height }, (_, i) => fn(i)) };
  const assets = [];
  for (const levelIndex of [0, 1]) {
    const encoded = await createReliefLodAsset(source, { levelIndex });
    assets.push(await decodeReliefLodAsset(encoded.bytes, encoded));
  }
  const options = { ...geography, assets, sourceGeneration: assets[0].sourceGeneration };
  return { options, assets, region: createReliefLodRegion(options),
    cells: (assets[1].width - 1) * (assets[1].height - 1) };
}

function canonical(plan, reason) {
  assert.equal(plan.kind, 'canonical');
  assert.equal(plan.reason, reason);
  assert.equal(plan.levelIndex, undefined);
  assert.equal(plan.potentiallyVisibleCellsUpperBound, undefined, 'no partial selected cover is published');
  assert.equal(plan.pixelErrorBound, undefined, 'accepted prefix bounds do not become a region certificate');
  assert.equal(plan.runtimeAdmitted, false);
}

test('rectangular root shortcut and final-cell peak obey exact hierarchical work budget', async () => {
  const flat = await fixture(() => 0, 9, 7);
  const exact = planReliefLodRegion(flat.region, { camera, maxChecks: 1 });
  assert.equal(exact.kind, 'selected');
  assert.equal(exact.levelIndex, 1);
  assert.equal(exact.potentiallyVisibleCellsUpperBound, flat.cells);
  assert.equal(exact.checkedBounds, 1);
  assert.equal(exact.sourceGeneration, flat.region.sourceGeneration);

  // Odd row/column source knot lies only in the final coarse cell, not the centre.
  const peak = await fixture(i => i === 5 * 9 + 7 ? 1500 : 0, 9, 7);
  assert.ok(peak.assets[1].cellErrorBoundsM.at(-1) > 1000);
  assert.ok(peak.assets[1].cellErrorBoundsM.slice(0, -1).every(e => e < .001));
  const complete = planReliefLodRegion(peak.region, { camera, errorBudgetPx: .01 });
  canonical(complete, 'no-level-within-budget');
  assert.ok(complete.checkedBounds > 3, 'late peak must require checking safe siblings first');
  assert.equal(complete.rejectedLevels[0].reason, 'pixel-budget');
  for (let maxChecks = 1; maxChecks < complete.checkedBounds; maxChecks++) {
    const limited = planReliefLodRegion(peak.region, { camera, errorBudgetPx: .01, maxChecks });
    canonical(limited, 'work-budget');
    assert.equal(limited.checkedBounds, maxChecks);
    assert.equal(limited.rejectedLevels.length, 0);
  }
  assert.deepEqual(planReliefLodRegion(peak.region, { camera, errorBudgetPx: .01,
    maxChecks: complete.checkedBounds }), complete);
});

test('visible corner peak cannot disappear when region centre is outside the image', async () => {
  const flat = await fixture(), peak = await fixture(i => i === 80 ? 1500 : 0);
  const phi = geo.south * Math.PI / 180, lambda = (geo.west + geo.longitudeSpan) * Math.PI / 180;
  const corner = { x: geo.radius * Math.cos(phi) * Math.sin(lambda),
    y: geo.radius * Math.sin(phi), z: geo.radius * Math.cos(phi) * Math.cos(lambda) };
  const view = { ...camera, fovYDeg: 5,
    position: { ...corner, z: corner.z + 100000 } };
  const focal = view.height / (2 * Math.tan(view.fovYDeg * Math.PI / 360));
  const centreDepth = view.position.z - geo.radius;
  assert.ok(Math.abs(focal * -corner.x / centreDepth) > view.width / 2,
    'independent projection puts the geographic centre outside the image');
  const flatPlan = planReliefLodRegion(flat.region, { camera: view, errorBudgetPx: .01 });
  assert.equal(flatPlan.kind, 'selected');
  assert.ok(flatPlan.potentiallyVisibleCellsUpperBound > 0 && flatPlan.potentiallyVisibleCellsUpperBound <= flat.cells);
  assert.equal(flatPlan.checkedBounds, 1, 'a conservative whole-group certificate may include offscreen leaves');
  const peakPlan = planReliefLodRegion(peak.region, { camera: view, errorBudgetPx: .01 });
  canonical(peakPlan, 'no-level-within-budget');
  assert.equal(peakPlan.rejectedLevels[0].reason, 'pixel-budget');
  assert.ok(peakPlan.rejectedLevels[0].pixelErrorBound > .01);
});

test('corner height envelope crossing near plane preserves canonical rather than culling', async () => {
  const small = { ...geo, south: -.0001, north: .0001, west: -.0001, longitudeSpan: .0002 };
  const { region } = await fixture(i => i === 80 ? 1500 : 0, 9, 9, small);
  const view = { ...camera, position: { x: 0, y: 0, z: geo.radius + 1000 } };
  // Zero-height centre is independently in front and at the centre of the image.
  assert.ok(view.position.z - geo.radius > view.near);
  const plan = planReliefLodRegion(region, { camera: view, errorBudgetPx: 1e9 });
  canonical(plan, 'no-level-within-budget');
  assert.ok(plan.rejectedLevels.some(level => level.reason === 'near-plane'));
});

test('region construction rejects invalid geography and identity, including coercible values', async () => {
  const { options } = await fixture();
  for (const key of ['radius', 'south', 'north', 'west', 'longitudeSpan']) {
    for (const value of [NaN, Infinity, -Infinity, null, '1', undefined]) {
      assert.throws(() => createReliefLodRegion({ ...options, [key]: value }), `${key}=${value}`);
    }
  }
  for (const change of [{ south: -91 }, { north: 91 }, { south: .5 }, { north: -.5 },
    { longitudeSpan: 0 }, { longitudeSpan: 361 }, { radius: 0 }, { radius: -1 },
    { frameId: '' }, { sourceKey: '' }, { frameId: null }, { sourceKey: 1 },
    { sourceGeneration: undefined }, { sourceGeneration: '' }]) {
    assert.throws(() => createReliefLodRegion({ ...options, ...change }), JSON.stringify(change));
  }
});

test('nonfinite or nonnumeric extra envelopes cannot issue selection or culling', async () => {
  const { region } = await fixture();
  for (const extraErrorM of [NaN, Infinity, -Infinity, null, '0']) {
    assert.throws(() => planReliefLodRegion(region, { camera, extraErrorM }));
  }
  const plan = planReliefLodRegion(region, { camera, extraErrorM: 2e6 });
  canonical(plan, 'no-level-within-budget');
  assert.ok(plan.rejectedLevels.every(level => level.reason === 'near-plane'));
});

// Exhaustive leaf oracle deliberately has no summary tree or subtree skipping.
function auditLeaves(data, view, budget, extraErrorM) {
  const level = data.assets[1], nx = level.width - 1, ny = level.height - 1;
  const errors = level.cellErrorBoundsM, ranges = level.cellHeightBoundsM;
  const { assets, ...geography } = data.options;
  let visible = 0, unsafe = 0, maximum = 0;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const at = y * nx + x;
    const bounds = sphericalReliefBounds({ ...geography, generation: data.region.sourceGeneration,
      west: geography.west + geography.longitudeSpan * x / nx,
      longitudeSpan: geography.longitudeSpan / nx,
      north: geography.north - (geography.north - geography.south) * y / ny,
      south: geography.north - (geography.north - geography.south) * (y + 1) / ny,
      heightMin: ranges[2 * at], heightMax: ranges[2 * at + 1] });
    if (classifyReliefPatch({ bounds, camera: view, extraErrorM }).kind === 'outside') continue;
    visible++;
    const projection = projectReliefLodError({ bounds, camera: view, extraErrorM,
      boundsMethod: 'spherical-patch', error: { frameId: geography.frameId, sourceKey: geography.sourceKey,
        generation: data.region.sourceGeneration, metres: errors[at] } });
    if (projection.kind !== 'bounded' || projection.pixelErrorBound > budget) unsafe++;
    maximum = Math.max(maximum, projection.pixelErrorBound);
  }
  return { visible, unsafe, maximum };
}

test('odd rectangular and one-cell-wide hierarchy groups agree with exhaustive leaf checks', async () => {
  let selected = 0, rejected = 0;
  for (const [width, height] of [[10, 8], [8, 10], [6, 6], [2, 12], [12, 2]]) {
    const data = await fixture(i => i === width * height - width - 2 ? 1500 : 0, width, height);
    for (const errorBudgetPx of [.01, 10]) for (const extraErrorM of [0, 3]) {
      const leaf = auditLeaves(data, camera, errorBudgetPx, extraErrorM);
      const plan = planReliefLodRegion(data.region, { camera, errorBudgetPx, extraErrorM });
      assert.ok(plan.checkedBounds <= 4096);
      assert.ok(leaf.visible > 0);
      if (plan.kind === 'selected') {
        selected++;
        assert.equal(leaf.unsafe, 0, `${width}x${height}: unsafe leaf hidden by group certificate`);
        assert.ok(plan.potentiallyVisibleCellsUpperBound >= leaf.visible);
        assert.ok(plan.potentiallyVisibleCellsUpperBound <= data.cells, 'clipped odd edges must not double-count');
        assert.ok(plan.pixelErrorBound + 1e-8 >= leaf.maximum);
      } else {
        rejected++;
        canonical(plan, 'no-level-within-budget');
        assert.ok(leaf.unsafe > 0);
      }
    }
  }
  assert.ok(selected > 0 && rejected > 0, 'oracle must exercise both accepted and rejected trees');
});

test('safe visible subtree plus culled peak requires all group checks before admission', async () => {
  const data = await fixture(i => i === 10 ? 1500 : 0);
  const phi = geo.south * Math.PI / 180, lambda = (geo.west + geo.longitudeSpan) * Math.PI / 180;
  const view = { ...camera, fovYDeg: 5, position: {
    x: geo.radius * Math.cos(phi) * Math.sin(lambda), y: geo.radius * Math.sin(phi),
    z: geo.radius * Math.cos(phi) * Math.cos(lambda) + 100000 } };
  const leaf = auditLeaves(data, view, .01, 0);
  assert.ok(leaf.visible > 0 && leaf.visible < data.cells);
  assert.equal(leaf.unsafe, 0);
  const full = planReliefLodRegion(data.region, { camera: view, errorBudgetPx: .01 });
  assert.equal(full.kind, 'selected');
  assert.ok(full.checkedBounds > 1, 'root error must force traversal before excluding the distant peak');
  assert.ok(full.potentiallyVisibleCellsUpperBound >= leaf.visible);
  assert.ok(full.potentiallyVisibleCellsUpperBound <= data.cells);
  for (let maxChecks = 1; maxChecks < full.checkedBounds; maxChecks++) {
    const limited = planReliefLodRegion(data.region, { camera: view, errorBudgetPx: .01, maxChecks });
    canonical(limited, 'work-budget');
    assert.equal(limited.checkedBounds, maxChecks, 'internal, culled and accepted groups all consume checks');
  }
  assert.deepEqual(planReliefLodRegion(data.region, { camera: view, errorBudgetPx: .01,
    maxChecks: full.checkedBounds }), full);
});
