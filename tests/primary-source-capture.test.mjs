import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const source = await readFile(new URL('../rhi/webgpu-primary-readback.js', import.meta.url), 'utf8');
const usage = { COPY_SRC: 1, COPY_DST: 2, MAP_READ: 4 };
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture({ manualMaps = false, failMap = -1, validation = null, maxBufferSize = 2 ** 30 } = {}) {
  const context = vm.createContext({ window: {}, GPUBufferUsage: usage, GPUMapMode: { READ: 1 },
    setTimeout, clearTimeout, TextEncoder, Blob, crypto: webcrypto });
  vm.runInContext(source, context, { filename: 'webgpu-primary-readback.js' });
  const api = context.window.EngineWebGPUPrimaryReadback;
  const buffers = [], submissions = [], scopes = [], mapCalls = [];
  const device = {
    limits: { maxBufferSize },
    pushErrorScope(kind) { scopes.push(kind); },
    popErrorScope() { return Promise.resolve(validation); },
    createBuffer(descriptor) {
      const index = buffers.length;
      const buffer = { ...descriptor, bytes: new Uint8Array(descriptor.size), mapState: 'unmapped',
        destroyed: false, destroyCount: 0, pending: null,
        mapAsync(mode) {
          assert.equal(mode, 1);
          assert.equal(this.mapState, 'unmapped');
          assert.equal(this.destroyed, false);
          mapCalls.push(index);
          this.mapState = 'pending';
          const promise = new Promise((resolve, reject) => { this.pending = { resolve, reject }; });
          if (!manualMaps) queueMicrotask(() => this.settle(index === failMap ? Error('map sibling failed') : null));
          return promise;
        },
        settle(error = null) {
          assert.equal(this.mapState, 'pending');
          const pending = this.pending; this.pending = null;
          this.mapState = error ? 'unmapped' : 'mapped';
          if (error) pending.reject(error); else pending.resolve();
        },
        getMappedRange() { assert.equal(this.mapState, 'mapped'); return this.bytes.buffer; },
        unmap() {
          if (this.mapState === 'pending') {
            this.pending.reject(Error('mapping aborted by unmap')); this.pending = null;
          }
          this.mapState = 'unmapped';
        },
        destroy() {
          assert.notEqual(this.mapState, 'pending', 'must drain pending maps before destruction');
          assert.equal(this.mapState, 'unmapped', 'must unmap mapped buffers before destruction');
          this.destroyed = true; this.destroyCount++;
        },
      };
      buffers.push(buffer); return buffer;
    },
    queue: {
      writeBuffer(buffer, offset, bytes) { buffer.bytes.set(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), offset); },
      submit(commands) {
        submissions.push(commands);
        for (const command of commands) for (const copy of command.copies) {
          assert.equal(copy.destination.destroyed, false);
          copy.destination.bytes.set(copy.source.bytes.subarray(copy.sourceOffset, copy.sourceOffset + copy.size), copy.destinationOffset);
        }
      },
    },
  };
  function encoder() {
    return { copies: [], copyBufferToBuffer(source, sourceOffset, destination, destinationOffset, size) {
      this.copies.push({ source, sourceOffset, destination, destinationOffset, size });
    }, finish() { return { copies: this.copies.slice() }; } };
  }
  function frameResources(seed = 1) {
    const uniforms = Array.from({ length: 124 }, (_, i) => seed + i / 8);
    const make = bytes => ({ size: bytes.byteLength, usage: usage.COPY_SRC, bytes });
    return { frame: { generation: seed, view: { uniforms }, witness: 'submitted frame' }, resources: {
      uniform: make(new Uint8Array(new Float32Array(uniforms).buffer)),
      terrain: make(Uint8Array.from({ length: 32 }, (_, i) => i + seed)),
      relief: make(Uint8Array.from({ length: 48 }, (_, i) => 200 - i - seed)),
    } };
  }
  const owner = api.create({ device, targets: {}, getFrame: () => null, isClosed: () => false });
  function start(data = frameResources()) {
    const promise = owner.requestSource();
    // Attach immediately so deliberately rejected lifecycle operations never leak rejections.
    promise.catch(() => {});
    const enc = encoder(); owner.encodeSource(enc, data.frame, data.resources);
    return { promise, enc, ...data };
  }
  function submit(run) { device.queue.submit([run.enc.finish()]); owner.afterSourceSubmit(run.enc); }
  function cleaned() {
    assert.ok(buffers.length > 0);
    for (const buffer of buffers) { assert.equal(buffer.destroyCount, 1); assert.equal(buffer.mapState, 'unmapped'); }
  }
  return { api, device, buffers, submissions, scopes, mapCalls, encoder, frameResources, owner, start, submit, cleaned };
}

test('source request captures exactly the next encoder, maps only after its submission, and owns readback bytes', async () => {
  const f = fixture();
  const old = f.encoder(), oldData = f.frameResources(9);
  f.owner.encodeSource(old, oldData.frame, oldData.resources);
  f.device.queue.submit([old.finish()]);
  const run = f.start(f.frameResources(2));
  assert.equal(f.owner.requestSource(), run.promise, 'coalesce concurrent requests');
  assert.equal(old.copies.length, 0);
  assert.equal(run.enc.copies.length, 3);
  for (const [i, name] of ['uniform', 'terrain', 'relief'].entries()) {
    assert.equal(run.enc.copies[i].source, run.resources[name]);
    assert.equal(run.enc.copies[i].size, run.resources[name].size);
    assert.equal(run.enc.copies[i].sourceOffset, 0);
    assert.equal(run.enc.copies[i].destinationOffset, 0);
    assert.ok(f.buffers[i].bytes.every(byte => byte === 0xa5));
  }
  const later = f.encoder();
  f.owner.encodeSource(later, oldData.frame, oldData.resources);
  f.owner.afterSourceSubmit(old); f.owner.afterSourceSubmit(later);
  await tick();
  assert.equal(later.copies.length, 0);
  assert.equal(f.mapCalls.length, 0);
  f.device.queue.submit([run.enc.finish()]);
  await tick();
  assert.equal(f.mapCalls.length, 0, 'queue submission alone must not map');
  f.owner.afterSourceSubmit(run.enc);
  const result = await run.promise;
  assert.equal(result.generation, 2);
  for (const name of ['uniform', 'terrain', 'relief']) {
    assert.deepEqual(Array.from(result.resources[name]), Array.from(run.resources[name].bytes));
  }
  const first = result.resources.terrain[0];
  run.resources.terrain.bytes.fill(0); f.buffers[1].bytes.fill(0);
  assert.equal(result.resources.terrain[0], first);
  assert.deepEqual(f.mapCalls, [0, 1, 2]);
  assert.deepEqual(f.scopes, ['validation']);
  f.cleaned(); await f.owner.close(); f.cleaned();
});

test('submitted uniform mismatch rejects and cleans all staging buffers', async () => {
  const f = fixture(), run = f.start();
  run.resources.uniform.bytes[7] ^= 1;
  f.submit(run);
  await assert.rejects(run.promise, /submitted uniform mismatch/);
  f.cleaned();
});

test('failed map drains still-pending siblings before destruction', async () => {
  const f = fixture({ manualMaps: true }), run = f.start();
  f.submit(run);
  const rejection = assert.rejects(run.promise, /map sibling failed/);
  f.buffers[0].settle(Error('map sibling failed'));
  await tick();
  assert.ok(f.buffers.every(buffer => !buffer.destroyed));
  assert.equal(f.buffers[1].mapState, 'pending');
  f.buffers[1].settle(); await tick();
  assert.ok(f.buffers.every(buffer => !buffer.destroyed));
  f.buffers[2].settle();
  await rejection; f.cleaned();
});

test('validation scope error rejects even when all copies and maps succeed', async () => {
  const f = fixture({ validation: { message: 'injected GPU validation error' } }), run = f.start();
  f.submit(run);
  await assert.rejects(run.promise, /injected GPU validation error/);
  assert.equal(f.mapCalls.length, 3); f.cleaned();
});

test('close before encode rejects request without allocating or recording copies', async () => {
  const f = fixture(), promise = f.owner.requestSource();
  const rejected = assert.rejects(promise, /owner closed/);
  await f.owner.close(); await rejected;
  const enc = f.encoder(), data = f.frameResources();
  f.owner.encodeSource(enc, data.frame, data.resources); f.owner.afterSourceSubmit(enc);
  assert.equal(enc.copies.length, 0); assert.equal(f.buffers.length, 0);
  await assert.rejects(f.owner.requestSource(), /owner closed/);
});

test('close during maps cancels pending maps, drains them and destroys exactly once', async () => {
  const f = fixture({ manualMaps: true }), run = f.start();
  f.submit(run); f.buffers[0].settle();
  const rejected = assert.rejects(run.promise, /owner closed/);
  await f.owner.close(); await rejected;
  f.cleaned(); await f.owner.close(); f.cleaned();
});

test('close after encoding but before submission retires without mapping', async () => {
  const f = fixture(), run = f.start();
  const rejected = assert.rejects(run.promise, /owner closed/);
  await f.owner.close(); await rejected;
  f.owner.afterSourceSubmit(run.enc);
  assert.equal(f.mapCalls.length, 0); f.cleaned();
});

test('submit abort rejects only matching encoder and permits a fresh request', async () => {
  const f = fixture(), run = f.start(), error = Error('injected submit failure');
  f.owner.abortSource(f.encoder(), error);
  assert.ok(f.buffers.every(buffer => !buffer.destroyed));
  f.owner.abortSource(run.enc, error);
  await assert.rejects(run.promise, value => value === error);
  assert.equal(f.mapCalls.length, 0); f.cleaned();
  f.owner.afterSourceSubmit(run.enc);
  const next = f.start(f.frameResources(7)); f.submit(next);
  assert.equal((await next.promise).generation, 7); f.cleaned();
});

test('omitted submission cannot pass with poisoned staging bytes', async () => {
  const f = fixture(), run = f.start();
  f.owner.afterSourceSubmit(run.enc);
  await assert.rejects(run.promise, /remained poisoned/); f.cleaned();
});

for (const [name, mutate, options, pattern] of [
  ['missing COPY_SRC', data => { data.resources.relief.usage = usage.COPY_DST; }, {}, /COPY_SRC/],
  ['unaligned buffer', data => { data.resources.terrain.size = 7; }, {}, /aligned COPY_SRC/],
  ['uniform byte size', data => { data.resources.uniform.size = 492; }, {}, /496 bytes/],
  ['uniform word count', data => { data.frame.view.uniforms.pop(); }, {}, /496 bytes/],
  ['aggregate byte budget', data => { data.resources.terrain.size = 64 * 1024 * 1024; }, {}, /byte budget/],
  ['device buffer budget', () => {}, { maxBufferSize: 495 }, /byte budget/],
]) {
  test(`${name} rejects before allocating or encoding`, async () => {
    const f = fixture(options), data = f.frameResources(); mutate(data);
    const run = f.start(data);
    await assert.rejects(run.promise, pattern);
    assert.equal(f.buffers.length, 0); assert.equal(run.enc.copies.length, 0);
    assert.equal(f.mapCalls.length, 0); assert.equal(f.scopes.length, 0);
    await f.owner.close();
  });
}

test('AIRPRI01 packet owns metadata/sections before hashing and records exact SHA-256 and offsets', async () => {
  const f = fixture();
  const input = { view: { uniforms: [1, 2, 3] }, scope: 'test only', resources: {
    uniform: new Uint8Array([1, 2, 3, 4]), terrain: new Uint8Array([5, 6, 7, 8]),
    relief: new Uint8Array([9, 10, 11, 12, 13, 14, 15, 16]),
  } };
  const originals = Object.fromEntries(Object.entries(input.resources).map(([name, bytes]) => [name, bytes.slice()]));
  const pending = f.api.packSource(input);
  input.view.uniforms[0] = 99;
  for (const bytes of Object.values(input.resources)) bytes.fill(0xff);
  const blob = await pending;
  assert.ok(blob instanceof Blob); assert.equal(blob.type, 'application/octet-stream');
  const packet = new Uint8Array(await blob.arrayBuffer());
  assert.equal(new TextDecoder().decode(packet.subarray(0, 8)), 'AIRPRI01');
  const headerSize = new DataView(packet.buffer).getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(packet.subarray(12, 12 + headerSize)));
  assert.deepEqual(header.view.uniforms, [1, 2, 3]); assert.equal(header.resources, undefined);
  let offset = 0;
  assert.deepEqual(header.sections.map(section => section.name), ['uniform', 'terrain', 'relief']);
  for (const section of header.sections) {
    const expected = originals[section.name];
    assert.equal(section.offset, offset); assert.equal(section.size, expected.length);
    const bytes = packet.subarray(12 + headerSize + offset, 12 + headerSize + offset + section.size);
    assert.deepEqual(bytes, expected);
    const digest = Buffer.from(await webcrypto.subtle.digest('SHA-256', bytes)).toString('hex');
    assert.equal(section.sha256, digest); offset += section.size;
  }
  assert.equal(packet.length, 12 + headerSize + offset);
});
