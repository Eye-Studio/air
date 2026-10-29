import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function fixture({ timestamps = true } = {}) {
  const window = {};
  const context = { window, console: { info() {}, error() {} } };
  vm.runInNewContext(read('../rhi/webgpu-pipeline-cache.js'), context);
  vm.runInNewContext(read('../rhi/webgpu-device-session.js'), context);
  const devices = [], requests = [];
  let adapterRequests = 0, deviceGate = null, fenceGate = null;
  const gpu = { async requestAdapter() { adapterRequests++;
    return { limits: { maxStorageTexturesPerShaderStage: 12 }, features: new Set(timestamps ? ['timestamp-query'] : []),
      async requestDevice(request) {
        requests.push(request);
        const loss = deferred();
        const device = { lost: loss.promise, destroyed: 0,
          errorListeners: [], addEventListener(_, callback) { this.errorListeners.push(callback); },
          destroy() { this.destroyed++; }, lose: loss.resolve,
          queue: { onSubmittedWorkDone: () => fenceGate?.promise ?? Promise.resolve() } };
        devices.push(device);
        if (deviceGate) await deviceGate.promise;
        return device;
      } };
  } };
  return { api: window.EngineWebGPUDeviceSession, gpu, devices, requests,
    get adapterRequests() { return adapterRequests; },
    holdDevice() { return deviceGate = deferred(); },
    holdFence() { return fenceGate = deferred(); } };
}

test('fresh menu/session does not request GPU; sequential scenes reuse one device', async () => {
  const f = fixture();
  assert.equal(f.adapterRequests, 0);
  assert.equal(f.api.snapshot().devicesCreated, 0);
  const first = await f.api.acquire({ gpu: f.gpu });
  await assert.rejects(f.api.acquire({ gpu: f.gpu }), /already leased/);
  const released = first.release();
  assert.equal(first.release(), released);
  await released;
  const second = await f.api.acquire({ gpu: f.gpu });
  assert.equal(first.device, second.device);
  assert.equal(first.pipelineCache, second.pipelineCache);
  assert.equal(f.adapterRequests, 1);
  assert.equal(f.api.snapshot().acquisitions, 2);
  assert.equal(f.devices[0].destroyed, 0);
  assert.equal(f.requests[0].requiredLimits.maxStorageTexturesPerShaderStage, 8);
  await second.release();
});

test('release fence excludes new leases until submitted work retires', async () => {
  const f = fixture(), lease = await f.api.acquire({ gpu: f.gpu });
  const fence = f.holdFence();
  const pending = lease.release();
  await assert.rejects(f.api.acquire({ gpu: f.gpu }), /already leased/);
  fence.resolve(); await pending;
  assert.equal(f.api.snapshot().leased, false);
});

test('changed timing contract retires idle device and preserves exact requested features', async () => {
  const f = fixture(), first = await f.api.acquire({ gpu: f.gpu });
  await first.release();
  const timed = await f.api.acquire({ gpu: f.gpu, wantGpuTiming: true });
  assert.equal(first.device.destroyed, 1);
  assert.notEqual(first.device, timed.device);
  assert.equal(timed.canTimestamp, true);
  assert.deepEqual(Array.from(f.requests[1].requiredFeatures), ['timestamp-query']);
  await timed.release();
  const unsupported = fixture({ timestamps: false });
  const plain = await unsupported.api.acquire({ gpu: unsupported.gpu, wantGpuTiming: true });
  assert.equal(plain.canTimestamp, false);
  assert.equal(unsupported.requests[0].requiredFeatures.length, 0);
  await plain.release();
});

test('abort during device creation leaves an idle owned device, not a leaked lease', async () => {
  const f = fixture(), controller = new AbortController(), gate = f.holdDevice();
  const pending = f.api.acquire({ gpu: f.gpu, signal: controller.signal });
  await Promise.resolve(); await Promise.resolve();
  await assert.rejects(f.api.acquire({ gpu: f.gpu }), /already leased/);
  controller.abort(); gate.resolve();
  await assert.rejects(pending, /abort/i);
  assert.equal(f.api.snapshot().leased, false);
  const next = await f.api.acquire({ gpu: f.gpu });
  assert.equal(f.adapterRequests, 1);
  await next.release();
});

test('discard and device loss cannot reuse retired pipelines or cross-contaminate replacement', async () => {
  const f = fixture(), first = await f.api.acquire({ gpu: f.gpu });
  await first.release({ discard: true });
  assert.equal(first.device.destroyed, 1);
  const second = await f.api.acquire({ gpu: f.gpu });
  second.device.lose(); await Promise.resolve();
  assert.equal(f.api.snapshot().deviceId, null);
  await second.release();
  const third = await f.api.acquire({ gpu: f.gpu });
  assert.notEqual(second.device, third.device);
  await second.release();
  assert.equal(f.api.snapshot().leased, true, 'old release cannot release successor');
  await third.release();
});

test('failed adapter acquisition and pre-abort release the admission latch', async () => {
  const f = fixture(), controller = new AbortController(); controller.abort();
  await assert.rejects(f.api.acquire({ gpu: f.gpu, signal: controller.signal }), /abort/i);
  assert.equal(f.adapterRequests, 0);
  await assert.rejects(f.api.acquire({ gpu: { requestAdapter: async () => null } }), /not found/);
  const next = await f.api.acquire({ gpu: f.gpu }); await next.release();
  assert.equal(f.api.snapshot().acquiring, false);
});

test('shared device loss delivers only to active lease and keeps one error listener', async () => {
  const f = fixture(), first = await f.api.acquire({ gpu: f.gpu });
  let old = 0, active = 0;
  first.onDeviceLost(() => old++);
  await first.release();
  const second = await f.api.acquire({ gpu: f.gpu });
  second.onDeviceLost(() => active++);
  first.onDeviceLost(() => { throw Error('retired observer reinstalled'); });
  assert.equal(second.device.errorListeners.length, 1);
  second.device.lose(); await Promise.resolve();
  assert.equal(old, 0);
  assert.equal(active, 1);
  await second.release();
});
