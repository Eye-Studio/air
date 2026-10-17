import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {appendFlowWaterPacket, FLOW_WATER_CAPACITY_BYTES} from '../engine/water/flow-water-packet.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const body = enabled => {const p = new Float32Array(32); p[0] = 1; p[1] = enabled ? 1 : 0; return p;};
const field = () => ({minX: 0, minZ: 0, snapshot: {width: 2, height: 2, spacing: 1,
  bed: [0,0,0,0], depth: [1,1,1,1], momentumX: [0,0,0,0], momentumZ: [0,0,0,0]}});

function harness({api = true, limit = 128 * 1024 * 1024} = {}) {
  const allocations = [], writes = [];
  const window = {
    EngineCharacterRayLod: {MAX_TRIS: 1, FLOATS_PER_TRI: 16},
    EngineTerrainGpuPacket: {CAPACITY_BYTES: 128, packDisabled: () => new Float32Array(32),
      pack: () => new Float32Array(32), createUploadState: () => ({update() {}, stats() {}})},
    EngineWaterGpuPacket: {CAPACITY_BYTES: 128, packDisabled: () => body(false), pack: bodies => body(bodies.length > 0)},
    ...(api ? {EngineWaterFlowPacket: {CAPACITY_BYTES: FLOW_WATER_CAPACITY_BYTES, append: appendFlowWaterPacket}} : {}),
  };
  vm.runInNewContext(read('rhi/webgpu-scene-buffers.js'), {window, Float32Array, Uint32Array,
    GPUBufferUsage: {STORAGE: 1, COPY_DST: 2}});
  const device = {limits: {maxStorageBufferBindingSize: limit},
    createBuffer(d) {const b = {...d, destroy() {this.destroyed = true;}}; allocations.push(b); return b;},
    queue: {writeBuffer(buffer, offset, data) {
      assert.ok(offset + data.byteLength <= buffer.size, 'no out-of-capacity GPU writes');
      writes.push({buffer, offset, data: data.slice()});
    }},
  };
  return {window, allocations, writes, create: options => window.EngineWebGPUSceneBuffers
    .createWebGPUSceneBuffers(device, {maxSpheres: 1, ...options})};
}

test('legacy scenes keep 128-byte storage and reject flow before frame mutation/uploads', () => {
  const h = harness(), buffers = h.create();
  assert.equal(buffers.waterBuffer.size, 128);
  h.writes.length = 0;
  const frame = {unchanged: true};
  assert.throws(() => buffers.setScene(frame, {sphereCount: 0, waterBodies: [{}], waterFlowSurface: field()}), /recreate RHI/);
  assert.deepEqual(frame, {unchanged: true});
  assert.equal(h.writes.length, 0);
});

test('opt-in evolving flow uses the shared complete packet and a stable bounded handle', () => {
  const h = harness(), buffers = h.create({waterFlow: true}), handle = buffers.waterBuffer;
  assert.equal(handle.size, FLOW_WATER_CAPACITY_BYTES);
  const flow = field();
  for (const depth of [1, 0.125, 2]) {
    flow.snapshot.depth.fill(depth);
    buffers.setScene({}, {sphereCount: 0, waterBodies: [{}], waterFlowSurface: flow});
    const uploaded = h.writes.findLast(w => w.buffer === handle).data;
    assert.deepEqual(uploaded, appendFlowWaterPacket(body(true), flow));
    assert.equal(uploaded[2], 32);
    assert.equal(uploaded.length, 64);
    assert.equal(buffers.waterBuffer, handle);
  }
  buffers.setScene({}, {sphereCount: 0, waterBodies: [{}]});
  const legacy = h.writes.findLast(w => w.buffer === handle).data;
  assert.equal(legacy.length, 32);
  assert.equal(legacy[2], 0, 'old tail loses authority, even if GPU bytes still exist');
  buffers.dispose();
  assert.equal(handle.destroyed, true);
});

test('malformed flow and unavailable capacity fail before resource creation or writes', () => {
  for (const options of [{api: false}, {limit: 128}]) {
    const h = harness(options);
    assert.throws(() => h.create({waterFlow: true}), /API required|binding capacity/);
    assert.equal(h.allocations.length, 0);
  }
  const h = harness(), buffers = h.create({waterFlow: true});
  h.writes.length = 0;
  const invalid = field(); invalid.snapshot.depth[0] = -1;
  const frame = {};
  assert.throws(() => buffers.setScene(frame, {sphereCount: 0, waterBodies: [{}], waterFlowSurface: invalid}));
  assert.deepEqual(frame, {});
  assert.equal(h.writes.length, 0);
});

test('legacy shader graphs cannot opt into a medium they do not render', () => {
  const source = read('rhi/webgpu.js');
  const begin = source.indexOf("    if (typeof waterFlow !== 'boolean')");
  const end = source.indexOf("    if (typeof initialGlossy", begin);
  assert.ok(begin > 0 && end > begin);
  const guard = new Function('waterFlow', 'surfaceWater', 'window', source.slice(begin, end));
  assert.throws(() => guard(true, true, {}), /loaded shader graph/);
  assert.throws(() => guard(true, false, {}), /requires surface water/);
  guard(false, false, {});
  guard(true, true, {EngineShaderChunks: {webgpuRay: {canRenderWaterFlow: () => true}}});
  assert.match(source, /createWebGPUSceneBuffers\(device, \{ maxSpheres, maxBoxes, maxLineLights, waterFlow \}\)/);
});
