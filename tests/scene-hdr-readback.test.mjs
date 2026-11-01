import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture({ omitCopy = false, failSubmit = false, syncMapFailure = false, validationPending = false } = {}) {
  const window = {};
  vm.runInNewContext(source('../engine/render/primary-hit-stats.js'), { window, ArrayBuffer, DataView });
  vm.runInNewContext(source('../rhi/webgpu-primary-readback.js'), {
    window, GPUBufferUsage: { COPY_DST: 1, MAP_READ: 2 }, GPUMapMode: { READ: 1 },
  });
  const width = 17, height = 2, layout = window.EnginePrimaryHitStats.getLayout(width, height).hit2;
  const texture = { bytes: new Uint8Array(width * height * 8), destroyed: 0, destroy() { this.destroyed++; } };
  const words = new DataView(texture.bytes.buffer);
  for (let i = 0; i < width * height * 4; i++) words.setUint16(i * 2, [0x3800, 0x8000, 1, 0x3c00][i % 4], true);
  const buffers = [], copies = [], scopes = [], maps = [], validations = [];
  let submissions = 0, mapCalls = 0, externalClosed = false;
  const device = {
    createBuffer(descriptor) {
      const gate = deferred(); maps.push(gate);
      const buffer = { descriptor, bytes: new Uint8Array(descriptor.size), mapState: 'unmapped', destroyed: 0, unmapped: 0,
        mapAsync(mode) {
          assert.equal(mode, 1); mapCalls++;
          if (syncMapFailure) throw Error('synchronous map failure');
          this.mapState = 'pending';
          return gate.promise.then(() => { this.mapState = 'mapped'; }, error => { this.mapState = 'unmapped'; throw error; });
        },
        getMappedRange() { assert.equal(this.mapState, 'mapped'); return this.bytes.buffer; },
        unmap() { assert.equal(this.mapState, 'mapped'); this.unmapped++; this.mapState = 'unmapped'; },
        destroy() { assert.notEqual(this.mapState, 'pending', 'destroyed a pending mapping'); this.destroyed++; this.bytes.fill(0xdd); },
      };
      buffers.push(buffer); return buffer;
    },
    pushErrorScope(kind) { assert.equal(kind, 'validation'); scopes.push(kind); },
    popErrorScope() {
      assert.equal(scopes.pop(), 'validation');
      const gate = deferred(); validations.push(gate);
      if (!validationPending) gate.resolve(null);
      return gate.promise;
    },
    createCommandEncoder() {
      const operations = [];
      return {
        copyTextureToBuffer(src, dst, extent) { const copy = { src, dst, extent }; copies.push(copy); operations.push(copy); },
        finish() { return operations; },
      };
    },
    queue: {
      writeBuffer(buffer, offset, bytes) { buffer.bytes.set(bytes, offset); },
      submit(commands) {
        submissions++; if (failSubmit) throw Error('submit failure');
        if (!omitCopy) for (const operations of commands) for (const { src, dst, extent } of operations) {
          for (let y = 0; y < extent[1]; y++) dst.buffer.bytes.set(
            src.texture.bytes.subarray(y * extent[0] * 8, (y + 1) * extent[0] * 8), y * dst.bytesPerRow);
        }
      },
    },
  };
  const target = { texture, width, height, format: 'rgba16float', generation: 3 };
  let frame = { serial: 8, width, height, generation: 3 };
  const owner = window.EngineWebGPUPrimaryReadback.create({ device,
    targets: { getSceneReadbackTexture: () => target }, getFrame: () => frame, isClosed: () => externalClosed });
  return { owner, device, texture, target, buffers, copies, maps, validations, scopes, layout,
    read: window.EngineWebGPUPrimaryReadback.readHdr,
    get submissions() { return submissions; }, get mapCalls() { return mapCalls; },
    setFrame(value) { frame = value; }, stop() { externalClosed = true; } };
}

test('HDR returns owned padded rgba16float bytes preserving signed-zero/subnormal bits', async () => {
  const f = fixture(), expected = f.texture.bytes.slice(), job = f.owner.requestHdr();
  assert.equal(f.buffers[0].descriptor.usage, 3);
  assert.equal(f.buffers[0].descriptor.size, 512);
  assert.equal(f.copies[0].src.texture, f.texture);
  assert.deepEqual(Array.from(f.copies[0].extent), [17, 2]);
  assert.equal(f.copies[0].dst.bytesPerRow, 256);
  f.maps[0].resolve(); const result = await job;
  assert.equal(result.format, 'rgba16float'); assert.equal(result.bytesPerRow, 256); assert.equal(result.serial, 8);
  assert.match(result.scope, /Not a same-frame pair/);
  for (let row = 0; row < 2; row++) {
    assert.deepEqual(Array.from(result.bytes.subarray(row * 256, row * 256 + 136)), Array.from(expected.subarray(row * 136, (row + 1) * 136)));
    assert.ok(result.bytes.subarray(row * 256 + 136, (row + 1) * 256).every(v => v === 0xa5));
  }
  assert.equal(f.buffers[0].destroyed, 1); assert.equal(f.buffers[0].unmapped, 1);
  f.texture.bytes.fill(0); assert.equal(result.bytes[0], expected[0]); assert.equal(result.bytes[1], expected[1]);
  assert.equal(f.texture.destroyed, 0); await f.owner.close();
});

test('independent poison detects an omitted texture copy', async () => {
  const f = fixture({ omitCopy: true }), job = f.owner.requestHdr(), rejected = assert.rejects(job, /remained poisoned/);
  f.maps[0].resolve(); await rejected;
  assert.equal(f.buffers[0].destroyed, 1); assert.equal(f.buffers[0].unmapped, 1);
});

test('validation error rejects copied bytes and cleans the successful map', async () => {
  const f = fixture({ validationPending: true }), job = f.owner.requestHdr();
  const rejected = assert.rejects(job, /invalid texture copy/);
  f.validations[0].resolve({ message: 'invalid texture copy' }); f.maps[0].resolve(); await rejected;
  assert.equal(f.buffers[0].destroyed, 1); assert.equal(f.buffers[0].unmapped, 1);
});

test('rejected error-scope promise is observed immediately while mapping remains pending', async () => {
  const f = fixture({ validationPending: true }), job = f.owner.requestHdr();
  const rejected = assert.rejects(job, /lost validation scope/);
  f.validations[0].reject(Error('lost validation scope')); await tick();
  assert.equal(f.buffers[0].mapState, 'pending'); assert.equal(f.buffers[0].destroyed, 0);
  f.maps[0].resolve(); await rejected;
  assert.equal(f.buffers[0].destroyed, 1); assert.equal(f.buffers[0].unmapped, 1);
});

for (const syncMapFailure of [false, true]) test(`map failure drains validation before destruction (sync=${syncMapFailure})`, async () => {
  const f = fixture({ syncMapFailure, validationPending: true }), job = f.owner.requestHdr();
  const rejected = assert.rejects(job, /map failure/);
  if (!syncMapFailure) f.maps[0].reject(Error('async map failure'));
  await tick(); assert.equal(f.buffers[0].destroyed, 0);
  f.validations[0].resolve(null); await rejected;
  assert.equal(f.buffers[0].destroyed, 1); assert.equal(f.buffers[0].unmapped, 0);
});

test('submit failure pops the error scope, skips map and destroys only owned readback', async () => {
  const f = fixture({ failSubmit: true });
  await assert.rejects(f.owner.requestHdr(), /submit failure/);
  assert.equal(f.mapCalls, 0); assert.equal(f.scopes.length, 0);
  assert.equal(f.buffers[0].destroyed, 1); assert.equal(f.texture.destroyed, 0);
});

test('wrong format, stale generation/dimensions, missing frame and closed owner reject before allocation', async () => {
  const f = fixture(); f.target.format = 'rgba8unorm';
  await assert.rejects(f.owner.requestHdr(), /rgba16float/); f.target.format = 'rgba16float';
  f.setFrame(null); await assert.rejects(f.owner.requestHdr(), /No submitted/);
  for (const extra of [{ generation: 2 }, { width: 18 }, { height: 3 }]) {
    f.setFrame({ serial: 8, generation: 3, width: 17, height: 2, ...extra });
    await assert.rejects(f.owner.requestHdr(), /generation changed/);
  }
  f.stop(); await assert.rejects(f.owner.requestHdr(), /owner closed/);
  assert.equal(f.buffers.length, 0); assert.equal(f.submissions, 0);
});

test('concurrent HDR requests share one promise; settled request permits a new copy', async () => {
  const f = fixture(), first = f.owner.requestHdr();
  assert.equal(f.owner.requestHdr(), first); assert.equal(f.submissions, 1);
  f.maps[0].resolve(); await first;
  const second = f.owner.requestHdr(); assert.notEqual(second, first); assert.equal(f.submissions, 2);
  f.maps[1].resolve(); await second; await f.owner.close();
  assert.ok(f.buffers.every(b => b.destroyed === 1));
});

test('close drains pending map and validation, rejects late publication and remains idempotent', async () => {
  const f = fixture({ validationPending: true }), job = f.owner.requestHdr();
  const rejected = assert.rejects(job, /owner closed/);
  let closed = false; const closing = f.owner.close().then(() => { closed = true; });
  await tick(); assert.equal(closed, false); assert.equal(f.buffers[0].destroyed, 0);
  await assert.rejects(f.owner.requestHdr(), /owner closed/);
  f.maps[0].resolve(); await tick(); assert.equal(closed, false); assert.equal(f.buffers[0].destroyed, 0);
  f.validations[0].resolve(null); await rejected; await closing; await f.owner.close();
  assert.equal(closed, true); assert.equal(f.buffers[0].destroyed, 1); assert.equal(f.texture.destroyed, 0);
});

test('external owner closure blocks a mapped HDR result without destroying borrowed texture', async () => {
  const f = fixture(), job = f.owner.requestHdr(), rejected = assert.rejects(job, /owner closed/);
  f.stop(); f.maps[0].resolve(); await rejected; await f.owner.close();
  assert.equal(f.buffers[0].destroyed, 1); assert.equal(f.texture.destroyed, 0);
});
