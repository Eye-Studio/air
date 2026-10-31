import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransportWorkloadOwner } from '../tools/candidates/transport-workload-owner.mjs';
import { encodeTransportWorkload, decodeTransportWorkload } from '../tools/candidates/transport-workload-binary.mjs';

globalThis.GPUBufferUsage = { COPY_DST: 8, MAP_READ: 1 };
globalThis.GPUMapMode = { READ: 1 };
function setup({ mapFailure = -1, pendingMaps = false, mapDelayMs = 0, timeoutMs = 500, terrain = false } = {}) {
  const made = [], copies = []; let submitted = false;
  const device = { lost: new Promise(() => {}), createBuffer({ size }) {
    const index = made.length, data = new ArrayBuffer(size);
    let rejectMap;
    const buffer = { size, data, mapState: 'unmapped', destroyed: false,
      mapAsync() { assert.equal(submitted, true, 'mapping before submit is forbidden');
        if (index === mapFailure) return Promise.reject(Error('map failed'));
        if (pendingMaps) { this.mapState = 'pending'; return new Promise((_, reject) => { rejectMap = reject; }); }
        this.mapState = 'mapped'; return new Promise(resolve => setTimeout(resolve, mapDelayMs)); },
      getMappedRange() { assert.equal(this.mapState, 'mapped'); return data; },
      unmap() { this.mapState = 'unmapped'; new Uint8Array(data).fill(99); },
      destroy() { this.destroyed = true; this.mapState = 'unmapped'; rejectMap?.(Error('map cancelled')); } };
    made.push(buffer); return buffer;
  } };
  const source = size => ({ size, data: new Uint8Array(size).map((_, i) => i % 255).buffer });
  const scratch = source(384), parameters = source(512), reliefBuffer = source(64);
  const terrainBuffer = source(128), terrainState = { buffer: terrainBuffer, bytes: 128, version: 2 };
  const uniform = { version: 1, bytes: new Uint8Array([0, 0, 0, 128]) };
  const relief = { buffer: reliefBuffer, bytes: 64, version: 1, summary: false };
  const frame = { ownerSession: 1, serial: 7, resize: 2, width: 1, height: 1, uniformWrites: 1 };
  const graph = { manifest: { recordType: 'SpecularCompactPixel', bytesPerPixel: 384, primaryWater: false, tileABI: {} },
    files: { 'specular-prepare.wgsl': 'actual prepare', 'specular-expand.wgsl': 'actual expand',
      ...(terrain ? { 'specular-lighting.wgsl': 'actual lighting', 'specular-solar-lighting.wgsl': 'actual solar' } : {}) } };
  const owner = createTransportWorkloadOwner({ device, getUniforms: () => uniform, getRelief: () => relief, timeoutMs,
    ...(terrain ? { capturePoint: 'after-specularLighting', getTerrain: () => terrainState } : {}) });
  const encoder = { copyBufferToBuffer(from, fromOffset, to, toOffset, size) { copies.push(() => new Uint8Array(to.data, toOffset, size).set(new Uint8Array(from.data, fromOffset, size))); } };
  const encode = () => owner.encode({ encoder, scratch, parameters, dynamicOffset: 256, frame, graph, tileIndex: 1 });
  const submit = () => { for (const copy of copies) copy(); submitted = true; owner.afterSubmit(frame); };
  return { owner, made, copies, frame, uniform, relief, scratch, parameters, reliefBuffer, graph, encode, submit,
    terrain: terrainState, terrainBuffer };
}

test('atmosphere capture owns complete terrain storage and sources from the same encoded generation', async () => {
  const h = setup({ terrain: true }), promise = h.owner.arm(1);
  h.encode(); assert.equal(h.copies.length, 4);
  h.graph.files['specular-prepare.wgsl'] = 'changed after encoding';
  h.graph.manifest.recordType = 'changed after encoding';
  h.submit(); h.terrain.version++;
  const snapshot = await promise;
  assert.equal(snapshot.metadata.captureSchema, 2);
  assert.equal(snapshot.metadata.resourceScope, 'atmosphere-body');
  assert.equal(snapshot.metadata.terrainVersion, 2);
  assert.equal(snapshot.metadata.manifest.recordType, 'SpecularCompactPixel');
  assert.equal(new TextDecoder().decode(snapshot.sections.prepare), 'actual prepare');
  assert.deepEqual(snapshot.sections.terrain, new Uint8Array(h.terrainBuffer.data));
  await h.owner.close();
  assert.equal(h.terrainBuffer.destroyed, undefined);
  assert.ok(h.made.every(b => b.destroyed));
});

test('terrain generation, handle and complete view cannot change before submission', async () => {
  for (const mutate of [h => h.terrain.version++, h => { h.terrain.buffer = { size: 128 }; }, h => { h.terrain.bytes = 64; }]) {
    const h = setup({ terrain: true }), promise = h.owner.arm(1);
    h.encode(); mutate(h); h.submit();
    await assert.rejects(promise, /generation changed/);
    await h.owner.close(); assert.ok(h.made.every(b => b.destroyed));
  }
});

test('terrain snapshot rejects partial capacities, invalid generations and over-budget capture before allocation', async () => {
  for (const mutate of [h => { h.terrain.bytes = 64; }, h => { h.terrain.version = -1; },
    h => { h.terrain.version = 0x100000000; }]) {
    const h = setup({ terrain: true }), promise = h.owner.arm(1); mutate(h);
    assert.throws(h.encode, /complete bounded terrain/);
    h.owner.abort('invalid terrain'); await assert.rejects(promise); await h.owner.close();
    assert.equal(h.made.length, 0);
  }
  const h = setup({ terrain: true }), promise = h.owner.arm(1);
  h.scratch.size = 32 * 1024 * 1024 - 16;
  h.relief.bytes = h.reliefBuffer.size = 80 * 1024 * 1024;
  h.terrain.bytes = h.terrainBuffer.size = 16 * 1024 * 1024;
  assert.throws(h.encode, /total body\/source budget/);
  await assert.rejects(promise, /total body\/source budget/);
  assert.equal(h.made.length, 0); await h.owner.close();
});

test('terrain map failure does not publish a partial body snapshot or destroy borrowed data', async () => {
  const h = setup({ terrain: true, mapFailure: 3 }), promise = h.owner.arm(1);
  h.encode(); h.submit(); await assert.rejects(promise, /map failed/); await h.owner.close();
  assert.ok(h.made.every(b => b.destroyed)); assert.equal(h.terrainBuffer.destroyed, undefined);
});

test('copy commands precede mapping and exact owned bytes survive borrowed-buffer unmap poisoning', async () => {
  const h = setup(), promise = h.owner.arm(1);
  assert.equal(h.encode(), true); assert.equal(h.copies.length, 3);
  assert.ok(h.made.every(b => b.mapState === 'unmapped'));
  h.submit(); const capture = await promise;
  assert.deepEqual(capture.sections.uniforms, new Uint8Array([0, 0, 0, 128]));
  assert.deepEqual(capture.sections.tile, new Uint8Array(h.parameters.data, 256, 16));
  assert.equal(capture.metadata.frameSerial, 7);
  const decoded = await decodeTransportWorkload(await encodeTransportWorkload(capture));
  assert.equal(decoded.metadata.captureSchema, 1);
  assert.deepEqual(decoded.sections.scratch, capture.sections.scratch);
  await h.owner.close(); assert.ok(h.made.every(b => b.destroyed));
  assert.equal(h.reliefBuffer.destroyed, undefined); assert.equal(h.scratch.destroyed, undefined);
  assert.notEqual(capture.sections.scratch[0], 99);
});

test('mutable generation metadata cannot defeat same-frame version rejection', async () => {
  for (const mutate of [h => { h.relief.version++; }, h => { h.uniform.version++; }, h => { h.frame.uniformWrites++; }, h => { h.frame.resize++; }]) {
    const h = setup(), promise = h.owner.arm(1); h.encode(); mutate(h); h.submit();
    await assert.rejects(promise, /changed/); await h.owner.close(); assert.ok(h.made.every(b => b.destroyed));
  }
});
test('a later submitted frame cannot cancel an already submitted immutable readback', async () => {
  const h = setup({ mapDelayMs: 20 }), promise = h.owner.arm(1);
  h.encode(); h.submit(); h.uniform.version++; h.relief.version++;
  h.owner.afterSubmit({ ...h.frame, serial: h.frame.serial + 1 });
  const capture = await promise;
  assert.equal(capture.metadata.frameSerial, 7);
  assert.equal(capture.metadata.uniformVersion, 1);
  assert.equal(capture.metadata.reliefVersion, 1);
  await h.owner.close();
});

test('failed submission aborts without mapping; one pending request and summary ABI are enforced', async () => {
  const h = setup(), promise = h.owner.arm(1);
  assert.throws(() => h.owner.arm(0), /busy/); h.encode(); h.owner.abort(Error('submit failed'));
  await assert.rejects(promise, /submit failed/); await h.owner.close();
  assert.ok(h.made.every(b => b.destroyed && b.mapState === 'unmapped'));
  const summary = setup(), bad = summary.owner.arm(1); summary.relief.summary = true;
  assert.throws(() => summary.encode(), /raw mono/); summary.owner.abort('unsupported');
  await assert.rejects(bad, /unsupported/); await summary.owner.close();
});

test('map failure, timeout and menu retirement destroy only owned buffers and settle callers', async () => {
  const failed = setup({ mapFailure: 1 }), f = failed.owner.arm(1); failed.encode(); failed.submit();
  await assert.rejects(f, /map failed/); await failed.owner.close(); assert.ok(failed.made.every(b => b.destroyed));
  const slow = setup({ pendingMaps: true, timeoutMs: 20 }), p = slow.owner.arm(1); slow.encode(); slow.submit();
  await assert.rejects(p, /timeout/); await slow.owner.close(); assert.ok(slow.made.every(b => b.destroyed));
  const closing = setup({ pendingMaps: true }), c = closing.owner.arm(1); closing.encode(); closing.submit();
  await closing.owner.close(); await assert.rejects(c, /closed/); assert.ok(closing.made.every(b => b.destroyed));
});
