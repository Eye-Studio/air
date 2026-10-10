import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function timing() {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const start = source.indexOf('const FRAME_GPU_TIMING_SLOTS');
  const end = source.indexOf('window.EngineWebGPUFrameTiming');
  assert.ok(start >= 0 && end > start);
  const context = { GPUBufferUsage: { QUERY_RESOLVE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8 },
    GPUMapMode: { READ: 1 }, BigUint64Array, Uint8Array, URLSearchParams, location: { search: '' } };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end) + ';globalThis.timerFactory = createGpuFrameTimer;', context);
  return context.timerFactory;
}

function fixture(options = {}) {
  const calls = [];
  const buffers = [];
  let queryCount;
  let finishMap;
  const samples = [];
  const device = {
    createQuerySet(desc) { queryCount = desc.count; return { destroy() {} }; },
    createBuffer(desc) {
      const buffer = { desc, mapAsync() { return new Promise(resolve => { finishMap = resolve; }); },
        getMappedRange(_offset, size) { return new BigUint64Array(
          Array.from({ length: size / 8 }, (_, i) => BigInt(i + 1) * 1000000n)).buffer; },
        unmap() {}, destroy() {} };
      buffers.push(buffer);
      return buffer;
    },
  };
  const raw = {
    beginComputePass(desc) { assert.equal(this, raw); calls.push(desc); return { end() {} }; },
    beginRenderPass(desc) { assert.equal(this, raw); calls.push(desc); return { end() {} }; },
    resolveQuerySet(...args) { assert.equal(this, raw); calls.push({ resolve: args }); },
    copyBufferToBuffer(...args) { assert.equal(this, raw); calls.push({ copy: args }); },
    finish() { assert.equal(this, raw); return 'finished'; },
  };
  const timer = timing()({ device, slotCount: 2, onSample: sample => samples.push(sample), ...options });
  return { timer, raw, calls, buffers, samples, count: () => queryCount,
    flush: async () => { finishMap(); await Promise.resolve(); await Promise.resolve(); } };
}

test('default GPU timer leaves encoder untouched and retains two-query slots', () => {
  const f = fixture();
  assert.equal(f.timer.wrapEncoder(f.raw), f.raw);
  assert.equal(f.count(), 4);
  assert.equal(f.buffers[0].desc.size, 512);
  f.timer.dispose();
});

test('pass timing aggregates real compute/render labels and preserves caller queries', async () => {
  const f = fixture({ passTiming: true, maxTimedPasses: 3 });
  const encoder = f.timer.wrapEncoder(f.raw);
  assert.equal(encoder.finish(), 'finished');
  f.timer.beginEncoder(encoder);
  encoder.beginComputePass({ label: 'lighting' }).end();
  encoder.beginRenderPass({ label: 'lighting' }).end();
  const owned = { querySet: {}, beginningOfPassWriteIndex: 0 };
  encoder.beginComputePass({ label: 'owned', timestampWrites: owned }).end();
  const slot = f.timer.endEncoder(encoder);
  assert.equal(f.calls[1].timestampWrites.beginningOfPassWriteIndex, 2);
  assert.equal(f.calls[2].timestampWrites.endOfPassWriteIndex, 5);
  assert.equal(f.calls[3].timestampWrites, owned);
  assert.equal(f.calls[4].timestampWrites.endOfPassWriteIndex, 1);
  assert.equal(f.calls[5].resolve[2], 6);
  assert.equal(f.calls[6].copy[4], 48);
  f.timer.afterSubmit(slot);
  assert.equal(f.timer.busyCount(), 1);
  await f.flush();
  assert.equal(f.timer.busyCount(), 0);
  assert.equal(f.samples[0].gpuFrameMs, 1);
  assert.equal(f.samples[0].gpuPassMs.lighting, 2);
  assert.equal(f.samples[0].gpuPassTruncated, false);
  assert.ok(Object.isFrozen(f.samples[0].gpuPassMs));
  f.timer.dispose();
});

test('overflow is explicit and busy slots retain labels until asynchronous readback', async () => {
  const f = fixture({ passTiming: true, maxTimedPasses: 1 });
  const encoder = f.timer.wrapEncoder(f.raw);
  f.timer.beginEncoder(encoder);
  encoder.beginComputePass({ label: 'first' }).end();
  encoder.beginComputePass({ label: 'overflow' }).end();
  const slot = f.timer.endEncoder(encoder);
  f.timer.afterSubmit(slot);
  f.timer.beginEncoder(encoder);
  encoder.beginComputePass({ label: 'second' }).end();
  const second = f.timer.endEncoder(encoder);
  assert.equal(second, 1);
  const resolves = f.calls.filter(call => call.resolve);
  assert.equal(resolves[1].resolve[1], 4);
  assert.equal(resolves[1].resolve[4], 256);
  await f.flush();
  assert.equal(f.samples[0].gpuPassMs.first, 1);
  assert.equal(f.samples[0].gpuPassMs.second, undefined);
  assert.equal(f.samples[0].gpuPassTruncated, true);
  f.timer.dispose();
});

test('presenter retains bounded valid pass timings and shows truncation', () => {
  const context = { window: {}, performance: { now: () => 0 } };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8'), context);
  const api = context.window.EngineFramePerf;
  const session = api.createFramePerfSession({ capacity: 2 });
  session.noteGpuSample({ gpuFrameMs: 4, gpuPassMs: { light: 3, invalid: NaN, negative: -1 } });
  session.noteGpuSample({ gpuFrameMs: 5, gpuPassMs: { light: 4 }, gpuPassTruncated: true });
  const snapshot = session.snapshot();
  assert.equal(snapshot.gpuPasses.light.median, 3.5);
  assert.equal(snapshot.gpuPasses.invalid, undefined);
  assert.equal(snapshot.gpuPasses.negative, undefined);
  assert.match(api.formatFramePerfPanel(snapshot), /GPU light ms/);
  assert.match(api.formatFramePerfPanel(snapshot), /truncated/);
});

test('complete pass inventories retire stale rows and restart their sample history', () => {
  const context = { window: {}, performance: { now: () => 0 } };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8'), context);
  const session = context.window.EngineFramePerf.createFramePerfSession();
  session.noteGpuSample({ gpuFrameMs: 5, gpuPassMs: { refit: 0.6, light: 4 } });
  session.noteGpuSample({ gpuFrameMs: 4, gpuPassMs: { light: 3 } });
  assert.equal(session.snapshot().gpuPasses.refit, undefined);
  assert.equal(session.snapshot().gpuPasses.light.median, 3.5);
  session.noteGpuSample({ gpuFrameMs: 5, gpuPassMs: { refit: 0.8, light: 4 } });
  assert.equal(session.snapshot().gpuPasses.refit.count, 1);
  assert.equal(session.snapshot().gpuPasses.refit.median, 0.8);
  session.noteGpuSample({ gpuFrameMs: 2, gpuPassMs: {} });
  assert.deepEqual(Object.keys(session.snapshot().gpuPasses), []);
  assert.equal(session.snapshot().gpuFrame.count, 4);
});

test('truncated and frame-only samples do not prove a pass became inactive', () => {
  const context = { window: {}, performance: { now: () => 0 } };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8'), context);
  const session = context.window.EngineFramePerf.createFramePerfSession();
  session.noteGpuSample({ gpuFrameMs: 5, gpuPassMs: { refit: 0.6 } });
  session.noteGpuSample({ gpuFrameMs: 4, gpuPassMs: { light: 3 }, gpuPassTruncated: true });
  session.noteGpuSample({ gpuFrameMs: 4 });
  assert.equal(session.snapshot().gpuPasses.refit.count, 1);
  assert.equal(session.snapshot().gpuPasses.light.count, 1);
  session.noteGpuSample({ gpuFrameMs: NaN, gpuPassMs: {} });
  assert.equal(session.snapshot().gpuPasses.refit.count, 1);
});

test('readback rejection releases slots and cancellation does not emit a sample', async () => {
  const f = fixture({ passTiming: true });
  const encoder = f.timer.wrapEncoder(f.raw);
  f.timer.beginEncoder(encoder);
  f.timer.cancelActive();
  assert.equal(f.timer.busyCount(), 0);
  f.timer.beginEncoder(encoder);
  encoder.beginComputePass({ label: 'failed-readback' }).end();
  const slot = f.timer.endEncoder(encoder);
  f.buffers[slot + 1].mapAsync = () => Promise.reject(new Error('mapping unavailable'));
  f.timer.afterSubmit(slot);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.timer.busyCount(), 0);
  assert.equal(f.samples.length, 0);
  f.timer.dispose();
});

test('query ring exhaustion passes through without recording unowned queries', () => {
  const f = fixture({ passTiming: true, maxTimedPasses: 1 });
  const encoder = f.timer.wrapEncoder(f.raw);
  for (let i = 0; i < 2; i++) {
    f.timer.beginEncoder(encoder);
    encoder.beginComputePass({ label: 'busy' }).end();
    f.timer.endEncoder(encoder);
  }
  f.timer.beginEncoder(encoder);
  encoder.beginRenderPass({ label: 'unmeasured' }).end();
  assert.equal(f.calls.at(-1).timestampWrites, undefined);
  assert.equal(f.timer.endEncoder(encoder), -1);
  assert.equal(f.timer.busyCount(), 2);
  f.timer.dispose();
});
