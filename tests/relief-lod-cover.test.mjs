import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createReliefLodRegion, planReliefLodRegion } from '../engine/terrain/relief-lod-cover.mjs';
import { projectReliefLodError, sphericalReliefBounds } from '../engine/terrain/relief-lod-projection.mjs';

const geo = { frameId: 'earth-body', sourceKey: 'owned-raw-fixture', radius: 6371000,
  south: -.5, north: .5, west: -.5, longitudeSpan: 1 };
const camera = { frameId: geo.frameId, width: 1920, height: 1080, fovYDeg: 55, near: .1,
  position: { x: 0, y: 0, z: geo.radius + 1e6 },
  forward: { x: 0, y: 0, z: -1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } };
async function regionWith(fn, indices = [0, 1, 2, 3]) {
  const source = { width: 9, height: 9, heights: Float32Array.from({ length: 81 }, (_, i) => fn(i)) };
  const assets = [];
  for (const levelIndex of indices) {
    const produced = await createReliefLodAsset(source, { levelIndex });
    assets.push(await decodeReliefLodAsset(produced.bytes, produced));
  }
  const options = { ...geo, assets, sourceGeneration: assets[0].sourceGeneration };
  return { options, assets, source, region: createReliefLodRegion(options) };
}

test('uniform full-region level selects coarsest only after all its visible cells pass', async () => {
  const { region } = await regionWith(i => (i % 9) + Math.floor(i / 9));
  const plan = planReliefLodRegion(region, { camera });
  assert.equal(plan.kind, 'selected');
  assert.equal(plan.levelIndex, 3);
  assert.equal(plan.potentiallyVisibleCellsUpperBound, 1);
  assert.equal(plan.checkedBounds, 1);
  assert.ok(plan.pixelErrorBound <= 1);
  assert.equal(plan.runtimeAdmitted, false);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.rejectedLevels));
});

test('flat centre cell cannot hide an in-frame peak elsewhere in the region', async () => {
  const { region, assets } = await regionWith(i => i === 10 ? 1500 : 0);
  const level = assets[1], nx = level.width - 1, at = 3 * nx + 3;
  const ranges = level.cellHeightBoundsM;
  const bounds = sphericalReliefBounds({ ...geo, generation: region.sourceGeneration,
    west: .25, longitudeSpan: .25, north: -.25, south: -.5,
    heightMin: ranges[2 * at], heightMax: ranges[2 * at + 1] });
  const pointProposal = projectReliefLodError({ bounds, camera, boundsMethod: 'spherical-patch',
    error: { sourceKey: geo.sourceKey, generation: region.sourceGeneration, metres: level.cellErrorBoundsM[at] } });
  assert.equal(pointProposal.kind, 'bounded');
  assert.ok(pointProposal.pixelErrorBound < .01);
  const complete = planReliefLodRegion(region, { camera, errorBudgetPx: .01 });
  assert.equal(complete.kind, 'canonical');
  assert.equal(complete.reason, 'no-level-within-budget');
  assert.equal(complete.rejectedLevels.length, 3);
  assert.ok(complete.rejectedLevels.every(r => r.reason === 'pixel-budget'));
});

test('exhausted work budget never publishes a partially checked coarse level', async () => {
  const { region } = await regionWith(i => i === 10 ? 1500 : 0);
  const limited = planReliefLodRegion(region, { camera, errorBudgetPx: .01, maxChecks: 1 });
  assert.equal(limited.kind, 'canonical');
  assert.equal(limited.reason, 'work-budget');
  assert.equal(limited.checkedBounds, 1);
  assert.equal(limited.levelIndex, undefined);
  const { region: flat } = await regionWith(() => 0);
  assert.equal(planReliefLodRegion(flat, { camera, maxChecks: 1 }).kind, 'selected');
});

test('whole region outside view can be culled without scanning individual cells', async () => {
  const { region } = await regionWith(() => 0);
  const plan = planReliefLodRegion(region, { camera: { ...camera, forward: { x: 0, y: 0, z: 1 } } });
  assert.equal(plan.kind, 'culled'); assert.equal(plan.checkedBounds, 0);
  assert.equal(plan.reason, 'whole-region-outside'); assert.equal(plan.runtimeAdmitted, false);
});

test('uncertain frames/projections and canonical-only residency stay canonical', async () => {
  const { region } = await regionWith(() => 0);
  for (const change of [{ frameId: 'inertial' }, { projectionModel: 'orthographic' }]) {
    assert.equal(planReliefLodRegion(region, { camera: { ...camera, ...change } }).kind, 'canonical');
  }
  const { region: onlyCanonical } = await regionWith(() => 0, [0]);
  assert.equal(planReliefLodRegion(onlyCanonical, { camera }).reason, 'no-coarse-level');
});

test('region ownership rejects forged/mixed source sets and snapshots caller input', async () => {
  const { region, options, source } = await regionWith(() => 0);
  const before = planReliefLodRegion(region, { camera });
  options.west = 180; options.assets.length = 0; source.heights.fill(NaN);
  assert.deepEqual(planReliefLodRegion(region, { camera }), before);
  assert.throws(() => planReliefLodRegion({ ...region }, { camera }), /Owned/);
  const second = await regionWith(i => i);
  const base = { ...geo, assets: second.assets, sourceGeneration: second.region.sourceGeneration };
  assert.doesNotThrow(() => createReliefLodRegion(base));
  assert.equal(createReliefLodRegion(base).geodeticModel, 'sphere');
  assert.throws(() => createReliefLodRegion({ ...base, geodeticModel: 'wgs84' }), /geography model/);
  const otherShape = await createReliefLodAsset({ width: 3, height: 27, heights: second.source.heights }, { levelIndex: 1 });
  const decodedShape = await decodeReliefLodAsset(otherShape.bytes, otherShape);
  assert.equal(decodedShape.sourceGeneration, base.sourceGeneration, 'same raw bytes, different source shape');
  for (const change of [{ assets: [{ ...second.assets[0] }] }, { assets: second.assets.slice(1) },
    { assets: [second.assets[0], second.assets[0]] }, { sourceGeneration: 'a'.repeat(64), assets: second.assets },
    { assets: [second.assets[0], (await regionWith(() => 7)).assets[1]] },
    { assets: [second.assets[0], decodedShape] }]) {
    assert.throws(() => createReliefLodRegion({ ...base, assets: second.assets, ...change }));
  }
});

test('invalid budgets and camera data cannot make a selection', async () => {
  const { region } = await regionWith(() => 0);
  for (const errorBudgetPx of [0, -1, NaN, Infinity, null, '1']) {
    assert.throws(() => planReliefLodRegion(region, { camera, errorBudgetPx }));
  }
  for (const maxChecks of [0, -1, 1.5, NaN, 1048577, '2']) {
    assert.throws(() => planReliefLodRegion(region, { camera, maxChecks }));
  }
  assert.throws(() => planReliefLodRegion(region, { camera: { ...camera, near: NaN } }));
  assert.throws(() => planReliefLodRegion(region, { camera, extraErrorM: -1 }));
});
