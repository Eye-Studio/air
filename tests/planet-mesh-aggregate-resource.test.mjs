import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetMeshAggregateResource as create } from '../rhi/planet-mesh-aggregate-resource.mjs';
import { createPlanetMeshRayScene } from '../engine/terrain/planet-mesh-ray-scene.mjs';

function scene() {
  const generation = 'resource-test';
  return createPlanetMeshRayScene({ generation, radius: 6371000, meshes: [{ generation,
    anchor: { x: 0, y: 0, z: 0 }, positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2]) }] });
}
function gpu() {
  const buffers = [], writes = [], commands = [], fences = [];
  const device = { limits: { maxBufferSize: 1e7, maxStorageBufferBindingSize: 1e7 },
    createBuffer(d) { const b = { ...d, destroyed: 0, destroy() { this.destroyed++; } }; buffers.push(b); return b; },
    createCommandEncoder() { const copies = []; return {
      copyBufferToBuffer(...args) { copies.push(args); }, finish() { return copies; },
    }; },
    queue: {
      writeBuffer(buffer, offset, data) { writes.push({ buffer, offset, data: data.slice() }); },
      submit(batch) { commands.push(...batch); },
      onSubmittedWorkDone() { return new Promise((resolve, reject) => fences.push({ resolve, reject })); },
    },
  };
  return { device, buffers, writes, commands, fences };
}
async function retire(resource, g) {
  const pending = resource.dispose(); await Promise.resolve();
  g.fences.at(-1).resolve(); await pending;
}
const camera = { x: .125, y: .25, z: 10 };

test('device limits, source payload and generation fail before allocation', () => {
  for (const limit of ['maxBufferSize', 'maxStorageBufferBindingSize']) {
    const g = gpu(); g.device.limits[limit] = 64;
    assert.throws(() => create(g.device, scene(), { terrainFloats: 16, generation: 1 }), /budget/);
    assert.equal(g.buffers.length, 0);
  }
  for (const patch of [{ generation: 0 }, { generation: 2 ** 24 }, { generation: .5 },
    { terrainFloats: 0 }, { viewSlots: 4 }]) {
    const g = gpu();
    assert.throws(() => create(g.device, scene(), { terrainFloats: 16, generation: 1, ...patch }));
    assert.equal(g.buffers.length, 0);
  }
  for (const patch of [{ data: new Float64Array(24) }, { data: new Float32Array([NaN]) }, { frame: null }]) {
    const g = gpu(); assert.throws(() => create(g.device, { ...scene(), ...patch }, { terrainFloats: 16, generation: 1 }));
    assert.equal(g.buffers.length, 0);
  }
});

test('single immutable geometry upload and three disjoint owned view writes', async () => {
  const g = gpu(), s = scene(), original = s.data.slice();
  const resource = create(g.device, s, { terrainFloats: 16, generation: 7 });
  assert.equal(g.buffers.length, 1);
  assert.equal(resource.buffer.usage, 128 | 8 | 4);
  assert.equal(resource.buffer.size, resource.layout.totalBytes);
  assert.equal(g.writes.length, 1);
  assert.equal(g.writes[0].offset, resource.layout.geometryBase * 4);
  assert.deepEqual(g.writes[0].data, original);
  for (let slot = 0; slot < 3; slot++) {
    const offset = resource.writeView(slot, { ...camera, x: slot });
    assert.equal(offset, resource.layout.viewOffsets[slot]);
    const write = g.writes[slot + 1];
    assert.equal(write.offset, offset * 4);
    assert.equal(write.data.byteLength, resource.layout.viewRegionFloats * 4);
    assert.equal(write.data[2], 7); assert.equal(write.data[9], slot);
    assert.ok(write.offset >= resource.layout.terrainFloats * 4);
    assert.ok(write.offset + write.data.byteLength <= resource.layout.geometryBase * 4);
  }
  assert.equal(g.writes.length, 4, 'geometry is not reuploaded per view');
  assert.deepEqual(s.data, original);
  assert.notEqual(g.writes[1].data.buffer, g.writes[2].data.buffer);
  await retire(resource, g);
});

test('stale frames and invalid slots perform no GPU writes; documents current CPU ordering', async () => {
  const g = gpu(), original = scene(); let calls = 0, stale = false;
  const fake = { ...original, frame(...args) { calls++; const frame = original.frame(...args);
    return stale ? { ...frame, generation: 'stale' } : frame; } };
  const resource = create(g.device, fake, { terrainFloats: 16, generation: 1 });
  stale = true;
  assert.throws(() => resource.writeView(0, camera), /stale source generation/);
  assert.equal(g.writes.length, 1);
  stale = false; const before = calls;
  assert.throws(() => resource.writeView(3, camera), /view slot/);
  assert.equal(g.writes.length, 1);
  assert.equal(calls, before + 1, 'current owner computes CPU frame before rejecting invalid slot');
  await retire(resource, g);
});

test('prefix copy validates COPY_SRC, byte capacity and nonaliasing, and submits exact terrain bytes', async () => {
  const g = gpu(), resource = create(g.device, scene(), { terrainFloats: 16, generation: 1 });
  for (const source of [null, resource.buffer, { size: 60, usage: 4 }, { size: 64, usage: 8 }]) {
    assert.throws(() => resource.copyTerrainPrefix(source), /prefix copy source/);
  }
  assert.equal(g.commands.length, 0);
  const source = g.device.createBuffer({ size: 128, usage: 4 });
  resource.copyTerrainPrefix(source);
  assert.deepEqual(g.commands, [[[source, 0, resource.buffer, 0, 64]]]);
  await retire(resource, g);
});

test('initial upload failure cleans allocation and later view-write failure stays explicitly owned', async () => {
  const g = gpu();
  g.device.queue.writeBuffer = () => { throw Error('injected geometry write'); };
  assert.throws(() => create(g.device, scene(), { terrainFloats: 16, generation: 1 }), /injected/);
  assert.equal(g.buffers.length, 1); assert.equal(g.buffers[0].destroyed, 1);
  const h = gpu(), resource = create(h.device, scene(), { terrainFloats: 16, generation: 1 });
  h.device.queue.writeBuffer = () => { throw Error('injected view write'); };
  assert.throws(() => resource.writeView(0, camera), /injected view write/);
  assert.equal(resource.buffer.destroyed, 0);
  await retire(resource, h);
  assert.equal(resource.buffer.destroyed, 1);
});

test('dispose closes immediately, fences destruction, is idempotent and retries rejected fences', async () => {
  const g = gpu(), resource = create(g.device, scene(), { terrainFloats: 16, generation: 1 });
  const first = resource.dispose(); assert.equal(resource.dispose(), first);
  assert.throws(() => resource.writeView(0, camera), /closed/);
  assert.throws(() => resource.copyTerrainPrefix({ size: 64, usage: 4 }), /closed/);
  assert.equal(resource.buffer.destroyed, 0);
  const rejected = assert.rejects(first, /fence rejected/);
  await Promise.resolve(); assert.equal(g.fences.length, 1);
  g.fences[0].reject(Error('fence rejected')); await rejected;
  assert.equal(resource.buffer.destroyed, 0);
  const retry = resource.dispose(); assert.notEqual(retry, first);
  await Promise.resolve(); assert.equal(g.fences.length, 2);
  g.fences[1].resolve(); await retry;
  assert.equal(resource.buffer.destroyed, 1);
  await resource.dispose(); assert.equal(resource.buffer.destroyed, 1);
});
