import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const waterSource = source('../engine/water/gpu-packet.js');
const sceneSource = source('../rhi/webgpu-scene-buffers.js');
const origin = { x: 6371001, y: 2, z: 3 };
const body = () => ({
  mode: 'surface-waves', baseLevel: 0, lakeRadius: 100,
  transform: {
    origin: { x: 6371000, y: 0, z: 0 },
    east: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, south: { x: 0, y: 0, z: 1 },
  },
  medium: { ior: 1.333, absorptionPerMeter: [0.1, 0.03, 0.01] },
});

function fixture() {
  const scope = vm.createContext({ window: {}, Float32Array, GPUBufferUsage: { STORAGE: 1, COPY_DST: 2 } });
  vm.runInContext(waterSource, scope);
  const packet = scope.window.EngineWaterGpuPacket;
  const packs = [], writes = [];
  let disabledPacks = 0, failNextWaterWrite = false;
  scope.window.EngineWaterGpuPacket = {
    ...packet,
    packDisabled() { disabledPacks++; return packet.packDisabled(); },
    pack(bodies, renderOrigin) {
      packs.push({ bodies, renderOrigin });
      return packet.pack(bodies, renderOrigin);
    },
  };
  scope.window.EngineTerrainGpuPacket = {
    CAPACITY_BYTES: 128, pack() {}, packDisabled: () => new Float32Array(32),
    createUploadState: () => ({ update() {} }),
  };
  scope.window.EngineCharacterRayLod = { MAX_TRIS: 1, FLOATS_PER_TRI: 16 };
  vm.runInContext(sceneSource, scope);
  const device = {
    createBuffer: options => ({ ...options, destroy() {} }),
    queue: {
      writeBuffer(buffer, offset, data) {
        if (buffer.label !== 'water-surface') return;
        if (failNextWaterWrite) {
          failNextWaterWrite = false;
          throw new Error('water write failed');
        }
        writes.push({ buffer, offset, data: data.slice() });
      },
    },
  };
  const buffers = scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, { maxSpheres: 1 });
  return {
    packet, packs, writes, buffers,
    get disabledPacks() { return disabledPacks; },
    failWrite() { failNextWaterWrite = true; },
    update(waterBodies, renderOrigin = origin) {
      buffers.setScene({}, { sphereCount: 0, waterBodies, renderOrigin });
    },
  };
}

test('initialized disabled water survives repeated null, missing and empty scenes without packing or writes', () => {
  const f = fixture();
  assert.equal(f.writes.length, 1);
  assert.deepEqual(f.writes[0].data, f.packet.packDisabled());
  assert.equal(f.writes[0].buffer, f.buffers.waterBuffer);
  assert.equal(f.writes[0].offset, 0);
  for (let i = 0; i < 240; i++) {
    f.update(undefined);
    f.update(null);
    f.update([], { x: i, y: 0, z: 0 });
  }
  assert.equal(f.packs.length, 0);
  assert.equal(f.disabledPacks, 1);
  assert.equal(f.writes.length, 1);
});

test('active removal clears exactly once and reactivation uploads again', () => {
  const f = fixture(), bodies = [body()];
  f.update(bodies);
  assert.deepEqual(f.writes.at(-1).data, f.packet.pack(bodies, origin));
  f.update([]);
  assert.equal(f.writes.length, 3);
  assert.deepEqual(f.writes.at(-1).data, f.packet.packDisabled());
  for (const absent of [undefined, null, [], []]) f.update(absent);
  assert.equal(f.writes.length, 3);
  f.update(bodies);
  assert.equal(f.writes.length, 4);
  assert.deepEqual(f.writes.at(-1).data, f.packet.pack(bodies, origin));
  f.update(null);
  f.update(null);
  assert.equal(f.writes.length, 5);
  assert.equal(f.packs.length, 2);
  assert.equal(f.disabledPacks, 1);
});

test('every present packet updates, including identical, mutated, rebased and disabled-but-present descriptors', () => {
  const f = fixture(), bodies = [body()];
  f.update(bodies);
  f.update(bodies);
  bodies[0].baseLevel = 2;
  f.update(bodies);
  const moved = { ...origin, x: origin.x + 5 };
  f.update(bodies, moved);
  bodies[0].enabled = false;
  f.update(bodies, moved);
  f.update(bodies, moved);
  assert.equal(f.packs.length, 6);
  assert.equal(f.writes.length, 7);
  assert.equal(f.packs.at(-1).bodies, bodies);
  assert.equal(f.packs.at(-1).renderOrigin, moved);
  assert.deepEqual(f.writes.at(-1).data, f.packet.pack(bodies, moved));
  f.update([]);
  assert.equal(f.writes.length, 8);
  assert.deepEqual(f.writes.at(-1).data, f.packet.packDisabled());
});

test('failed removal clear retries before marking water absent', () => {
  const f = fixture();
  f.update([body()]);
  f.failWrite();
  assert.throws(() => f.update([]), /water write failed/);
  assert.equal(f.writes.length, 2);
  f.update(null);
  f.update([]);
  assert.equal(f.writes.length, 3);
  assert.deepEqual(f.writes.at(-1).data, f.packet.packDisabled());
});

test('failed activation does not invalidate the initialized disabled state and can retry', () => {
  const f = fixture(), bodies = [body()];
  f.failWrite();
  assert.throws(() => f.update(bodies), /water write failed/);
  f.update([]);
  assert.equal(f.writes.length, 1);
  f.update(bodies);
  assert.equal(f.writes.length, 2);
  assert.equal(f.packs.length, 2);
});

test('malformed non-array values still reach producer validation rather than the absence fast path', () => {
  const f = fixture();
  for (const invalid of [{ length: 0 }, '', false, 0]) {
    assert.throws(() => f.update(invalid), /waterBodies must be an Array/);
  }
  assert.equal(f.packs.length, 4);
  assert.equal(f.writes.length, 1);
});

test('absence state belongs to each scene-buffer owner', () => {
  const a = fixture(), b = fixture();
  a.update([body()]);
  b.update([]);
  assert.equal(b.writes.length, 1);
  a.update([]);
  assert.equal(a.writes.length, 3);
  assert.equal(b.writes.length, 1);
});
