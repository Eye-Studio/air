import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEngineApis } from '../tools/cook-terrain-patch.mjs';
const { terrain, world } = loadEngineApis();
const base = { lat: 23, lon: 0, halfExtent: 32, spacing: 4, world,
  body: { radius: 6371000, center: { x: 1e12, y: -6371000, z: -1e12 } },
  sampleHeight: (lat, lon) => 100 + lat * 0.3 + lon * 0.2 };

test('async geographic mesh is bit-identical to the synchronous shared algorithm', async () => {
  const sync = terrain.createGeographicPatch(base);
  const async = await terrain.createGeographicPatchAsync({ ...base,
    sampleHeight: async (lat, lon) => base.sampleHeight(lat, lon) });
  for (const section of ['positions', 'normals', 'indices']) {
    assert.deepEqual(Array.from(async.mesh[section]), Array.from(sync.mesh[section]));
  }
  assert.equal(async.descriptor.anchorHeight, sync.descriptor.anchorHeight);
  assert.deepEqual(JSON.parse(JSON.stringify(async.frame)), JSON.parse(JSON.stringify(sync.frame)));
});

test('async errors and cancellation never return a partially constructed patch', async () => {
  await assert.rejects(terrain.createGeographicPatchAsync({ ...base, sampleHeight: async () => null }), /missing height/);
  const controller = new AbortController(); let calls = 0;
  await assert.rejects(terrain.createGeographicPatchAsync({ ...base, signal: controller.signal,
    sampleHeight: async () => { calls++; controller.abort(new Error('cancel patch')); return 100; } }), /cancel patch/);
  assert.equal(calls, 1);
  await assert.rejects(terrain.createGeographicPatchAsync({ ...base, signal: controller.signal,
    sampleHeight: async () => { calls++; return 100; } }), /cancel patch/);
  assert.equal(calls, 1);
  assert.throws(() => terrain.createGeographicPatch({ ...base, sampleHeight: async () => 100 }), /missing height/);
});

test('async builder yields bounded sample batches to host scheduling', async () => {
  let yields = 0;
  const patch = await terrain.createGeographicPatchAsync({ ...base, halfExtent: 64,
    sampleHeight: async () => 100, yieldControl: async () => { yields++; } });
  assert.ok(yields > 0);
  assert.ok(patch.mesh.vertexCount > 0);
});

test('abort settles stalled sampler and default task yields admit queued UI cancellation', async () => {
  const stalled = new AbortController();
  const pending = terrain.createGeographicPatchAsync({ ...base, signal: stalled.signal,
    sampleHeight: () => new Promise(() => {}) });
  const rejected = assert.rejects(pending, /stalled/);
  stalled.abort(new Error('stalled')); await rejected;
  const ui = new AbortController();
  setTimeout(() => ui.abort(new Error('UI abort')), 0);
  await assert.rejects(terrain.createGeographicPatchAsync({ ...base, signal: ui.signal,
    sampleHeight: async () => 100 }), /UI abort/);
});
