import test from 'node:test';
import assert from 'node:assert/strict';
import { createFineRelief, fineReliefPlan, fineReliefSourceSnapshot } from '../engine/terrain/fine-relief.mjs';
import { createFineReliefRenderLod } from '../engine/terrain/fine-relief-render-lod.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';

test('identical raw fine bytes retain distinct real parents and canonical-packet identities', async () => {
  const radius = 6371000, plan = fineReliefPlan(46.5, 9.5);
  const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
    values: new Float32Array(TILE_SIZE ** 2).fill(1000) }));
  const fields = [100, 200].map(height => createFineRelief(
    decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(height))), tiles, { ...plan, radius }));
  const raw = fineReliefSourceSnapshot(fields[0]);
  const cooked = await createReliefLodAsset(raw, { levelIndex: 10 });
  const asset = await decodeReliefLodAsset(cooked.bytes, cooked);
  const [a, b] = await Promise.all(fields.map(field => createFineReliefRenderLod(field, asset)));
  assert.equal(a.sourceGeneration, b.sourceGeneration, 'raw fine identity alone cannot identify the parent blend');
  assert.notEqual(a.canonicalPacketSha256, b.canonicalPacketSha256);
  assert.deepEqual(a.geography, { x: plan.x, y: plan.y, radius, verticalCrs: 3855 });
  assert.ok(Object.isFrozen(a.geography));
  const lat = 85 - plan.y * 5, west = plan.x * 5 - 180;
  assert.equal(a.sampleHeight(lat, west - 1), 100);
  assert.equal(b.sampleHeight(lat, west - 1), 200);
  assert.equal(a.sampleHeight(lat, west + .25), 550);
  assert.equal(b.sampleHeight(lat, west + .25), 600);
  for (const view of [a, b]) {
    assert.equal(view.gpuPacket, undefined, 'no accidental canonical upload with coarse CPU geometry');
    assert.equal(view.runtimeAdmitted, false);
  }
});

test('concurrent render preparation hashes an immutable source once and permits retry after failure', async () => {
  const radius = 6371000, plan = fineReliefPlan(10, 40);
  const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
    values: new Float32Array(TILE_SIZE ** 2).fill(900) }));
  const base = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(50)));
  const canonical = createFineRelief(base, tiles, { ...plan, radius });
  const cooked = await createReliefLodAsset(fineReliefSourceSnapshot(canonical), { levelIndex: 10 });
  const asset = await decodeReliefLodAsset(cooked.bytes, cooked);
  const subtle = globalThis.crypto.subtle, original = subtle.digest;
  const descriptor = Object.getOwnPropertyDescriptor(subtle, 'digest');
  let calls = 0, rejectNext = false;
  Object.defineProperty(subtle, 'digest', { configurable: true, value: function (...args) {
    calls++;
    if (rejectNext) { rejectNext = false; return Promise.reject(Error('injected preparation failure')); }
    return original.apply(this, args);
  } });
  try {
    const [a, b] = await Promise.all([createFineReliefRenderLod(canonical, asset), createFineReliefRenderLod(canonical, asset)]);
    assert.equal(calls, 2, 'one raw-source hash and one canonical-packet hash, shared by both callers');
    assert.equal(a.canonicalPacketSha256, b.canonicalPacketSha256);
    await createFineReliefRenderLod(canonical, asset);
    assert.equal(calls, 2);
    const retrySource = createFineRelief(base, tiles, { ...plan, radius });
    rejectNext = true;
    await assert.rejects(createFineReliefRenderLod(retrySource, asset), /injected/);
    await createFineReliefRenderLod(retrySource, asset);
    assert.equal(calls, 5, 'failed promise must not poison that source forever');
  } finally {
    if (descriptor) Object.defineProperty(subtle, 'digest', descriptor);
    else delete subtle.digest;
  }
});

test('render identity caching rejects mutable or cloned parent implementations', async () => {
  const radius = 6371000, plan = fineReliefPlan(10, 40);
  const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
    values: new Float32Array(TILE_SIZE ** 2).fill(900) }));
  const base = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(50)));
  const real = createFineRelief(base, tiles, { ...plan, radius });
  const cooked = await createReliefLodAsset(fineReliefSourceSnapshot(real), { levelIndex: 10 });
  const asset = await decodeReliefLodAsset(cooked.bytes, cooked);
  for (const parent of [{ ...base }, Object.freeze({ ...base }), new Proxy(base, {})]) {
    const canonical = createFineRelief(parent, tiles, { ...plan, radius });
    await assert.rejects(createFineReliefRenderLod(canonical, asset), /Owned decoded global parent/);
  }
});
