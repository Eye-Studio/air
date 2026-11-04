import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';

// Same actual-owner VM and geographic fixture as global-relief-transaction.test.mjs.
function setup() {
  const writes = [], allocations = [];
  let failAt = Infinity, attempts = 0, observe = () => {};
  const scope = { window: {
    EngineTerrainGpuPacket: { CAPACITY_BYTES: 64, pack() {},
      packDisabled: () => new Float32Array(16), createUploadState: () => ({}) },
    EngineWaterGpuPacket: { CAPACITY_BYTES: 128, pack() {}, packDisabled: () => new Float32Array(32) },
  }, Float32Array, GPUBufferUsage: { STORAGE: 1, COPY_DST: 2 } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8'), scope);
  const device = { createBuffer(options) {
    const buffer = { ...options, destroyed: 0, destroy() { this.destroyed++; } };
    allocations.push(buffer); return buffer;
  }, queue: { writeBuffer(buffer, offset, data) {
    observe();
    if (++attempts === failAt) throw Error('injected write failure');
    writes.push({ buffer, offset, data: data.slice() });
  } } };
  const owner = scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,
    { maxSpheres: 1, globalRelief: true });
  const packet = decodeGlobalRelief(readFileSync(new URL(
    '../assets/world/terrain/global/relief-10min.airdem', import.meta.url))).gpuPacket(6371000);
  return { owner, packet, writes, allocations,
    failAfter(n) { failAt = attempts + n; }, observe(fn) { observe = fn; } };
}

function dualPoint(packet) {
  function point(origin) {
    const bytes = new Uint8Array(100), view = new DataView(bytes.buffer);
    for (let i = 0; i < 25; i++) view.setFloat32(i * 4, 100 + i, true);
    const field = createPointHeightField(bytes, { width: 5, height: 5, origin,
      step: [1 / 2400, -1 / 3600], grid: 'PixelIsPoint', dataType: 'float32-le',
      horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 1 });
    return createPointRelief({ coverage: 'global', verticalCrs: 3855,
      sampleHeight: () => 100, gpuPacket: () => packet.slice() }, field, { radius: 6371000 });
  }
  return composePointReliefCamera(point([37.5, 55.8]), point([9.5, 46.5]), { radius: 6371000 });
}

function newer(owner, previous, usable) {
  const state = owner.getGlobalReliefState();
  assert.ok(Object.isFrozen(state));
  assert.ok(state.revision > previous.revision);
  assert.equal(state.usable, usable);
  assert.equal(state.gpuValidated, false);
  return state;
}

test('initial identity, live write invalidation, failed write and recovery', () => {
  const f = setup(), { owner, packet } = f, initial = owner.getGlobalReliefState();
  assert.equal(initial.usable, false); assert.equal(initial.enabled, false);
  assert.equal(initial.version, 0); assert.equal(owner.getGlobalReliefState(), initial);
  owner.uploadGlobalRelief(packet);
  const good = newer(owner, initial, true);
  assert.equal(good.version, packet[0]); assert.equal(good.enabled, true);
  const invalid = packet.slice(); invalid[6] = NaN;
  assert.throws(() => owner.uploadGlobalRelief(invalid), /GPU packet/);
  assert.equal(owner.getGlobalReliefState(), good);
  f.observe(() => { assert.equal(owner.getGlobalReliefState().usable, false); });
  f.failAfter(1);
  assert.throws(() => owner.uploadGlobalRelief(packet), /write failure/);
  const failed = newer(owner, good, false);
  assert.equal(failed.reason, 'write-failed');
  owner.uploadGlobalRelief(packet); newer(owner, failed, true);
  owner.dispose();
});

test('point second-write failure retries both headers; validation and static updates preserve identity', () => {
  const f = setup(), { owner } = f, dual = dualPoint(f.packet);
  owner.uploadGlobalRelief(dual.gpuPacket(6371000));
  const good = owner.getGlobalReliefState();
  const frames = dual.pointFrames({ bodyCenter: [0, 0, 0], renderOrigin: [1000, 2000, 3000] });
  const bad = frames.slice(); bad[39] += 1;
  assert.throws(() => owner.updateGlobalReliefPointFrame(bad), /point frame/);
  assert.equal(owner.getGlobalReliefState(), good);
  f.observe(() => assert.equal(owner.getGlobalReliefState().usable, false));
  const before = f.writes.length;
  f.failAfter(2);
  assert.throws(() => owner.updateGlobalReliefPointFrame(frames), /write failure/);
  const failed = newer(owner, good, false);
  assert.equal(f.writes.length, before + 1);
  assert.equal(owner.updateGlobalReliefPointFrame(frames), true);
  const recovered = newer(owner, failed, true);
  assert.equal(f.writes.length, before + 3);
  assert.equal(f.writes.at(-2).offset, f.writes[before].offset);
  assert.equal(owner.updateGlobalReliefPointFrame(frames), false);
  assert.equal(owner.getGlobalReliefState(), recovered);
  owner.dispose();
});

test('preparation is invisible; commit and rollback publish fresh matching metadata and buffers', () => {
  const f = setup(), { owner, packet } = f;
  owner.uploadGlobalRelief(packet);
  const oldBuffer = owner.globalReliefBuffer, good = owner.getGlobalReliefState();
  const tx = owner.prepareGlobalRelief(dualPoint(packet).gpuPacket(6371000));
  assert.equal(owner.getGlobalReliefState(), good);
  assert.equal(owner.globalReliefBuffer, oldBuffer);
  tx.commit(); const committed = newer(owner, good, true);
  assert.equal(committed.version, 4); assert.equal(owner.globalReliefBuffer, tx.buffer);
  tx.rollback(); const rolled = newer(owner, committed, true);
  assert.equal(rolled.version, packet[0]); assert.equal(owner.globalReliefBuffer, oldBuffer);
  tx.dispose(); assert.equal(owner.getGlobalReliefState(), rolled);
  assert.equal(owner.updateGlobalReliefPointFrame(null), false);
  f.failAfter(1);
  assert.throws(() => owner.prepareGlobalRelief(packet), /write failure/);
  assert.equal(owner.getGlobalReliefState(), rolled);
  owner.dispose();
});

test('rollback preserves unusable source without restoring revision identity', () => {
  const f = setup(), { owner, packet } = f;
  f.failAfter(1); assert.throws(() => owner.uploadGlobalRelief(packet), /write failure/);
  const failed = owner.getGlobalReliefState(), oldBuffer = owner.globalReliefBuffer;
  const tx = owner.prepareGlobalRelief(packet);
  assert.equal(owner.getGlobalReliefState(), failed);
  tx.commit(); const committed = newer(owner, failed, true);
  tx.rollback(); const rolled = newer(owner, committed, false);
  assert.equal(rolled.reason, failed.reason); assert.equal(rolled.version, failed.version);
  assert.equal(owner.globalReliefBuffer, oldBuffer);
  tx.dispose(); owner.dispose();
});

test('point-only writes cannot repair a failed full payload upload', () => {
  const f = setup(), { owner } = f, dual = dualPoint(f.packet);
  const packet = dual.gpuPacket(6371000);
  owner.uploadGlobalRelief(packet);
  f.failAfter(1); assert.throws(() => owner.uploadGlobalRelief(packet), /write failure/);
  const failed = owner.getGlobalReliefState();
  const frames = dual.pointFrames({ bodyCenter: [0, 0, 0], renderOrigin: [1000, 2000, 3000] });
  assert.equal(owner.updateGlobalReliefPointFrame(frames), true);
  newer(owner, failed, false);
  owner.uploadGlobalRelief(packet);
  assert.equal(owner.getGlobalReliefState().usable, true);
  owner.dispose();
});

test('retirement invalidates before resource destruction and closes pending transactions', () => {
  const f = setup(), { owner, packet } = f;
  owner.uploadGlobalRelief(packet);
  const tx = owner.prepareGlobalRelief(packet); tx.commit(); tx.dispose();
  const good = owner.getGlobalReliefState(), pending = owner.prepareGlobalRelief(packet);
  for (const buffer of f.allocations) buffer.destroy = () => {
    assert.equal(owner.getGlobalReliefState().usable, false);
    assert.equal(owner.getGlobalReliefState().reason, 'disposed');
  };
  owner.dispose(); newer(owner, good, false);
  assert.throws(() => pending.commit(), /closed/);
  assert.throws(() => owner.uploadGlobalRelief(packet), /unavailable/);
});
