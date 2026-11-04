import test from 'node:test';
import assert from 'node:assert/strict';
import { createFineRelief, fineReliefPlan, fineReliefSourceSnapshot } from '../engine/terrain/fine-relief.mjs';
import { createFineReliefRenderLod } from '../engine/terrain/fine-relief-render-lod.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefLodRegion, createReliefLodRegion, planReliefLodRegion } from '../engine/terrain/relief-lod-cover.mjs';

const radius = 6371000, identity = { frameId: 'fine-body', sourceKey: 'fine-source' };
let prepared;
async function setup() {
  return prepared ??= (async () => {
    const plan = fineReliefPlan(46.5, 9.5);
    const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
      values: new Float32Array(TILE_SIZE ** 2).fill(1000) }));
    const fields = [8000, 2000].map(h => createFineRelief(
      decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(h))), tiles, { ...plan, radius }));
    const source = fineReliefSourceSnapshot(fields[0]), assets = [];
    for (const levelIndex of [0, 10]) {
      const cooked = await createReliefLodAsset(source, { levelIndex });
      assets.push(await decodeReliefLodAsset(cooked.bytes, cooked));
    }
    return { plan, fields, source, assets };
  })();
}

function viewAt(plan, altitude, outward = false) {
  const lat = (85 - plan.y * 5) * Math.PI / 180, lon = (plan.x * 5 - 180) * Math.PI / 180;
  const radial = { x: Math.cos(lat) * Math.sin(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.cos(lon) };
  const camera = { ...identity, width: 1920, height: 1080, fovYDeg: 55, near: .1,
    position: Object.fromEntries(Object.entries(radial).map(([k, n]) => [k, n * (radius + altitude)])),
    forward: Object.fromEntries(Object.entries(radial).map(([k, n]) => [k, n * (outward ? 1 : -1)])),
    right: { x: Math.cos(lon), y: 0, z: -Math.sin(lon) },
    up: { x: -Math.sin(lat) * Math.sin(lon), y: Math.cos(lat), z: -Math.sin(lat) * Math.cos(lon) } };
  return camera;
}

test('parent-aware geometry cannot inherit raw-only culling when the parent is actually visible', async () => {
  const { plan, fields, assets } = await setup(), extent = 601 / 60;
  const north = 90 - plan.y * 5 + .5 / 60;
  const raw = createReliefLodRegion({ ...identity, assets, sourceGeneration: assets[0].sourceGeneration,
    radius, west: plan.x * 5 - 180 - .5 / 60, north, south: north - extent, longitudeSpan: extent });
  const blended = await createFineReliefLodRegion(fields[0], assets, identity);
  const camera = viewAt(plan, 6000, true);
  assert.equal(fields[0].sampleHeight(85 - plan.y * 5, plan.x * 5 - 180), 8000);
  // Along the outward camera axis the parent is 2km ahead; raw flat1000 is behind.
  assert.equal(planReliefLodRegion(raw, { camera }).kind, 'culled');
  const actual = planReliefLodRegion(blended, { camera });
  assert.notEqual(actual.kind, 'culled');
  assert.equal(actual.geometryModel, 'blended-fine-relief-lod-region-v1');
  assert.equal(actual.runtimeAdmitted, false);
});

test('equal raw sources retain distinct blended geometry contexts and old physics sources', async () => {
  const { plan, fields, assets } = await setup();
  const packets = fields.map(f => f.gpuPacket(radius));
  const [a, b] = await Promise.all(fields.map(f => createFineReliefLodRegion(f, assets, identity)));
  assert.equal(a.sourceGeneration, b.sourceGeneration);
  assert.notEqual(a.geometryContext.canonicalPacketSha256, b.geometryContext.canonicalPacketSha256);
  assert.ok(Object.isFrozen(a.geometryContext));
  const render = await createFineReliefRenderLod(fields[0], assets[1]);
  assert.equal(a.geometryContext.canonicalPacketSha256, render.canonicalPacketSha256);
  const selected = planReliefLodRegion(a, { camera: viewAt(plan, 2e6) });
  assert.equal(selected.kind, 'selected'); assert.equal(selected.levelIndex, 10);
  assert.deepEqual(selected.geometryContext, a.geometryContext);
  fields.forEach((f, i) => assert.deepEqual(f.gpuPacket(radius), packets[i]));
});

test('preparation snapshots assets, rejects impostors, and canonical-only mode stays conservative', async () => {
  const { plan, fields, assets } = await setup();
  const mutable = [...assets], pending = createFineReliefLodRegion(fields[0], mutable, identity);
  mutable.length = 0;
  assert.equal((await pending).levels.length, 2);
  const canonical = await createFineReliefLodRegion(fields[0], [assets[0]], identity);
  assert.notEqual(planReliefLodRegion(canonical, { camera: viewAt(plan, 6000, true) }).kind, 'culled');
  for (const invalid of [[], [assets[1]], [{ ...assets[0] }], [assets[0], assets[0]]]) {
    await assert.rejects(createFineReliefLodRegion(fields[0], invalid, identity));
  }
  await assert.rejects(createFineReliefLodRegion({ ...fields[0] }, assets, identity));
});
