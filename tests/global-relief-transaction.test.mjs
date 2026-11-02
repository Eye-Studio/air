import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';

function pointRelief(parentPacket, origin = [37.5, 55.8]) {
  const size = 5, bytes = new Uint8Array(size * size * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < size * size; i++) view.setFloat32(i * 4, 100 + i, true);
  const field = createPointHeightField(bytes, { width: size, height: size, origin,
    step: [1 / 2400, -1 / 3600], grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 1 });
  const parent = { coverage: 'global', verticalCrs: 3855, sampleHeight: () => 100,
    gpuPacket: () => parentPacket.slice() };
  return { field, relief: createPointRelief(parent, field, { radius: 6371000 }) };
}

test('dual-point RHI validates both descriptors, rebases256B and atomically restores frame ownership', () => {
  const { owner, packet, writes, allocations } = setup();
  const a = pointRelief(packet).relief, b = pointRelief(packet, [9.5, 46.5]).relief;
  const dual = composePointReliefCamera(a, b, { radius: 6371000 });
  const candidate = dual.gpuPacket(6371000), d = candidate[15], c = candidate[d + 37];
  for (const [index, value] of [[d + 37, c + 1], [d + 38, 0], [d + 39, .5], [c + 2, 0], [c + 32, 0], [c + 40, 20000]]) {
    const malformed = candidate.slice(), count = allocations.length; malformed[index] = value;
    assert.throws(() => owner.prepareGlobalRelief(malformed), /GPU packet/);
    assert.equal(allocations.length, count);
  }
  owner.uploadGlobalRelief(candidate);
  const frames = dual.pointFrames({ bodyCenter: [0, 0, 0], renderOrigin: [1000, 2000, 3000] });
  const before = writes.length;
  assert.equal(owner.updateGlobalReliefPointFrame(frames), true);
  assert.equal(writes.length, before + 2);
  assert.deepEqual(writes.slice(-2).map(w => [w.offset, w.data.byteLength]), [[(d + 4) * 4, 128], [(c + 4) * 4, 128]]);
  assert.equal(owner.updateGlobalReliefPointFrame(frames), false);
  const bad = frames.slice(); bad[0] += 1; bad[39] += 1;
  assert.throws(() => owner.updateGlobalReliefPointFrame(bad), /point frame/);
  assert.equal(writes.length, before + 2, 'malformed second frame must not partially rebase actor');
  const single = owner.prepareGlobalRelief(a.gpuPacket(6371000)); single.commit(); single.rollback(); single.dispose();
  const moved = frames.slice(); moved[0] += 10; moved[32] += 10;
  assert.equal(owner.updateGlobalReliefPointFrame(moved), true);
  owner.dispose();
});

test('point relief validates before allocation, rebases only128B, and preserves owner through rollback', () => {
  const { owner, packet, writes, allocations } = setup();
  const { field, relief } = pointRelief(packet), candidate = relief.gpuPacket(6371000);
  const d = candidate[15];
  for (const [index, value] of [[15, NaN], [d + 2, 0], [d + 11, 1026], [d + 32, 0],
    [d + 33, 0], [d + 8, 5], [d + 20, 77], [d + 40, 20000]]) {
    const changed = candidate.slice(), before = allocations.length; changed[index] = value;
    assert.throws(() => owner.prepareGlobalRelief(changed), /GPU packet/);
    assert.equal(allocations.length, before);
  }
  const transaction = owner.prepareGlobalRelief(candidate); transaction.commit(); transaction.dispose();
  const frame = field.frame({ radius: 6371000, bodyCenter: [0, 0, 0], renderOrigin: [1000, 2000, 3000] });
  assert.equal(owner.updateGlobalReliefPointFrame(frame), true);
  assert.equal(writes.at(-1).offset, (d + 4) * 4); assert.equal(writes.at(-1).data.byteLength, 128);
  assert.equal(owner.updateGlobalReliefPointFrame(frame), false);
  const poisoned = frame.slice(); poisoned[7] = 7;
  assert.throws(() => owner.updateGlobalReliefPointFrame(poisoned), /point frame/);
  const coarse = owner.prepareGlobalRelief(packet); coarse.commit(); coarse.rollback(); coarse.dispose();
  const moved = frame.slice(); moved[0] += 10;
  assert.equal(owner.updateGlobalReliefPointFrame(moved), true);
  owner.uploadGlobalRelief(packet);
  assert.equal(owner.updateGlobalReliefPointFrame(moved), false);
  owner.dispose();
});

function setup(diagnosticCopySource = false) {
  const writes = [], allocations = [];
  let failWrite = false;
  const scope = { window: {
    EngineTerrainGpuPacket: { CAPACITY_BYTES: 64, pack() {},
      packDisabled: () => new Float32Array(16), createUploadState: () => ({}) },
    EngineWaterGpuPacket: { CAPACITY_BYTES: 128, pack() {}, packDisabled: () => new Float32Array(32) },
  }, Float32Array, GPUBufferUsage: { STORAGE: 1, COPY_DST: 2, COPY_SRC: 4 } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8'), scope);
  const device = { createBuffer(options) {
    const buffer = { ...options, destroyed: 0, destroy() { this.destroyed++; } };
    allocations.push(buffer); return buffer;
  }, queue: { writeBuffer(buffer, offset, data) {
    if (failWrite) throw Error('injected write failure');
    writes.push({ buffer, offset, data });
  } } };
  const owner = scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,
    { maxSpheres: 1, globalRelief: true, diagnosticCopySource });
  const packet = decodeGlobalRelief(readFileSync(new URL(
    '../assets/world/terrain/global/relief-10min.airdem', import.meta.url))).gpuPacket(6371000);
  return { owner, packet, allocations, writes, failWrites() { failWrite = true; } };
}

test('diagnostic COPY_SRC follows exact terrain/relief handles across atomic swaps; default unchanged',()=>{
  for(const enabled of [false,true]){
    const {owner,packet,allocations}=setup(enabled),previous=owner.globalReliefBuffer;
    assert.equal(Boolean(owner.terrainBuffer.usage&4),enabled);
    assert.equal(Boolean(previous.usage&4),enabled);
    const transaction=owner.prepareGlobalRelief(packet);
    assert.equal(Boolean(transaction.buffer.usage&4),enabled);
    transaction.commit();assert.equal(owner.globalReliefBuffer,transaction.buffer);
    transaction.rollback();assert.equal(owner.globalReliefBuffer,previous);transaction.dispose();
    assert.ok(allocations.filter(b=>!['global-relief','global-relief-candidate','terrain-patch'].includes(b.label)).every(b=>!(b.usage&4)));
    owner.dispose();
  }
});

test('diagnostic geometry revision tracks published writes, not staging or rejected operations', () => {
  for (const enabled of [false, true]) {
    const { owner, packet, failWrites } = setup(enabled);
    const revision = n => assert.equal(owner.getDiagnosticGeometryRevision(), enabled ? n : 0);
    revision(0);
    owner.uploadGlobalRelief(packet); revision(1);
    const transaction = owner.prepareGlobalRelief(packet); revision(1);
    transaction.commit(); revision(2);
    transaction.rollback(); revision(3);
    transaction.dispose(); revision(3);
    const { relief } = pointRelief(packet);
    owner.uploadGlobalRelief(relief.gpuPacket(6371000)); revision(4);
    const frame = relief.pointFrames({ bodyCenter: [0, 0, 0], renderOrigin: [1000, 2000, 3000] });
    assert.equal(owner.updateGlobalReliefPointFrame(frame), true); revision(5);
    assert.equal(owner.updateGlobalReliefPointFrame(frame), false); revision(5);
    failWrites();
    assert.throws(() => owner.uploadGlobalRelief(packet), /write failure/); revision(5);
    owner.dispose();
  }
});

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
  const begin = source.indexOf('      prepareGlobalRelief(');
  const end = source.indexOf('      get characterGpuRefit()', begin);
  assert.ok(begin >= 0 && end > begin);
  const oldBuffer = {}, newBuffer = {}, oldGroups = [{ old: 1 }, { old: 2 }];
  let liveBuffer = oldBuffer, destroyed = 0, idle = true, failBindings = false;
  const scope = { previousGroups: oldGroups, uniformBuffers: [{ eye: 0 }, { eye: 1 }],
    invalidatePrimarySeedSource() {},
    disposed: false, planetMeshAggregate:false,planetBindingTransaction:null,checkOpen() {},
    mutableRigidResources() { if (!idle) throw Error('busy'); },
    sceneBuffers: { prepareGlobalRelief() {
      return { buffer: newBuffer, commit() { liveBuffer = newBuffer; },
        rollback() { liveBuffer = oldBuffer; }, dispose() { destroyed++; } };
    } }, proPipelines: { reliefSourceCapability: 'full', createSceneBindGroup(buffer, reliefBuffer) {
      if (failBindings) throw Error('invalid bindings');
      return { buffer, reliefBuffer };
    } } };
  const qualificationOwner=source.slice(source.indexOf('    const outwardParams ='),source.indexOf('    let gpuTimer =',source.indexOf('    const outwardParams =')));
  vm.runInNewContext(`${qualificationOwner}\nlet proSceneBindGroups = previousGroups;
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
