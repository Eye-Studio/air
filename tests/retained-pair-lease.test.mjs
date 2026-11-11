import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createRetainedPairLeaseHost } from '../tools/helpers/retained-pair-lease.mjs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fakeDevice() {
  const loss = deferred();
  return {
    lost: loss.promise, lose: loss.resolve, destroyed: 0, fences: 0, builds: 0,
    fence: null, listeners: [],
    addEventListener(type, callback) { this.listeners.push({ type, callback }); },
    destroy() { this.destroyed++; },
    createBindGroupLayout: descriptor => ({ descriptor }),
    createPipelineLayout: descriptor => ({ descriptor }),
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    async createComputePipelineAsync() { this.builds++; return { fakePipeline: true }; },
    get queue() {
      return { onSubmittedWorkDone: () => {
        this.fences++;
        return this.fence?.promise ?? Promise.resolve();
      } };
    },
  };
}

function fixture({ mismatch = false, stubCache = false, decorate } = {}) {
  const window = {}, sessions = [], requests = [];
  const context = vm.createContext({ window, console: { info() {}, error() {} } });
  for (const path of ['webgpu-pipeline-cache.js', 'webgpu-device-session.js']) {
    vm.runInContext(readFileSync(new URL(`../rhi/${path}`, import.meta.url), 'utf8'), context);
  }
  const official = window.EngineWebGPUDeviceSession;
  const cache = stubCache ? Object.freeze({ getCompute() {}, retire() {}, snapshot: () => ({ entries: 0 }) })
    : window.EngineWebGPUPipelineCache.create();
  const device = fakeDevice(), otherDevice = fakeDevice();
  let gate = null, adapterError = null;
  const gpu = { async requestAdapter() {
    if (adapterError) throw adapterError;
    return { features: new Set(['timestamp-query']), limits: { maxStorageTexturesPerShaderStage: 12 },
      async requestDevice(options) {
        requests.push(options);
        if (gate) await gate.promise;
        return mismatch && requests.length === 2 ? otherDevice : device;
      } };
  } };
  const factory = { create(options) {
    assert.equal(options.cache, cache);
    const session = official.create(options);
    sessions.push(session);
    return decorate ? decorate(session) : session;
  } };
  const host = createRetainedPairLeaseHost({ factory, cache });
  return { host, cache, official, window, device, otherDevice, gpu, sessions, requests,
    holdDevice() { return gate = deferred(); },
    failAdapter(error) { adapterError = error; },
    async acquire(owner, options = {}) {
      host.select(owner);
      return host.acquire({ gpu, ...options });
    } };
}

test('two official factories retain two live owners on the exact same device/cache', async () => {
  const f = fixture();
  assert.equal(f.sessions.length, 2);
  assert.notEqual(f.sessions[0], f.sessions[1]);
  assert.equal(f.requests.length, 0);
  assert.equal(f.window.EngineWebGPUDeviceSession, f.official);
  assert.equal(f.official.snapshot().acquisitions, 0);
  const reference = await f.acquire('reference', { wantGpuTiming: true });
  assert.equal(f.host.snapshot().physicalSameDevice, null);
  assert.throws(() => f.host.assertSharedDevice(), /exactly two/);
  const candidate = await f.acquire('candidate', { wantGpuTiming: true });
  assert.equal(reference.device, f.device);
  assert.equal(candidate.device, reference.device);
  assert.equal(reference.pipelineCache, f.cache);
  assert.equal(candidate.pipelineCache, f.cache);
  assert.equal(reference.canTimestamp, true);
  assert.equal(candidate.canTimestamp, true);
  assert.equal(typeof reference.onDeviceLost, 'function');
  assert.equal(f.requests.length, 2);
  assert.deepEqual(Array.from(f.requests[0].requiredFeatures), ['timestamp-query']);
  for (const session of f.sessions) {
    assert.equal(session.snapshot().leased, true);
    await assert.rejects(session.acquire({ gpu: f.gpu }), /already leased/);
  }
  const receipt = f.host.assertSharedDevice();
  assert.equal(receipt.acquireCalls, 2);
  assert.equal(receipt.acquisitions, 2);
  assert.equal(receipt.physicalSameDevice, true);
  assert.equal(receipt.sharedPipelineCache, true);
  assert.equal(receipt.owners.reference.deviceId, receipt.owners.candidate.deviceId);
  assert.equal(receipt.owners.reference.factorySnapshot.acquisitions, 1);
  // Exercise actual cache sharing with a controlled fake compiler, not a GPU claim.
  const descriptor = { code: '@compute @workgroup_size(1) fn main() {}', entryPoint: 'main', bindGroups: [] };
  const first = reference.pipelineCache.getCompute(reference.device, descriptor);
  const second = candidate.pipelineCache.getCompute(candidate.device, descriptor);
  assert.equal(first, second);
  await first;
  assert.equal(f.device.builds, 1);
  assert.equal(f.cache.snapshot(f.device).hits, 1);
  await Promise.all([reference.release(), candidate.release()]);
  assert.equal(f.host.snapshot().releases, 2);
  assert.equal(f.device.destroyed, 0);
  assert.equal(f.official.snapshot().acquisitions, 0);
});

test('receipts are detached, JSON-safe and contain no live device or cache handles', async () => {
  const f = fixture();
  const reference = await f.acquire('reference');
  const before = f.host.snapshot();
  before.owners.reference.factorySnapshot.cache.entries = 999;
  before.owners.reference.acquired = false;
  before.events[0].type = 'poison';
  before.events.push({ type: 'poison' });
  const candidate = await f.acquire('candidate');
  const after = f.host.snapshot();
  assert.equal(after.owners.reference.acquired, true);
  assert.equal(after.owners.reference.factorySnapshot.cache.entries, 0);
  assert.equal(after.events[0].type, 'select');
  assert.equal(after.owners.reference.device, undefined);
  assert.equal(after.owners.reference.session, undefined);
  assert.equal(after.owners.reference.pipelineCache, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(after)), after);
  await reference.release();
  assert.equal(after.owners.reference.released, false);
  assert.equal(f.host.snapshot().owners.reference.released, true);
  await candidate.release();
});

test('release is idempotent and does not declare drained before the official fence', async () => {
  const f = fixture({ stubCache: true });
  const reference = await f.acquire('reference');
  const candidate = await f.acquire('candidate');
  f.device.fence = deferred();
  const pending = reference.release();
  assert.equal(reference.release({ discard: true }), pending);
  assert.equal(f.host.snapshot().owners.reference.releasing, true);
  assert.equal(f.host.snapshot().owners.reference.released, false);
  assert.equal(f.device.fences, 1);
  assert.equal(f.sessions[0].snapshot().leased, true);
  await assert.rejects(f.sessions[0].acquire({ gpu: f.gpu }), /already leased/);
  assert.equal(f.sessions[1].snapshot().leased, true);
  f.device.fence.resolve();
  await pending;
  assert.equal(reference.release(), pending);
  assert.equal(f.sessions[0].snapshot().leased, false);
  assert.equal(f.sessions[1].snapshot().leased, true);
  await candidate.release();
  assert.equal(f.device.fences, 2);
  assert.equal(f.device.destroyed, 0);
  assert.equal(f.host.snapshot().events.filter(e => e.type === 'released').length, 2);
});

test('selection is consumed once; invalid, duplicate, pending and replacement selections fail', async () => {
  const f = fixture(), gate = f.holdDevice();
  await assert.rejects(f.host.acquire({ gpu: f.gpu }), /Select an owner/);
  for (const invalid of ['', null, undefined, 'other', '__proto__']) {
    assert.throws(() => f.host.select(invalid), /reference or candidate/);
  }
  f.host.select('reference');
  assert.throws(() => f.host.select('candidate'), /consumed/);
  const pending = f.host.acquire({ gpu: f.gpu });
  assert.throws(() => f.host.select('candidate'), /pending acquire/);
  assert.throws(() => f.host.select('reference'), /pending acquire/);
  await assert.rejects(f.host.acquire({ gpu: f.gpu }), /already pending/);
  gate.resolve();
  const reference = await pending;
  assert.throws(() => f.host.select('reference'), /already attempted/);
  const candidate = await f.acquire('candidate');
  await reference.release();
  assert.throws(() => f.host.select('reference'), /already attempted/);
  assert.throws(() => f.host.select('candidate'), /already attempted/);
  await assert.rejects(f.host.acquire(), /Select an owner/);
  await candidate.release();
  assert.equal(f.host.snapshot().acquireCalls, 2);
  assert.equal(f.requests.length, 2);
});

test('device mismatch is measured by object identity, not matching official device IDs', async () => {
  const f = fixture({ mismatch: true });
  const reference = await f.acquire('reference');
  const candidate = await f.acquire('candidate');
  const receipt = f.host.snapshot();
  assert.equal(receipt.owners.reference.factorySnapshot.deviceId, 1);
  assert.equal(receipt.owners.candidate.factorySnapshot.deviceId, 1);
  assert.equal(receipt.physicalSameDevice, false);
  assert.throws(() => f.host.assertSharedDevice(), /same actual device/);
  await Promise.all([reference.release(), candidate.release()]);
  assert.equal(f.device.destroyed + f.otherDevice.destroyed, 0);
});

test('failed acquisition consumes only its owner and clears pending without a hidden retry', async () => {
  const f = fixture();
  f.failAdapter(Error('controlled adapter failure'));
  await assert.rejects(f.acquire('reference'), /controlled adapter failure/);
  assert.equal(f.host.snapshot().pending, null);
  assert.equal(f.host.snapshot().owners.reference.acquired, false);
  assert.throws(() => f.host.select('reference'), /already attempted/);
  f.failAdapter(null);
  const candidate = await f.acquire('candidate');
  assert.throws(() => f.host.assertSharedDevice(), /exactly two/);
  assert.equal(f.host.snapshot().acquireCalls, 2);
  assert.equal(f.host.snapshot().acquisitions, 1);
  await candidate.release();
});

test('abort during official requestDevice keeps its idle session intact and cannot pass the pair gate', async () => {
  const f = fixture(), gate = f.holdDevice(), controller = new AbortController();
  const pending = f.acquire('reference', { signal: controller.signal });
  await Promise.resolve();
  controller.abort();
  gate.resolve();
  await assert.rejects(pending, /abort/i);
  assert.equal(f.sessions[0].snapshot().leased, false);
  assert.equal(f.host.snapshot().pending, null);
  assert.throws(() => f.host.assertSharedDevice(), /exactly two/);
  assert.equal(f.device.destroyed, 0);
});

test('both official onDeviceLost callbacks survive decoration; release detaches its callback', async () => {
  const f = fixture();
  const reference = await f.acquire('reference'), candidate = await f.acquire('candidate');
  let a = 0, b = 0;
  reference.onDeviceLost(() => a++);
  candidate.onDeviceLost(() => b++);
  f.device.lose();
  await Promise.resolve();
  assert.equal(a, 1);
  assert.equal(b, 1);
  await Promise.all([reference.release(), candidate.release()]);
  const g = fixture();
  const lease = await g.acquire('reference');
  lease.onDeviceLost(() => { throw Error('released callback must be detached'); });
  await lease.release();
  g.device.lose();
  await Promise.resolve();
});

test('official discard and failed-fence destruction are delegated once, never replaced', async () => {
  for (const failedFence of [false, true]) {
    const f = fixture(), lease = await f.acquire('reference');
    if (failedFence) {
      f.device.fence = deferred();
      const pending = lease.release();
      await Promise.resolve();
      f.device.fence.reject(Error('controlled fence failure'));
      await pending;
    } else {
      await lease.release({ discard: true });
    }
    await lease.release();
    assert.equal(f.device.destroyed, 1);
    assert.equal(f.device.fences, 1);
    assert.equal(f.host.snapshot().owners.reference.released, true);
  }
});

test('passed cache identity is checked on the actual lease and failure drains it', async () => {
  const f = fixture({ decorate: session => ({ ...session, async acquire(options) {
    const lease = await session.acquire(options);
    return Object.freeze({ ...lease, pipelineCache: {} });
  } }) });
  await assert.rejects(f.acquire('reference'), /passed shared pipeline cache/);
  const receipt = f.host.snapshot();
  assert.equal(receipt.pending, null);
  assert.equal(receipt.owners.reference.cacheShared, false);
  assert.equal(receipt.owners.reference.released, true);
  assert.equal(f.sessions[0].snapshot().leased, false);
  assert.equal(f.device.fences, 1);
  assert.equal(f.device.destroyed, 0);
  assert.throws(() => f.host.assertSharedDevice(), /exactly two/);
});

test('unexpected release errors are recorded without retries or a false drained receipt', async () => {
  for (const synchronous of [false, true]) {
    let calls = 0;
    let realLease;
    const failure = Error('controlled release failure');
    const f = fixture({ decorate: session => ({ ...session, async acquire(options) {
      const lease = await session.acquire(options);
      realLease = lease;
      return Object.freeze({ ...lease, release() {
        calls++;
        if (synchronous) throw failure;
        return Promise.reject(failure);
      } });
    } }) });
    const lease = await f.acquire('reference');
    const pending = lease.release();
    assert.equal(lease.release(), pending);
    await assert.rejects(pending, error => error === failure);
    assert.equal(lease.release(), pending);
    assert.equal(calls, 1);
    const receipt = f.host.snapshot();
    assert.equal(receipt.releases, 0);
    assert.equal(receipt.owners.reference.releasing, false);
    assert.equal(receipt.owners.reference.released, false);
    assert.match(receipt.owners.reference.error, /controlled release failure/);
    // The injected failure skipped official release; drain the retained real session for cleanup.
    assert.equal(f.sessions[0].snapshot().leased, true);
    assert.equal(f.device.destroyed, 0);
    await realLease.release();
  }
});

test('decoration preserves non-enumerable and symbol fields plus method receiver', async () => {
  const marker = Symbol('lease marker');
  const f = fixture({ decorate: session => ({ ...session, async acquire(options) {
    const lease = await session.acquire(options);
    const enriched = { ...lease, [marker]: 42, receiver() { return this; } };
    Object.defineProperty(enriched, 'hidden', { value: 'kept', enumerable: false });
    return Object.freeze(enriched);
  } }) });
  const lease = await f.acquire('reference');
  assert.equal(lease[marker], 42);
  assert.equal(lease.hidden, 'kept');
  assert.equal(Object.getOwnPropertyDescriptor(lease, 'hidden').enumerable, false);
  assert.notEqual(lease.receiver(), lease);
  assert.equal(lease.receiver().device, f.device);
  assert.equal(Object.isFrozen(lease), true);
  await lease.release();
});

test('invalid construction cannot silently create a different cache or reuse one session', () => {
  assert.throws(() => createRetainedPairLeaseHost(), /factory required/);
  assert.throws(() => createRetainedPairLeaseHost({ factory: { create() {} } }), /cache required/);
  const session = {}, cache = { getCompute() {}, snapshot() {}, retire() {} };
  assert.throws(() => createRetainedPairLeaseHost({ factory: { create: () => session }, cache }), /independent/);
});
