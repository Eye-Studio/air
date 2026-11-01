import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createPlanetMeshAggregateResource } from '../rhi/planet-mesh-aggregate-resource.mjs';
import { createPlanetMeshRayScene } from '../engine/terrain/planet-mesh-ray-scene.mjs';

function gpu() {
  const buffers = [], writes = [], copies = [], fences = [];
  const device = { limits: { maxBufferSize: 128 * 1024 * 1024, maxStorageBufferBindingSize: 128 * 1024 * 1024 },
    createBuffer(d) { const b = { ...d, memory: new Uint8Array(Math.min(d.size, 65536)), destroyed: 0,
      destroy() { this.destroyed++; } }; buffers.push(b); return b; },
    createCommandEncoder() { const operations = []; return {
      copyBufferToBuffer(...args) { operations.push(args); }, finish() { return operations; },
    }; },
    queue: {
      writeBuffer(buffer, offset, data) {
        assert.equal(buffer.destroyed, 0);
        const snapshot = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
        writes.push({ buffer, offset, data: snapshot });
        if (offset + snapshot.length <= buffer.memory.length) buffer.memory.set(snapshot, offset);
      },
      submit(batch) { for (const operations of batch) for (const op of operations) {
        const [source, from, target, to, size] = op;
        assert.equal(source.destroyed, 0); assert.equal(target.destroyed, 0);
        copies.push(op); target.memory.set(source.memory.slice(from, from + size), to);
      } },
      onSubmittedWorkDone() { return new Promise((resolve, reject) => fences.push({ resolve, reject })); },
    },
  };
  return { device, buffers, writes, copies, fences };
}
function setup(options = {}) {
  const g = gpu();
  const terrain = { CAPACITY_BYTES: 64, CAPACITY_FLOATS: 16, pack: patch => patch ?? new Float32Array(16),
    packDisabled: () => new Float32Array(16), createUploadState() { return {
      update(patch, origin, revision, write) { write(terrain.pack(patch)); }, stats() { return {}; },
    }; } };
  const scope = { Float32Array, Uint32Array, ArrayBuffer,
    GPUBufferUsage: { STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 },
    window: { EngineTerrainGpuPacket: terrain,
      EngineWaterGpuPacket: { CAPACITY_BYTES: 128, pack: () => new Float32Array(32), packDisabled: () => new Float32Array(32) },
      EngineCharacterRayLod: { MAX_TRIS: 1, FLOATS_PER_TRI: 16 },
      EnginePlanetMeshAggregate: { createResource: createPlanetMeshAggregateResource } } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8'), scope);
  const owner = scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(g.device,
    { maxSpheres: 1, maxBoxes: 1, maxLineLights: 1, ...options });
  return { ...g, owner };
}
function scene() {
  const generation = 'owner-scene';
  return createPlanetMeshRayScene({ generation, radius: 6371000, meshes: [{ generation,
    anchor: { x: 0, y: 0, z: 0 }, positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2]) }] });
}
const camera = { x: 0, y: 0, z: 10 };
function prefix(g, value) {
  const packet = new Float32Array(16).fill(value);
  g.owner.setScene({}, { sphereCount: 0, terrainPatch: packet });
  return new Uint8Array(packet.buffer).slice();
}
async function fences(g) {
  await Promise.resolve(); await Promise.resolve();
  for (const fence of g.fences.splice(0)) fence.resolve();
  await Promise.resolve(); await Promise.resolve();
}
async function close(g) { const done = g.owner.dispose(); await fences(g); await done; }

test('default-off owner keeps ordinary terrain usage and rejects preparation without allocating candidate', () => {
  const g = setup(), initial = g.owner.terrainBuffer, count = g.buffers.length;
  assert.equal(initial.usage, 128 | 8);
  assert.equal(g.owner.writePlanetMeshView(0, camera), 0);
  assert.throws(() => g.owner.preparePlanetMeshScene(scene()), /disabled/);
  assert.equal(g.buffers.length, count);
  g.owner.dispose(); assert.equal(initial.destroyed, 1);
});

test('prepare stays inactive; commit copies latest prefix; rollback returns latest candidate prefix', async () => {
  const g = setup({ planetMeshAggregate: true }), initial = g.owner.terrainBuffer;
  assert.equal(initial.usage, 128 | 8 | 4);
  prefix(g, 1);
  const tx = g.owner.preparePlanetMeshScene(scene());
  assert.equal(g.owner.terrainBuffer, initial); assert.equal(g.copies.length, 0);
  assert.equal(g.owner.writePlanetMeshView(0, camera), 0);
  const latest = prefix(g, 2); tx.commit();
  assert.equal(g.owner.terrainBuffer, tx.buffer);
  assert.deepEqual(tx.buffer.memory.slice(0, 64), latest);
  assert.deepEqual(g.copies[0], [initial, 0, tx.buffer, 0, 64]);
  assert.equal(g.owner.writePlanetMeshView(2, camera), tx.layout.viewOffsets[2]);
  const newer = prefix(g, 3); tx.rollback();
  assert.equal(g.owner.terrainBuffer, initial);
  assert.deepEqual(initial.memory.slice(0, 64), newer);
  assert.deepEqual(g.copies[1], [tx.buffer, 0, initial, 0, 64]);
  assert.equal(g.owner.writePlanetMeshView(0, camera), 0);
  const done = tx.dispose(); assert.equal(tx.buffer.destroyed, 0);
  await fences(g); await done;
  assert.equal(tx.buffer.destroyed, 1); assert.equal(initial.destroyed, 0);
  await close(g);
});

test('committed disposal fences old handle and transaction lock, while active candidate survives', async () => {
  const g = setup({ planetMeshAggregate: true }), initial = g.owner.terrainBuffer;
  const tx = g.owner.preparePlanetMeshScene(scene()); tx.commit();
  const done = tx.dispose();
  assert.equal(initial.destroyed, 0); assert.equal(tx.buffer.destroyed, 0);
  assert.throws(() => g.owner.preparePlanetMeshScene(scene()), /unavailable/);
  await fences(g); await done;
  assert.equal(initial.destroyed, 1); assert.equal(tx.buffer.destroyed, 0);
  assert.throws(() => tx.rollback(), /closed/);
  const next = g.owner.preparePlanetMeshScene(scene());
  const cancelled = next.dispose(); await fences(g); await cancelled;
  assert.equal(next.buffer.destroyed, 1); assert.equal(tx.buffer.destroyed, 0);
  await close(g); assert.equal(tx.buffer.destroyed, 1);
});

test('cancelled uncommitted candidate alone retires, with second transaction blocked until fence', async () => {
  const g = setup({ planetMeshAggregate: true }), initial = g.owner.terrainBuffer;
  const tx = g.owner.preparePlanetMeshScene(scene());
  assert.throws(() => g.owner.preparePlanetMeshScene(scene()), /unavailable/);
  const pending = tx.dispose();
  assert.equal(tx.dispose(), pending);
  assert.throws(() => tx.commit(), /closed/);
  assert.equal(tx.buffer.destroyed, 0);
  await fences(g); await pending;
  assert.equal(tx.buffer.destroyed, 1); assert.equal(initial.destroyed, 0);
  assert.equal(g.copies.length, 0);
  await close(g);
});

test('planet and relief preparations are mutually exclusive in both directions', async () => {
  const g = setup({ planetMeshAggregate: true, globalRelief: true });
  const tx = g.owner.preparePlanetMeshScene(scene());
  assert.throws(() => g.owner.prepareGlobalRelief(null), /unavailable/);
  assert.throws(() => g.owner.uploadGlobalRelief(null), /unavailable/);
  const done = tx.dispose(); await fences(g); await done;
  const packet = new Float32Array(16 + 2160 * 1080);
  packet.set([1, 1, 2160, 1080, 0, 0, 1]);
  const relief = g.owner.prepareGlobalRelief(packet);
  assert.throws(() => g.owner.preparePlanetMeshScene(scene()), /unavailable/);
  relief.dispose(); await close(g);
});

test('renderer close retires pending and active terrain resources and blocks stale publication', async () => {
  for (const commit of [false, true]) {
    const g = setup({ planetMeshAggregate: true }), initial = g.owner.terrainBuffer;
    const tx = g.owner.preparePlanetMeshScene(scene()); if (commit) tx.commit();
    const closed = g.owner.dispose();
    assert.equal(initial.destroyed, 0); assert.equal(tx.buffer.destroyed, 0);
    assert.throws(() => tx.commit(), /closed/);
    assert.throws(() => g.owner.preparePlanetMeshScene(scene()), /unavailable/);
    assert.throws(() => g.owner.writePlanetMeshView(0, camera), /closed/);
    await fences(g); await closed;
    assert.equal(initial.destroyed, 1); assert.equal(tx.buffer.destroyed, 1);
  }
});

test('failed candidate upload cleans allocation, leaves terrain active and does not wedge owner', async () => {
  const g = setup({ planetMeshAggregate: true }), initial = g.owner.terrainBuffer;
  const write = g.device.queue.writeBuffer;
  g.device.queue.writeBuffer = () => { throw Error('injected upload failure'); };
  assert.throws(() => g.owner.preparePlanetMeshScene(scene()), /injected/);
  assert.equal(g.buffers.at(-1).destroyed, 1);
  assert.equal(g.owner.terrainBuffer, initial);
  g.device.queue.writeBuffer = write;
  const tx = g.owner.preparePlanetMeshScene(scene()), done = tx.dispose();
  await fences(g); await done; await close(g);
});

test('replacement rollback restores a live prior aggregate with the latest terrain prefix', async () => {
  const g = setup({ planetMeshAggregate: true });
  const first = g.owner.preparePlanetMeshScene(scene()); first.commit();
  const retired = first.dispose(); await fences(g); await retired;
  prefix(g, 4);
  const next = g.owner.preparePlanetMeshScene(scene());
  const latest = prefix(g, 5); next.commit();
  assert.deepEqual(next.buffer.memory.slice(0, 64), latest);
  const newer = prefix(g, 6); next.rollback();
  assert.equal(g.owner.terrainBuffer, first.buffer);
  assert.deepEqual(first.buffer.memory.slice(0, 64), newer);
  const cancelled = next.dispose(); await fences(g); await cancelled;
  assert.equal(next.buffer.destroyed, 1); assert.equal(first.buffer.destroyed, 0);
  assert.equal(g.owner.writePlanetMeshView(0, camera), first.layout.viewOffsets[0]);
  await close(g);
});

test('transaction fence rejection preserves old handle and lock until an explicit successful retry', async () => {
  const g = setup({ planetMeshAggregate: true }), initial = g.owner.terrainBuffer;
  const tx = g.owner.preparePlanetMeshScene(scene()); tx.commit();
  const pending = tx.dispose(), rejected = assert.rejects(pending, /injected fence failure/);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(g.fences.length, 1);
  g.fences.shift().reject(Error('injected fence failure')); await rejected;
  assert.equal(initial.destroyed, 0); assert.equal(tx.buffer.destroyed, 0);
  assert.throws(() => g.owner.preparePlanetMeshScene(scene()), /unavailable/);
  const retry = tx.dispose(); assert.notEqual(retry, pending);
  await fences(g); await retry;
  assert.equal(initial.destroyed, 1); assert.equal(tx.buffer.destroyed, 0);
  await close(g);
});

function reliefPacket() {
  const packet = new Float32Array(16 + 2160 * 1080);
  packet.set([1, 1, 2160, 1080, 0, 0, 1]);
  return packet;
}
async function activate(g) {
  const tx = g.owner.preparePlanetMeshScene(scene()); tx.commit();
  const done = tx.dispose(); await fences(g); await done;
  return tx;
}

test('successful source upload disables active mesh headers; rejected/failed uploads preserve validity', async () => {
  const g = setup({ planetMeshAggregate: true, globalRelief: true }), active = await activate(g);
  const header = active.layout.viewOffsets[0];
  assert.equal(g.owner.writePlanetMeshView(0, camera), header);
  assert.throws(() => g.owner.uploadGlobalRelief(null), /packet/);
  assert.equal(g.owner.writePlanetMeshView(0, camera), header);
  const originalWrite = g.device.queue.writeBuffer;
  g.device.queue.writeBuffer = () => { throw Error('injected relief upload failure'); };
  assert.throws(() => g.owner.uploadGlobalRelief(reliefPacket()), /injected relief upload failure/);
  g.device.queue.writeBuffer = originalWrite;
  assert.equal(g.owner.writePlanetMeshView(0, camera), header);
  g.owner.uploadGlobalRelief(reliefPacket());
  const writes = g.writes.length;
  assert.equal(g.owner.writePlanetMeshView(0, camera), 0);
  assert.equal(g.owner.writePlanetMeshView(2, camera), 0);
  assert.equal(g.writes.length, writes, 'invalid mesh emits no per-view GPU write');
  assert.equal(g.owner.terrainBuffer, active.buffer);
  assert.equal(active.buffer.destroyed, 0, 'invalidation is not premature resource destruction');
  await close(g);
});

test('source preparation alone preserves headers; commit invalidates and rollback restores prior valid mesh', async () => {
  const g = setup({ planetMeshAggregate: true, globalRelief: true }), active = await activate(g);
  const previousRelief = g.owner.globalReliefBuffer, header = active.layout.viewOffsets[1];
  const tx = g.owner.prepareGlobalRelief(reliefPacket());
  assert.equal(g.owner.globalReliefBuffer, previousRelief);
  assert.equal(g.owner.writePlanetMeshView(1, camera), header);
  tx.commit();
  assert.equal(g.owner.globalReliefBuffer, tx.buffer);
  const count = g.writes.length;
  assert.equal(g.owner.writePlanetMeshView(1, camera), 0); assert.equal(g.writes.length, count);
  tx.rollback();
  assert.equal(g.owner.globalReliefBuffer, previousRelief);
  assert.equal(g.owner.writePlanetMeshView(1, camera), header);
  tx.commit(); assert.equal(g.owner.writePlanetMeshView(1, camera), 0);
  tx.rollback(); assert.equal(g.owner.writePlanetMeshView(1, camera), header);
  tx.dispose();
  assert.equal(tx.buffer.destroyed, 1); assert.equal(active.buffer.destroyed, 0);
  await close(g);
});

test('relief and planet rollback restore previously invalid state rather than resurrecting a stale mesh', async () => {
  const g = setup({ planetMeshAggregate: true, globalRelief: true }), old = await activate(g);
  g.owner.uploadGlobalRelief(reliefPacket());
  assert.equal(g.owner.writePlanetMeshView(0, camera), 0);
  const relief = g.owner.prepareGlobalRelief(reliefPacket());
  relief.commit(); relief.rollback(); relief.dispose();
  assert.equal(g.owner.writePlanetMeshView(0, camera), 0);
  const replacement = g.owner.preparePlanetMeshScene(scene());
  assert.equal(g.owner.writePlanetMeshView(0, camera), 0, 'prepare cannot restore validity');
  replacement.commit();
  assert.equal(g.owner.writePlanetMeshView(0, camera), replacement.layout.viewOffsets[0]);
  replacement.rollback();
  assert.equal(g.owner.terrainBuffer, old.buffer);
  const count = g.writes.length;
  assert.equal(g.owner.writePlanetMeshView(0, camera), 0); assert.equal(g.writes.length, count);
  const done = replacement.dispose(); await fences(g); await done;
  assert.equal(replacement.buffer.destroyed, 1); assert.equal(old.buffer.destroyed, 0);
  await close(g);
});

test('finalized relief publication leaves retained aggregate invalid until an explicit planet commit', async () => {
  const g = setup({ planetMeshAggregate: true, globalRelief: true }), old = await activate(g);
  const relief = g.owner.prepareGlobalRelief(reliefPacket()); relief.commit(); relief.dispose();
  assert.equal(g.owner.writePlanetMeshView(0, camera), 0);
  assert.equal(old.buffer.destroyed, 0);
  const replacement = g.owner.preparePlanetMeshScene(scene()); replacement.commit();
  assert.equal(g.owner.writePlanetMeshView(0, camera), replacement.layout.viewOffsets[0]);
  const done = replacement.dispose();
  assert.equal(old.buffer.destroyed, 0);
  await fences(g); await done; assert.equal(old.buffer.destroyed, 1);
  await close(g);
});
