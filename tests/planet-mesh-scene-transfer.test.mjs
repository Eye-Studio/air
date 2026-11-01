import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetMeshRayScene as create, restorePlanetMeshRayScene as restore } from '../engine/terrain/planet-mesh-ray-scene.mjs';

const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
function scene() {
  const generation = 'transfer-synthetic';
  return create({ generation, radius: 6371000, meshes: [0, 1].map(i => ({ generation,
    anchor: { x: 6371000.123456789 + i * 1024, y: -1000.0625, z: 2500000.375 },
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, .25, 1, 1, .5]),
    sourceCoordinates: new Float64Array([0, 0, 1, 0, 0, 1, 1, 1]),
    indices: new Uint32Array([0, 1, 2, 1, 3, 2]) })) });
}

test('real export/structured transfer/restore preserves exact geometry, f64 anchors and frame bytes', () => {
  const original = scene(), exported = original.exportPacket();
  const expected = structuredClone(exported);
  const transferred = structuredClone(exported, { transfer: [exported.data.buffer] });
  assert.equal(exported.data.byteLength, 0);
  const restored = restore(transferred);
  assert.ok(Object.isFrozen(restored));
  assert.equal(restored.generation, original.generation); assert.equal(restored.radius, original.radius);
  assert.equal(restored.chunkCount, 2); assert.deepEqual(bytes(restored.data), bytes(original.data));
  assert.deepEqual(restored.exportPacket(), expected);
  assert.notEqual(expected.chunks[0].anchor.x, Math.fround(expected.chunks[0].anchor.x));
  for (const [camera, center] of [
    [{ x: 6371100.125, y: -1000, z: 2500000 }, undefined],
    [{ x: 1e12 + 6371100.125, y: -1e12 - 1000, z: 1e12 + 2500000 }, { x: 1e12, y: -1e12, z: 1e12 }],
    [{ x: -100, y: 200, z: 6371000 }, undefined],
  ]) {
    const a = original.frame(camera, center), b = restored.frame(camera, center);
    assert.equal(a.nodeCount, b.nodeCount);
    assert.deepEqual(bytes(a.tlas), bytes(b.tlas)); assert.deepEqual(bytes(a.descriptors), bytes(b.descriptors));
  }
});

test('export owns geometry/metadata copies and restore owns private anchor/root metadata', () => {
  const original = scene(), packet = original.exportPacket(), before = structuredClone(packet);
  assert.notEqual(packet.data.buffer, original.data.buffer);
  const restored = restore(packet), camera = { x: 6371100, y: 0, z: 0 }, frame = restored.frame(camera);
  packet.chunks[0].anchor.x = NaN; packet.chunks[0].nodeCount = 1; packet.generation = 'changed';
  assert.deepEqual(restored.frame(camera), frame);
  assert.equal(restored.exportPacket().chunks[0].anchor.x, before.chunks[0].anchor.x);
  const next = original.exportPacket(); next.data.fill(0); next.chunks[0].anchor.x = 0;
  assert.deepEqual(original.exportPacket(), before);
});

test('transfer rejects corrupt escape topology, duplicate leaves, nonenclosing bounds and displaced triangles', () => {
  const good = scene().exportPacket();
  for (const mutate of [
    p => p.data[3] = 2, p => p.data[3] = 3.5, p => p.data[11] = 3,
    p => p.data[7] = -2, p => p.data[15] = p.data[23], p => p.data[15] = 2, p => p.data[15] = .5,
    p => p.data[0] = p.data[4] + 1, p => p.data[0] = .5, p => p.data[8] = .5,
    p => p.data[p.chunks[0].triangleBase] = 100,
    p => p.chunks[0].nodeCount = 2, p => p.chunks[0].nodeCount = 262145,
    p => p.chunks[0].triangleBase++, p => p.chunks[1].triangleBase = p.chunks[0].triangleBase,
    p => p.data = Float32Array.from([...p.data, 0]),
  ]) {
    const packet = structuredClone(good); mutate(packet);
    assert.throws(() => restore(packet), /transfer/);
  }
});

test('budget, generation, chunk schema, nonfinite payload and shared storage fail closed', () => {
  const good = scene().exportPacket();
  assert.deepEqual(restore(good, { maxPacketBytes: good.data.byteLength }).data, good.data);
  for (const maxPacketBytes of [0, -1, .5, Infinity, NaN, good.data.byteLength - 1]) {
    assert.throws(() => restore(good, { maxPacketBytes }));
  }
  for (const mutate of [
    p => p.generation = '', p => p.generation = 'bad\n', p => p.radius = 0, p => p.radius = Infinity,
    p => p.data[0] = NaN, p => p.data[24] = Infinity, p => p.data = new Float64Array(p.data),
    p => p.chunks = [], p => p.chunks = new Array(4097), p => p.chunks = new Array(1),
    p => p.chunks[0].anchor.x = NaN, p => p.chunks[0].anchor.y = '0',
  ]) {
    const packet = structuredClone(good); mutate(packet); assert.throws(() => restore(packet));
  }
  if (typeof SharedArrayBuffer !== 'undefined') {
    const data = new Float32Array(new SharedArrayBuffer(good.data.byteLength)); data.set(good.data);
    assert.throws(() => restore({ ...good, data }), /transfer packet/);
  }
  assert.throws(() => restore({ ...good, data: new Float32Array(2 ** 24) }), /transfer packet/);
});

test('documents transfer ownership: restored public data adopts packet storage rather than copying it', () => {
  const packet = scene().exportPacket(), restored = restore(packet);
  assert.equal(restored.data, packet.data, 'caller must relinquish the transferred mutable geometry storage');
});
