import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';
import vm from 'node:vm';

const MAP_WRITE = 0x0002;
const COPY_SRC = 0x0004;
const MAP_MODE_WRITE = 0x0002;

function loadPool() {
  const window = {};
  vm.runInNewContext(
    readFileSync(new URL('../rhi/mapped-upload-pool.js', import.meta.url), 'utf8'),
    {
      window,
      globalThis: {
        GPUBufferUsage: { MAP_WRITE, COPY_SRC },
        GPUMapMode: { WRITE: MAP_MODE_WRITE },
      },
    },
  );
  return window.EngineMappedUploadPool.createMappedUploadPool;
}

function mockDevice({ mapReject = false, mapThrow = false, createThrow = false } = {}) {
  const events = [];
  const buffers = [];
  const device = {
    createBuffer(desc) {
      if (createThrow) throw new Error('createBuffer refused');
      assert.equal(desc.usage, MAP_WRITE | COPY_SRC);
      assert.equal(desc.mappedAtCreation, true);
      assert.equal(desc.size % 4, 0);
      let mapped = !!desc.mappedAtCreation;
      let destroyed = false;
      let mapHandles = null;
      const bytes = new ArrayBuffer(desc.size);
      const buffer = {
        size: desc.size,
        usage: desc.usage,
        get destroyed() { return destroyed; },
        getMappedRange(offset = 0, size = desc.size - offset) {
          assert.equal(mapped, true);
          assert.ok(offset >= 0 && size >= 0 && offset + size <= desc.size);
          return bytes;
        },
        unmap() {
          events.push('unmap');
          mapped = false;
        },
        mapAsync(mode) {
          events.push('map');
          assert.equal(mode, MAP_MODE_WRITE);
          if (mapThrow) throw new Error('mapAsync refused');
          return new Promise((resolve, reject) => {
            mapHandles = {
              resolve: () => { mapped = true; resolve(); },
              reject: (err) => reject(err || new Error('map failed')),
            };
            if (mapReject) queueMicrotask(() => mapHandles.reject(new Error('map failed')));
          });
        },
        destroy() {
          destroyed = true;
          events.push('destroy');
        },
        _bytes: bytes,
        _finishMap() { mapHandles?.resolve(); },
        _failMap(err) { mapHandles?.reject(err); },
      };
      buffers.push(buffer);
      events.push('create');
      return buffer;
    },
  };
  const encoder = () => {
    const commands = [];
    return {
      commands,
      copyBufferToBuffer(src, srcOffset, dst, dstOffset, size) {
        commands.push({ src, srcOffset, dst, dstOffset, size });
        events.push('copy');
      },
    };
  };
  const destination = (size) => ({ size });
  return { device, buffers, events, encoder, destination };
}

const createMappedUploadPool = loadPool();

test('batch probe predicts whole synchronous upload demand without allocating or reserving',async()=>{
  const f=mockDevice(),pool=createMappedUploadPool(f.device,{maxBuffers:2,maxBytes:32});
  assert.equal(pool.probeBatch([8,8]),'ready');assert.equal(f.buffers.length,0);
  const a=f.encoder();pool.upload(a,f.destination(8),0,new Uint32Array([1,2]));
  const before=pool.snapshot();assert.equal(pool.probeBatch([8,8]),'busy');
  assert.deepEqual(pool.snapshot(),before);
  pool.afterSubmit(a);assert.equal(pool.probeBatch([8,8]),'busy');
  f.buffers[0]._finishMap();await tick();assert.equal(pool.probeBatch([8,8]),'ready');
  assert.equal(pool.probeBatch([64]),'bypass');assert.equal(pool.probeBatch([4,4,4]),'bypass');
  for(const bad of [null,[0],[3],[-4],[NaN]])assert.throws(()=>pool.probeBatch(bad),/byte lengths/);
  pool.dispose();assert.equal(pool.probeBatch([8]),'bypass');
});

test('permanently incompatible idle slots bypass rather than starving a resized mesh',async()=>{
  const f=mockDevice(),pool=createMappedUploadPool(f.device,{maxBuffers:1,maxBytes:16}),a=f.encoder();
  pool.upload(a,f.destination(4),0,new Uint32Array([1]));pool.afterSubmit(a);
  assert.equal(pool.probeBatch([8]),'busy');f.buffers[0]._finishMap();await tick();
  assert.equal(pool.probeBatch([8]),'bypass');pool.dispose();
});

test('mapping failure reports once; diagnostics throwing cannot disable direct fallback',async()=>{
  const f=mockDevice(),reports=[];
  const pool=createMappedUploadPool(f.device,{onFailure(error){reports.push(error);throw Error('log failed');}});
  const a=f.encoder();pool.upload(a,f.destination(8),0,new Uint32Array([1,2]));
  pool.afterSubmit(a);const reason=Error('lost mapping');f.buffers[0]._failMap(reason);await tick();
  assert.deepEqual(reports,[reason]);
  assert.equal(pool.upload(f.encoder(),f.destination(8),0,new Uint32Array([3,4])),false);
  pool.afterSubmit(a);pool.dispose();assert.equal(reports.length,1);
});

test('failed remapping never destroys another encoder still awaiting submission', async()=>{
  const f=mockDevice(),pool=createMappedUploadPool(f.device,{maxBuffers:2,maxBytes:32});
  const a=f.encoder(),b=f.encoder(),data=new Uint32Array([1,2]);
  assert.equal(pool.upload(a,f.destination(8),0,data),true);
  assert.equal(pool.upload(b,f.destination(8),0,data),true);
  pool.afterSubmit(a);f.buffers[0]._failMap();await tick();
  assert.equal(f.buffers[0].destroyed,true);
  assert.equal(f.buffers[1].destroyed,false,'unsubmitted snapshot remains valid');
  assert.equal(pool.snapshot().unsubmitted,1);
  assert.equal(pool.snapshot().failures,1);
  assert.equal(pool.upload(f.encoder(),f.destination(8),0,data),false);
  pool.afterSubmit(b);
  assert.equal(f.buffers[1].destroyed,true);
  assert.equal(pool.snapshot().bytes,0);
  assert.equal(pool.snapshot().unsubmitted,0);
  pool.dispose();
});

test('bit-exact subviews and NaN payloads survive Uint8 snapshot copies', () => {
  const f = mockDevice();
  const pool = createMappedUploadPool(f.device, { maxBuffers: 2, maxBytes: 64 });
  const backing = new ArrayBuffer(24);
  const floats = new Float32Array(backing, 8, 2);
  floats[0] = Number.NaN;
  floats[1] = -0;
  const expected = new Uint8Array(backing, 8, 8).slice();
  const dest = f.destination(16);
  const enc = f.encoder();
  assert.equal(pool.upload(enc, dest, 4, floats), true);
  assert.deepEqual(f.events, ['create', 'unmap', 'copy']);
  assert.equal(enc.commands.length, 1);
  assert.equal(enc.commands[0].srcOffset, 0);
  assert.equal(enc.commands[0].dstOffset, 4);
  assert.equal(enc.commands[0].size, 8);
  assert.deepEqual(new Uint8Array(f.buffers[0]._bytes, 0, 8), expected);
  pool.dispose();
});

test('mapAsync runs only after afterSubmit and never via queue fences', async () => {
  const f = mockDevice();
  const pool = createMappedUploadPool(f.device, { maxBuffers: 1, maxBytes: 32 });
  const enc = f.encoder();
  const data = new Uint32Array([1, 2, 3, 4]);
  assert.equal(pool.upload(enc, f.destination(16), 0, data), true);
  assert.equal(f.events.includes('map'), false);
  pool.afterSubmit(enc);
  await tick();
  assert.deepEqual(f.events, ['create', 'unmap', 'copy', 'map']);
  f.buffers[0]._finishMap();
  await tick();
  const enc2 = f.encoder();
  assert.equal(pool.upload(enc2, f.destination(16), 0, data), true);
  assert.equal(f.buffers.length, 1);
  pool.dispose();
});

test('pending exhaustion returns false without waiting or growing', () => {
  const f = mockDevice();
  const pool = createMappedUploadPool(f.device, { maxBuffers: 2, maxBytes: 32 });
  const data = new Uint32Array([9, 8]);
  const a = f.encoder();
  const b = f.encoder();
  assert.equal(pool.upload(a, f.destination(16), 0, data), true);
  assert.equal(pool.upload(b, f.destination(16), 0, data), true);
  assert.equal(pool.upload(f.encoder(), f.destination(16), 0, data), false);
  assert.equal(f.buffers.length, 2);
  pool.dispose();
});

test('encoder isolation keeps stereo draws from aliasing snapshots', () => {
  const f = mockDevice();
  const pool = createMappedUploadPool(f.device, { maxBuffers: 4, maxBytes: 128 });
  const left = f.encoder();
  const right = f.encoder();
  const leftData = new Uint32Array([1, 2]);
  const rightData = new Uint32Array([3, 4]);
  assert.equal(pool.upload(left, f.destination(16), 0, leftData), true);
  assert.equal(pool.upload(left, f.destination(16), 8, leftData), true);
  assert.equal(pool.upload(right, f.destination(16), 0, rightData), true);
  assert.equal(f.buffers.length, 3);
  assert.notEqual(left.commands[0].src, left.commands[1].src);
  assert.notEqual(left.commands[0].src, right.commands[0].src);
  pool.abort(left);
  assert.equal(f.buffers.filter((b) => b.destroyed).length, 2);
  assert.equal(f.buffers[2].destroyed, false);
  pool.afterSubmit(right);
  pool.dispose();
});

test('afterSubmit and abort are idempotent', async () => {
  const f = mockDevice();
  const pool = createMappedUploadPool(f.device, { maxBuffers: 2, maxBytes: 64 });
  const enc = f.encoder();
  assert.equal(pool.upload(enc, f.destination(16), 0, new Uint32Array([1, 2])), true);
  pool.afterSubmit(enc);
  pool.afterSubmit(enc);
  pool.abort(enc);
  await tick();
  assert.equal(f.events.filter((e) => e === 'map').length, 1);
  const other = f.encoder();
  assert.equal(pool.upload(other, f.destination(16), 0, new Uint32Array([3, 4])), true);
  pool.abort(other);
  pool.abort(other);
  assert.equal(f.buffers[1].destroyed, true);
  pool.dispose();
  pool.dispose();
});

test('mapping rejection disables the pool and frees resources', async () => {
  const f = mockDevice({ mapReject: true });
  const pool = createMappedUploadPool(f.device, { maxBuffers: 2, maxBytes: 64 });
  const enc = f.encoder();
  assert.equal(pool.upload(enc, f.destination(16), 0, new Uint32Array([1, 2])), true);
  pool.afterSubmit(enc);
  await tick();
  assert.equal(f.buffers[0].destroyed, true);
  assert.equal(pool.upload(f.encoder(), f.destination(16), 0, new Uint32Array([5, 6])), false);
  pool.dispose();
});

test('synchronous mapAsync throw disables without unhandled rejection', async () => {
  const f = mockDevice({ mapThrow: true });
  const pool = createMappedUploadPool(f.device, { maxBuffers: 1, maxBytes: 32 });
  const enc = f.encoder();
  assert.equal(pool.upload(enc, f.destination(16), 0, new Uint32Array([1, 2])), true);
  pool.afterSubmit(enc);
  await tick();
  assert.equal(pool.upload(f.encoder(), f.destination(16), 0, new Uint32Array([1, 2])), false);
  pool.dispose();
});

test('dispose while map pending ignores late resolve and reject', async () => {
  const f = mockDevice();
  const pool = createMappedUploadPool(f.device, { maxBuffers: 2, maxBytes: 64 });
  const enc = f.encoder();
  assert.equal(pool.upload(enc, f.destination(16), 0, new Uint32Array([1, 2])), true);
  pool.afterSubmit(enc);
  await tick();
  pool.dispose();
  pool.dispose();
  f.buffers[0]._finishMap();
  f.buffers[0]._failMap(new Error('late'));
  await tick();
  assert.equal(pool.upload(f.encoder(), f.destination(16), 0, new Uint32Array([1, 2])), false);
  assert.equal(f.buffers[0].destroyed, true);
});

test('reuses larger mapped buffers and enforces byte capacity', async () => {
  const f = mockDevice();
  const pool = createMappedUploadPool(f.device, { maxBuffers: 3, maxBytes: 24 });
  const enc = f.encoder();
  assert.equal(pool.upload(enc, f.destination(32), 0, new Uint32Array(4)), true);
  assert.equal(f.buffers[0].size, 16);
  pool.afterSubmit(enc);
  await tick();
  f.buffers[0]._finishMap();
  await tick();
  const enc2 = f.encoder();
  assert.equal(pool.upload(enc2, f.destination(32), 0, new Uint32Array(2)), true);
  assert.equal(f.buffers.length, 1);
  pool.afterSubmit(enc2);
  await tick();
  f.buffers[0]._finishMap();
  await tick();
  assert.equal(pool.upload(f.encoder(), f.destination(64), 0, new Uint32Array(8)), false);
  pool.dispose();
});

test('createBuffer failure returns false; malformed inputs are rejected', () => {
  const failing = mockDevice({ createThrow: true });
  const pool = createMappedUploadPool(failing.device, { maxBuffers: 1, maxBytes: 32 });
  assert.equal(pool.upload(failing.encoder(), failing.destination(16), 0, new Uint32Array([1, 2])), false);

  const f = mockDevice();
  const ok = createMappedUploadPool(f.device);
  const enc = f.encoder();
  const dest = f.destination(8);
  assert.throws(() => ok.upload(enc, dest, 0, new Uint32Array([])), /nonempty/);
  assert.throws(() => ok.upload(enc, dest, 0, new Uint8Array([1, 2, 3])), /aligned/);
  assert.throws(() => ok.upload(enc, dest, 1, new Uint32Array([1])), /aligned/);
  assert.throws(() => ok.upload(enc, dest, 0, new Uint32Array([1, 2, 3])), /bounds/);
  assert.throws(() => ok.upload(enc, dest, 0, {}), /ArrayBuffer view/);
  assert.throws(() => ok.upload(null, dest, 0, new Uint32Array([1])), /encoder/);
  assert.throws(() => createMappedUploadPool(f.device, { maxBuffers: 0 }), /maxBuffers/);
  ok.dispose();
  assert.equal(ok.upload(enc, dest, 0, new Uint32Array([1, 2])), false);
});
