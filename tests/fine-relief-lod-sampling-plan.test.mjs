import test from 'node:test';
import assert from 'node:assert/strict';
import { createFineRelief, fineReliefPlan, fineReliefSourceSnapshot } from '../engine/terrain/fine-relief.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefLodRegion, planReliefLodRegion } from '../engine/terrain/relief-lod-cover.mjs';
import { createFineReliefRenderLod, fineReliefLodSamplingBudget } from '../engine/terrain/fine-relief-render-lod.mjs';

const radius = 6371000, identity = { frameId: 'body', sourceKey: 'fine' };
let prepared;
function setup() {
  return prepared ??= (async () => {
    const plan = fineReliefPlan(46.5, 9.5);
    const parent = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
    const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
      values: new Float32Array(TILE_SIZE ** 2).fill(1000) }));
    const field = createFineRelief(parent, tiles, { ...plan, radius });
    const source = fineReliefSourceSnapshot(field), assets = [];
    for (const levelIndex of [0, 10]) {
      const cooked = await createReliefLodAsset(source, { levelIndex });
      assets.push(await decodeReliefLodAsset(cooked.bytes, cooked));
    }
    return { field, assets, plan };
  })();
}
function camera(plan, altitude) {
  const lat = (85 - plan.y * 5) * Math.PI / 180, lon = (plan.x * 5 - 175) * Math.PI / 180;
  const up = { x: Math.cos(lat) * Math.sin(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.cos(lon) };
  return { ...identity, width: 1920, height: 1080, fovYDeg: 55, near: .1,
    position: Object.fromEntries(Object.entries(up).map(([k, v]) => [k, v * (radius + altitude)])),
    forward: Object.fromEntries(Object.entries(up).map(([k, v]) => [k, -v])),
    right: { x: Math.cos(lon), y: 0, z: -Math.sin(lon) },
    up: { x: -Math.sin(lat) * Math.sin(lon), y: Math.cos(lat), z: -Math.sin(lat) * Math.cos(lon) } };
}

test('sampling allowance prevents an ideal-only coarse selection at a tight near-view budget', async () => {
  const { field, assets, plan } = await setup();
  const ideal = await createFineReliefLodRegion(field, assets, identity);
  const numeric = await createFineReliefLodRegion(field, assets, { ...identity,
    samplingError: { latitudeErrorDeg: 0, longitudeErrorDeg: 0 } });
  const options = { camera: camera(plan, 10000), errorBudgetPx: .01 };
  assert.equal(planReliefLodRegion(ideal, options).kind, 'selected');
  const limited = planReliefLodRegion(numeric, options);
  assert.equal(limited.kind, 'canonical');
  assert.equal(limited.numericContext.gpuErrorCertified, false);
  assert.equal(limited.runtimeAdmitted, false);
  assert.notEqual(numeric.model, ideal.model);
  assert.ok(numeric.numericContext.levels.every(l => l.heightErrorBudgetM > 0));
  const far = planReliefLodRegion(numeric, { camera: camera(plan, 2000000), errorBudgetPx: .75 });
  assert.equal(far.kind, 'selected');
  assert.equal(far.levelIndex, 10);
  assert.ok(far.pixelErrorBound > planReliefLodRegion(ideal,
    { camera: camera(plan, 2000000), errorBudgetPx: .75 }).pixelErrorBound);
});

test('sampling coordinate errors are explicit, snapshotted before await and immutable in the plan', async () => {
  const { field, assets } = await setup();
  const samplingError = { latitudeErrorDeg: .001, longitudeErrorDeg: .002 };
  const pending = createFineReliefLodRegion(field, assets, { ...identity, samplingError });
  samplingError.latitudeErrorDeg = 1;
  const region = await pending;
  assert.equal(region.numericContext.latitudeErrorDeg, .001);
  assert.equal(region.numericContext.longitudeErrorDeg, .002);
  assert.ok(Object.isFrozen(region.numericContext));
  assert.ok(Object.isFrozen(region.numericContext.levels));
  assert.ok(region.numericContext.levels.every(Object.isFrozen));
  for (const samplingError of [null, {}, { latitudeErrorDeg: 0 }, { latitudeErrorDeg: -1, longitudeErrorDeg: 0 },
    { latitudeErrorDeg: NaN, longitudeErrorDeg: 0 }, { latitudeErrorDeg: 0, longitudeErrorDeg: 1.01 }]) {
    await assert.rejects(createFineReliefLodRegion(field, assets, { ...identity, samplingError }), /sampling errors/);
  }
});

test('whole-region fast culling includes L0 uncertainty, not only the coarsest allowance', async () => {
  const { plan } = await setup();
  const parent = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
  const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
    values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, i) =>
      x * 300 + i % TILE_SIZE - 1 === plan.x * 300 + 123
      && y * 300 + Math.floor(i / TILE_SIZE) - 1 === plan.y * 300 + 234 ? 1800 : 1000) }));
  const field = createFineRelief(parent, tiles, { ...plan, radius }), source = fineReliefSourceSnapshot(field);
  const assets = [], allowances = [], samplingError = { latitudeErrorDeg: 0, longitudeErrorDeg: 0 };
  for (const levelIndex of [0, 10]) {
    const cooked = await createReliefLodAsset(source, { levelIndex });
    const asset = await decodeReliefLodAsset(cooked.bytes, cooked); assets.push(asset);
    const view = await createFineReliefRenderLod(field, asset);
    allowances.push(fineReliefLodSamplingBudget(view, samplingError).heightErrorBudgetM);
  }
  assert.ok(allowances[0] > allowances[1] + 10, 'exercise a larger canonical numerical band');
  const outward = camera(plan, 1800 + (allowances[0] + allowances[1]) / 2);
  outward.forward = Object.fromEntries(Object.entries(outward.forward).map(([k, v]) => [k, -v]));
  const ideal = await createFineReliefLodRegion(field, assets, identity);
  const numeric = await createFineReliefLodRegion(field, assets, { ...identity, samplingError });
  assert.equal(planReliefLodRegion(ideal, { camera: outward }).reason, 'whole-region-outside');
  const result = planReliefLodRegion(numeric, { camera: outward });
  assert.notEqual(result.reason, 'whole-region-outside', 'fast cull must retain the L0 numerical envelope');
  assert.ok(result.checkedBounds > 0, 'per-level visibility, not the undersized whole bound, makes the later decision');
});
