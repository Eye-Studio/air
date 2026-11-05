import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainMeshResidency } from '../rhi/terrain-mesh-residency.mjs';

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const packed = () => ({ positions: new Float32Array([0, 0, -2, 1, 0, -2, 0, 1, -2]),
  indices: new Uint32Array([0, 1, 2]), errorMeters: .01, sourceErrorMeters: .01,
  quantizationErrorMeters: 0, constructionErrorMeters: 0, linearErrorScale: 1 });
const key = (source = {}, revision = 0, lod = 0, renderOrigin = [6371000, 0, 0]) => ({ source, revision, lod, renderOrigin });
function fixture(maxBytes = 192) {
  const writes = [], destroyed = [];
  const owner = createTerrainMeshResidency({ maxBytes,
    allocate(packet) { const resource = { id: writes.length }; writes.push({ resource, data: packet.data.slice() }); return resource; },
    destroy(resource) { destroyed.push(resource); } });
  return { owner, writes, destroyed };
}
function publish(owner, descriptor, mesh = packed()) { const tx = owner.prepare(descriptor, mesh); tx.commit(); tx.dispose(); return tx; }

test('preparation does not publish; camera-independent cache avoids allocation/upload', async () => {
  const { owner, writes, destroyed } = fixture(), descriptor = key();
  const tx = owner.prepare(descriptor, packed());
  assert.equal(owner.acquire(), null);
  tx.commit(); tx.dispose();
  const lease = owner.acquire();
  assert.equal(lease.resource, writes[0].resource);
  descriptor.renderOrigin[0] = 0;
  assert.equal(lease.metadata.renderOrigin[0], 6371000);
  const cached = publish(owner, { ...descriptor, renderOrigin: [6371000, 0, 0] });
  assert.equal(cached.reused, true);
  assert.equal(writes.length, 1);
  assert.equal(owner.stats().cacheHits, 1);
  owner.dispose(); assert.equal(destroyed.length, 0);
  lease.release(Promise.resolve()); await owner.whenIdle();
  assert.equal(destroyed.length, 1);
  assert.equal(owner.stats().bytes, 0);
});

test('source/revision/LOD/origin changes allocate and retire only after frame completion', async () => {
  const { owner, writes, destroyed } = fixture(), source = {}, initial = key(source);
  publish(owner, initial);
  const lease = owner.acquire(), fence = deferred();
  lease.release(fence.promise);
  publish(owner, key(source, 1));
  assert.equal(destroyed.length, 0);
  assert.equal(owner.stats().bytes, 96);
  fence.resolve(); await owner.whenIdle();
  assert.equal(destroyed[0], writes[0].resource);
  publish(owner, key(source, 1, 1));
  publish(owner, key(source, 1, 1, [6371001, 0, 0]));
  publish(owner, key({}, 1, 1, [6371001, 0, 0]));
  assert.equal(writes.length, 5);
  owner.dispose(); await owner.whenIdle();
  assert.equal(destroyed.length, 5);
});

test('rollback preserves old mesh and retains any candidate used by a submitted frame', async () => {
  const { owner, destroyed } = fixture(), old = publish(owner, key());
  const tx = owner.prepare(key(), packed());
  assert.throws(() => owner.prepare(key(), packed()), /previous/);
  tx.commit(); const lease = owner.acquire(), fence = deferred();
  tx.rollback(); tx.dispose(); tx.dispose();
  const restored = owner.acquire();
  assert.equal(restored.resource, old.resource);
  assert.equal(destroyed.length, 0);
  lease.release(fence.promise); restored.release(Promise.resolve());
  fence.resolve(); await owner.whenIdle();
  assert.deepEqual(destroyed, [tx.resource]);
  assert.throws(() => tx.commit(), /closed/);
  owner.dispose(); await owner.whenIdle();
});

test('budget counts active and leased retired meshes; failed prepare keeps current', async () => {
  const { owner, writes } = fixture(96), first = publish(owner, key());
  const lease = owner.acquire(), fence = deferred(); lease.release(fence.promise);
  publish(owner, key());
  assert.throws(() => owner.prepare(key(), packed()));
  assert.equal(writes.length, 2);
  fence.resolve(); await owner.whenIdle();
  publish(owner, key());
  assert.equal(writes.length, 3);
  assert.notEqual(first.resource, writes[2].resource);
  owner.dispose(); await owner.whenIdle();
});

test('uncommitted candidate disposal and owner disposal are idempotent', async () => {
  const { owner, destroyed } = fixture(); publish(owner, key());
  const tx = owner.prepare(key(), packed()); tx.dispose(); tx.dispose();
  assert.equal(destroyed.length, 1);
  owner.prepare(key(), packed()); owner.dispose(); owner.dispose();
  await owner.whenIdle(); assert.equal(destroyed.length, 3);
  assert.throws(() => owner.acquire(), /disposed/);
  assert.throws(() => owner.prepare(key(), packed()), /disposed/);
});

test('unreleased leases and failed fences are visible and never freed early', async () => {
  const { owner, destroyed } = fixture(); publish(owner, key());
  const lease = owner.acquire(); owner.dispose();
  await assert.rejects(owner.whenIdle(), /unreleased/);
  assert.throws(() => lease.release(), /completion promise/);
  lease.release(Promise.reject(Error('device lost')));
  await assert.rejects(owner.whenIdle(), /retirement failed/);
  assert.equal(destroyed.length, 0);
  assert.equal(owner.stats().failures, 1);
  assert.equal(owner.stats().bytes, 48);
});

test('bad identity or allocation failure cannot replace the active mesh', async () => {
  let fail = false;
  const resource = {};
  const owner = createTerrainMeshResidency({ maxBytes: 192,
    allocate() { if (fail) throw Error('upload failed'); return resource; }, destroy() {} });
  publish(owner, key()); fail = true;
  assert.throws(() => owner.prepare(key(), packed()), /upload failed/);
  assert.equal(owner.stats().allocations, 1);
  for (const descriptor of [null, key(null), key({}, -1), key({}, 0, NaN), key({}, 0, 0, [NaN, 0, 0])]) {
    assert.throws(() => owner.prepare(descriptor, packed()));
  }
  const lease = owner.acquire(); assert.equal(lease.resource, resource);
  lease.release(Promise.resolve()); owner.dispose(); await owner.whenIdle();
});

test('resource callback reentry is rejected and destroy failure remains accounted', async () => {
  let owner;
  owner = createTerrainMeshResidency({ maxBytes: 96,
    allocate() {
      assert.throws(() => owner.dispose(), /reentry/);
      assert.throws(() => owner.prepare(key(), packed()), /reentry/);
      return {};
    }, destroy() { throw Error('destroy failed'); } });
  publish(owner, key()); owner.dispose();
  await assert.rejects(owner.whenIdle(), /retirement failed/);
  assert.equal(owner.stats().bytes, 48);
  assert.equal(owner.stats().destructions, 0);
  assert.equal(owner.stats().failures, 1);
});

test('duplicate live adapter handles cannot destroy or replace the current resource', async () => {
  const resource = {}, destroyed = [];
  const owner = createTerrainMeshResidency({ maxBytes: 96, allocate: () => resource,
    destroy: value => { destroyed.push(value); } });
  publish(owner, key());
  assert.throws(() => owner.prepare(key(), packed()), /already-owned/);
  assert.equal(owner.stats().allocations, 1);
  assert.equal(owner.stats().bytes, 48);
  assert.equal(destroyed.length, 0);
  const lease = owner.acquire(); assert.equal(lease.resource, resource);
  lease.release(Promise.resolve()); owner.dispose(); await owner.whenIdle();
  assert.deepEqual(destroyed, [resource]);
});

test('asynchronous destroy is rejected, consumed and keeps resource bytes quarantined', async () => {
  for (const destroy of [() => Promise.resolve(), () => Promise.reject(Error('late destroy failure'))]) {
    const owner = createTerrainMeshResidency({ maxBytes: 96, allocate: () => ({}), destroy });
    publish(owner, key()); owner.dispose();
    await assert.rejects(owner.whenIdle(), /retirement failed/);
    assert.equal(owner.stats().bytes, 48);
    assert.equal(owner.stats().destructions, 0);
    assert.equal(owner.stats().failures, 1);
  }
});
