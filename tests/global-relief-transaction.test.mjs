import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';

function setup() {
  const writes = [], allocations = [];
  let failWrite = false;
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
    if (failWrite) throw Error('injected write failure');
    writes.push({ buffer, offset, data });
  } } };
  const owner = scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,
    { maxSpheres: 1, globalRelief: true });
  const packet = decodeGlobalRelief(readFileSync(new URL(
    '../assets/world/terrain/global/relief-10min.airdem', import.meta.url))).gpuPacket(6371000);
  return { owner, packet, allocations, writes, failWrites() { failWrite = true; } };
}

test('prepared relief does not change live storage; commit and rollback preserve both generations', () => {
  const { owner, packet, writes } = setup();
  const previous = owner.globalReliefBuffer;
  owner.uploadGlobalRelief(packet);
  const transaction = owner.prepareGlobalRelief(packet);
  assert.equal(owner.globalReliefBuffer, previous);
  assert.notEqual(transaction.buffer, previous);
  assert.equal(writes.at(-1).buffer, transaction.buffer);
  assert.throws(() => owner.uploadGlobalRelief(packet), /unavailable/);
  assert.throws(() => owner.prepareGlobalRelief(packet), /unavailable/);
  transaction.commit();
  assert.equal(owner.globalReliefBuffer, transaction.buffer);
  assert.equal(previous.destroyed, 0);
  transaction.rollback();
  assert.equal(owner.globalReliefBuffer, previous);
  transaction.dispose(); transaction.dispose();
  assert.equal(transaction.buffer.destroyed, 1);
  assert.equal(previous.destroyed, 0);
  assert.throws(() => transaction.commit(), /closed/);
  owner.uploadGlobalRelief(packet);
  owner.dispose();
});

test('accepted generation retires only old storage; owner teardown settles pending transactions', () => {
  const { owner, packet } = setup();
  const previous = owner.globalReliefBuffer;
  const transaction = owner.prepareGlobalRelief(packet);
  transaction.commit(); transaction.dispose();
  assert.equal(previous.destroyed, 1);
  assert.equal(owner.globalReliefBuffer, transaction.buffer);
  assert.equal(transaction.buffer.destroyed, 0);
  const pending = owner.prepareGlobalRelief(packet);
  owner.dispose();
  assert.equal(pending.buffer.destroyed, 1);
  assert.equal(transaction.buffer.destroyed, 1);
  assert.throws(() => pending.commit(), /closed/);
  assert.throws(() => owner.uploadGlobalRelief(packet), /unavailable/);
});

test('validation precedes allocation and staging write failure leaves live generation untouched', () => {
  const { owner, packet, allocations, failWrites } = setup();
  const previous = owner.globalReliefBuffer, before = allocations.length;
  const invalid = packet.slice(); invalid[6] = NaN;
  assert.throws(() => owner.prepareGlobalRelief(invalid), /GPU packet/);
  assert.equal(allocations.length, before);
  failWrites();
  assert.throws(() => owner.prepareGlobalRelief(packet), /write failure/);
  assert.equal(owner.globalReliefBuffer, previous);
  assert.equal(previous.destroyed, 0);
  assert.equal(allocations.at(-1).destroyed, 1);
  owner.dispose();
});

test('actual RHI transaction switches all view bind groups and restores them on rollback', () => {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const begin = source.indexOf('      prepareGlobalRelief(packet) {');
  const end = source.indexOf('      get characterGpuRefit()', begin);
  assert.ok(begin >= 0 && end > begin);
  const oldBuffer = {}, newBuffer = {}, oldGroups = [{ old: 1 }, { old: 2 }];
  let liveBuffer = oldBuffer, destroyed = 0, idle = true, failBindings = false;
  const scope = { previousGroups: oldGroups, uniformBuffers: [{ eye: 0 }, { eye: 1 }],
    mutableRigidResources() { if (!idle) throw Error('busy'); },
    sceneBuffers: { prepareGlobalRelief() {
      return { buffer: newBuffer, commit() { liveBuffer = newBuffer; },
        rollback() { liveBuffer = oldBuffer; }, dispose() { destroyed++; } };
    } }, proPipelines: { createSceneBindGroup(buffer, reliefBuffer) {
      if (failBindings) throw Error('invalid bindings');
      return { buffer, reliefBuffer };
    } } };
  vm.runInNewContext(`let proSceneBindGroups = previousGroups;
    this.rhi = ({${source.slice(begin, end)}});
    this.groups = () => proSceneBindGroups;`, scope);
  const transaction = scope.rhi.prepareGlobalRelief(new Float32Array());
  assert.equal(scope.groups(), oldGroups);
  idle = false;
  assert.throws(() => transaction.commit(), /busy/);
  idle = true; transaction.commit();
  assert.equal(liveBuffer, newBuffer);
  assert.equal(scope.groups().length, 2);
  assert.ok(scope.groups().every(group => group.reliefBuffer === newBuffer));
  transaction.rollback();
  assert.equal(scope.groups(), oldGroups);
  assert.equal(liveBuffer, oldBuffer);
  transaction.dispose(); transaction.dispose();
  assert.equal(destroyed, 1);
  assert.throws(() => transaction.commit(), /closed/);
  failBindings = true;
  assert.throws(() => scope.rhi.prepareGlobalRelief(new Float32Array()), /invalid bindings/);
  assert.equal(scope.groups(), oldGroups);
  assert.equal(destroyed, 2, 'failed binding construction releases candidate');
});
