import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { prepareTransmissionDemandObserver, createTransmissionDemandObserver } from '../rhi/transmission-demand-observer.mjs';
import { createPrimaryTransmissionObservationClassifierWGSL } from '../shaders/webgpu/primary-glass-demand.mjs';

globalThis.GPUBufferUsage = { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
globalThis.GPUMapMode = { READ: 1 };
const context = { window: {} }; vm.createContext(context);
for (const file of ['wgsl-module-selector.js', 'ray-pro-gbuffer.js'])
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/' + file, import.meta.url), 'utf8'), context);
const functionRange = context.window.EngineWgslModuleSelector.functionRange;
const source = context.window.EngineShaderChunks.webgpuRay.createRayProGBufferCommonWGSL();
const runtime = { classifier: { getBindGroupLayout: () => 'borrowed-classifier-layout' } };
const flush = () => new Promise(resolve => setImmediate(resolve));
const borrowed = words => ({ words, destroy() { assert.fail('Borrowed texture destroyed'); } });
const dimensions = { targetWidth: 514, targetHeight: 129, viewWidth: 257, viewHeight: 129, waterEnabled: false };

function mock({ limits = {}, behaviors = [], failBuffer = 0, failGroup = false } = {}) {
  const buffers = [], groups = [], events = [], observations = [];
  let allocations = 0;
  const device = { limits, queue: { writeBuffer(buffer, offset, data) {
    assert.equal(buffer.descriptor.label, 'transmission-observer-readback'); assert.equal(buffer.mapState, 'unmapped');
    assert.equal(offset, 0); assert.deepEqual(Array.from(data), [0xffffffff]);
    events.push(['poison', buffer]); new Uint8Array(buffer.data, offset, data.byteLength).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }, onSubmittedWorkDone() { assert.fail('GPU queue wait'); } },
    createBuffer(descriptor) {
      if (++allocations === failBuffer) throw Error('allocation failure');
      const data = new ArrayBuffer(descriptor.size);
      const b = { descriptor, data, mapState: descriptor.mappedAtCreation ? 'mapped' : 'unmapped', destroys: 0, maps: 0, unmaps: 0,
        getMappedRange(_offset = 0, size = descriptor.size) {
          if (this.badRange) throw this.badRange;
          assert.equal(this.mapState, 'mapped'); assert.equal(size, data.byteLength); return data;
        },
        mapAsync() {
          this.maps++; this.mapState = 'pending'; events.push(['map', this]);
          const behavior = behaviors.shift() || {};
          return new Promise((resolve, reject) => {
            this.resolve = () => { if (this.mapState !== 'pending') return; this.mapState = 'mapped'; resolve(); };
            this.reject = reason => { if (this.mapState !== 'pending') return; this.mapState = 'unmapped'; reject(reason); };
            if (!behavior.deferred) queueMicrotask(() => Object.hasOwn(behavior, 'reject') ? this.reject(behavior.reject) : this.resolve());
          });
        },
        unmap() { this.unmaps++; if (this.mapState === 'pending') this.reject(Error('mapping cancelled')); this.mapState = 'unmapped'; },
        destroy() { assert.notEqual(this.mapState, 'pending'); this.destroys++; },
      };
      buffers.push(b); return b;
    },
    createBindGroup(descriptor) { if (failGroup) throw Error('binding failure'); groups.push(descriptor); return descriptor; },
  };
  const encoder = ({ omitClassifier = false, omitCopy = false, omitAll = false } = {}) => ({
    clearBuffer(b) { events.push(['reset', b]); if (!omitAll) new Uint8Array(b.data).fill(0); },
    beginComputePass({ label }) {
      events.push(['begin', label]); let group;
      return { setPipeline(p) { assert.equal(p, runtime.classifier); }, setBindGroup(index, value) { assert.equal(index, 0); group = value; },
        dispatchWorkgroups(...grid) {
          events.push(['dispatch', ...grid]);
          // Separate marker and tile-demand emulation, not GPU validation of WGSL.
          const resource = binding => group.entries.find(e => e.binding === binding).resource;
          if (!omitAll && !omitClassifier) {
            const words = new Uint32Array(resource(3).buffer.data);
            words[0] = resource(1).invalidConfig ? 1 : 2;
            if (!resource(1).invalidConfig && resource(1).words) words.set(resource(1).words, 1);
          }
        }, end() { events.push(['end']); } };
    }, copyBufferToBuffer(a, ao, b, bo, bytes) {
      assert.equal(ao, 0); assert.equal(bo, 0); events.push(['copy', a, b]);
      if (!omitAll && !omitCopy) new Uint8Array(b.data).set(new Uint8Array(a.data, 0, bytes));
    } });
  const owner = createTransmissionDemandObserver({ device, runtime, onObservation: (value, details) => observations.push({ value, details }) });
  const view = (slot = 0, overrides = {}) => ({ ...dimensions, slot, hit0: borrowed(), hit2: borrowed(), ...overrides });
  return { device, buffers, groups, events, observations, encoder, owner, view,
    readbacks: () => buffers.filter(b => b.descriptor.usage & GPUBufferUsage.MAP_READ) };
}

test('preparation requires cache, uses exact classifier only and immutable explicit layout', async () => {
  const calls = []; let checks = 0;
  const assertOpen = () => checks++;
  const prepared = await prepareTransmissionDemandObserver({ device: {}, source, functionRange, assertOpen,
    pipelineCache: { async getCompute(device, descriptor) { calls.push(descriptor); return runtime.classifier; } } });
  assert.equal(prepared.classifier, runtime.classifier); assert.ok(Object.isFrozen(prepared)); assert.equal(checks, 2);
  assert.equal(calls.length, 1); assert.equal(calls[0].code, createPrimaryTransmissionObservationClassifierWGSL(source, functionRange));
  assert.equal(calls[0].entryPoint, 'primaryGlassDemandMain'); assert.equal(calls[0].assertOpen, assertOpen);
  assert.ok(Object.isFrozen(calls[0].bindGroups[0])); assert.ok(Object.isFrozen(calls[0].bindGroups[0].entries));
  assert.deepEqual(calls[0].bindGroups[0].entries.map(e => e.binding), [0, 3, 1, 2]);
  assert.equal(calls[0].bindGroups[0].entries[0].buffer.minBindingSize, 48);
  assert.doesNotMatch(calls[0].code, /glassTileIndirect|Finalize|finalizer/);
  await assert.rejects(prepareTransmissionDemandObserver({ device: {}, source, functionRange }), /cache/);
  await assert.rejects(prepareTransmissionDemandObserver({ device: {}, source, functionRange,
    pipelineCache: { async getCompute() { throw false; } } }), e => e === false);
  const abort = new AbortController();
  await assert.rejects(prepareTransmissionDemandObserver({ device: {}, source, functionRange,
    assertOpen: () => abort.signal.throwIfAborted(), pipelineCache: { async getCompute() { abort.abort(); return runtime.classifier; } } }));
});

test('all-view aggregation preserves stereo offsets, immutable uniforms, reset/end/copy/map order', async () => {
  const m = mock(), e = m.encoder(); m.owner.beginSample(e, 2);
  m.owner.encodeView(m.view(0)); m.owner.encodeView(m.view(1, { viewOffsetX: 257, hit0: borrowed([0, 0, 1]) }));
  assert.equal(m.buffers.length, 6); assert.equal(m.readbacks().reduce((n, b) => n + b.maps, 0), 0);
  assert.deepEqual(m.events.map(e => e[0]), ['poison', 'reset', 'begin', 'dispatch', 'end', 'copy', 'poison', 'reset', 'begin', 'dispatch', 'end', 'copy']);
  assert.deepEqual(Array.from(new Uint32Array(m.buffers[0].data)), [0, 0, 257, 129, 128, 3, 2, 0, 514, 129, 6, 0]);
  assert.equal(new Uint32Array(m.buffers[3].data)[0], 257);
  assert.equal(m.buffers[0].descriptor.usage, GPUBufferUsage.UNIFORM);
  assert.equal(m.buffers[1].descriptor.usage, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
  await m.owner.afterSubmit(e);
  assert.equal(m.observations.length, 1); assert.equal(m.observations[0].value, true);
  assert.equal(m.observations[0].details.unknown, false); assert.equal(m.observations[0].details.observedViews, 2);
  assert.ok(m.readbacks().every(b => b.mapState === 'unmapped')); assert.equal(m.owner.busy, false);
  await m.owner.close(); assert.ok(m.buffers.every(b => b.destroys === 1));
});

test('unchanged cohorts reuse buffers, poison is cleared and changed descriptors retire only after maps', async () => {
  const m = mock(), v = m.view();
  for (let sample = 0; sample < 2; sample++) {
    if (sample) new Uint32Array(m.buffers[1].data).fill(0xdeadbeef);
    const e = m.encoder(); m.owner.beginSample(e, 1); m.owner.encodeView(v); await m.owner.afterSubmit(e);
    assert.equal(m.buffers.length, 3); assert.equal(m.observations.at(-1).value, false);
  }
  const old = m.buffers.slice(), e = m.encoder(); m.owner.beginSample(e, 1);
  m.owner.encodeView({ ...v, targetWidth: 515, targetHeight: 131, viewWidth: 259, viewHeight: 131, hit0: borrowed(), hit2: borrowed() });
  assert.ok(old.every(b => b.destroys === 1)); assert.equal(m.buffers.length, 6);
  await m.owner.afterSubmit(e); await m.owner.close(); assert.ok(m.buffers.every(b => b.destroys === 1));
});

test('missing eye, invalid config, duplicate slot and incorrect submission encoder cannot yield negative', async () => {
  for (const mode of ['missing', 'config', 'duplicate', 'encoder']) {
    const m = mock(), e = m.encoder(); m.owner.beginSample(e, 2); m.owner.encodeView(m.view());
    if (mode === 'config') assert.throws(() => m.owner.encodeView(m.view(1, { viewWidth: 0 })), /config/);
    if (mode === 'duplicate') assert.throws(() => m.owner.encodeView(m.view(0)), /slot/);
    if (mode === 'encoder') assert.throws(() => m.owner.afterSubmit(m.encoder()), /ownership/);
    await m.owner.afterSubmit(e);
    assert.equal(m.observations[0].value, true); assert.equal(m.observations[0].details.unknown, true);
    await m.owner.close();
  }
});

test('falsey map failures remain positive and sibling mappings settle before callbacks/destruction', async () => {
  for (const reason of [undefined, null, false, 0, '']) {
    const m = mock({ behaviors: [{ reject: reason }, { deferred: true }] }), e = m.encoder();
    m.owner.beginSample(e, 2); m.owner.encodeView(m.view()); m.owner.encodeView(m.view(1, { viewOffsetX: 257 }));
    const done = m.owner.afterSubmit(e); await flush();
    assert.equal(m.observations.length, 0); assert.ok(m.buffers.every(b => b.destroys === 0));
    assert.throws(() => m.owner.beginSample(m.encoder(), 1), /busy/);
    m.readbacks()[1].resolve(); await done;
    assert.equal(m.observations[0].value, true); assert.equal(m.observations[0].details.unknown, true);
    await m.owner.close();
  }
});

test('invalid-status word and readback access error conservatively request preparation', async () => {
  for (const accessError of [false, true]) {
    const m = mock({ behaviors: [{ deferred: true }] }), e = m.encoder(); m.owner.beginSample(e, 1);
    const hit0 = borrowed(); if (!accessError) hit0.invalidConfig = true;
    m.owner.encodeView(m.view(0, { hit0 }));
    const done = m.owner.afterSubmit(e); await flush();
    if (accessError) m.readbacks()[0].badRange = Error('readback access failure');
    m.readbacks()[0].resolve(); await done;
    assert.equal(m.observations[0].value, true); assert.equal(m.observations[0].details.unknown, true); await m.owner.close();
  }
});

test('multiple map failures settle all siblings before one unknown-positive observation', async () => {
  const m = mock({ behaviors: [{ deferred: true }, { deferred: true }] }), e = m.encoder();
  m.owner.beginSample(e, 2); m.owner.encodeView(m.view()); m.owner.encodeView(m.view(1, { viewOffsetX: 257 }));
  const done = m.owner.afterSubmit(e); await flush();
  assert.throws(() => m.owner.encodeView(m.view()), /encoding sample/);
  m.readbacks()[0].reject(false); await flush();
  assert.equal(m.observations.length, 0); assert.equal(m.owner.busy, true);
  assert.ok(m.buffers.every(b => b.destroys === 0));
  m.readbacks()[1].reject(null); await done;
  assert.equal(m.observations.length, 1); assert.equal(m.observations[0].value, true);
  assert.equal(m.observations[0].details.unknown, true); assert.match(m.observations[0].details.reason, /false; null/);
  await m.owner.close(); assert.ok(m.buffers.every(b => b.destroys === 1));
});

test('abort/close drain pending maps, suppress late callbacks and enforce encoder ownership', async () => {
  for (const close of [false, true]) {
    const m = mock({ behaviors: [{ deferred: true }, { deferred: true }] }), e = m.encoder();
    m.owner.beginSample(e, 2); m.owner.encodeView(m.view()); m.owner.encodeView(m.view(1, { viewOffsetX: 257 }));
    const mapping = m.owner.afterSubmit(e); await flush();
    assert.throws(() => m.owner.abort(m.encoder()), /mismatch/);
    if (close) { const drain = m.owner.close(); assert.equal(m.owner.close(), drain); await drain; }
    else await m.owner.abort(e);
    await mapping; assert.equal(m.observations.length, 0); assert.equal(m.owner.busy, false);
    assert.ok(m.readbacks().every(b => b.mapState === 'unmapped'));
    if (!close) { const next = m.encoder(); m.owner.beginSample(next, 1); await m.owner.abort(next); await m.owner.close(); }
    assert.ok(m.buffers.every(b => b.destroys === 1)); assert.throws(() => m.owner.beginSample(m.encoder(), 1), /closed/);
  }
});

test('encoding abort and concurrency/slot reuse reject without mapping or late publication', async () => {
  const m = mock(), e = m.encoder(); m.owner.beginSample(e, 1); m.owner.encodeView(m.view());
  assert.throws(() => m.owner.beginSample(m.encoder(), 1), /busy/);
  assert.throws(() => m.owner.encodeView(m.view()), /slot/);
  await m.owner.abort(e); assert.equal(m.readbacks()[0].maps, 0); assert.equal(m.observations.length, 0);
  assert.throws(() => m.owner.beginSample(e, 1), /encoder/);
  const other = m.encoder(); m.owner.beginSample(other, 1); await m.owner.close();
  assert.equal(m.observations.length, 0); assert.ok(m.buffers.every(b => b.destroys === 1));
});

test('limits and partial allocations fail before negative publication and clean owned resources', async () => {
  for (const limits of [{ maxBufferSize: 40 }, { maxStorageBufferBindingSize: 16 }, { maxUniformBufferBindingSize: 32 },
    { maxTextureDimension2D: 256 }, { maxComputeWorkgroupsPerDimension: 16 }, { maxStorageTexturesPerShaderStage: 1 }]) {
    const m = mock({ limits }), e = m.encoder(); m.owner.beginSample(e, 1);
    assert.throws(() => m.owner.encodeView(m.view()), /limits/); assert.equal(m.buffers.length, 0);
    await m.owner.afterSubmit(e); assert.equal(m.observations[0].value, true); await m.owner.close();
  }
  for (const options of [{ failBuffer: 2 }, { failBuffer: 3 }, { failGroup: true }]) {
    const m = mock(options), e = m.encoder(); m.owner.beginSample(e, 1);
    assert.throws(() => m.owner.encodeView(m.view()), /failure/); assert.ok(m.buffers.every(b => b.destroys === 1));
    await m.owner.afterSubmit(e); assert.equal(m.observations[0].value, true); await m.owner.close();
    assert.ok(m.buffers.every(b => b.destroys === 1));
  }
});

test('bounded mapping timeout cancels/drains pending maps and publishes unknown positive', async () => {
  const m = mock({ behaviors: [{ deferred: true }] }); await m.owner.close();
  const observations = [], owner = createTransmissionDemandObserver({ device: m.device, runtime, timeoutMs: 5,
    onObservation: (value, details) => observations.push({ value, details }) });
  const e = m.encoder(); owner.beginSample(e, 1); owner.encodeView(m.view()); await owner.afterSubmit(e);
  assert.equal(observations[0].value, true); assert.match(observations[0].details.reason, /timeout/);
  assert.equal(owner.busy, false); await owner.close(); assert.ok(m.buffers.every(b => b.destroys === 1));
});

test('queue poison and completion marker detect omitted classifier, whole encoder and reused-negative copy', async () => {
  for (const omission of [{ omitClassifier: true }, { omitAll: true }, { omitCopy: true }]) {
    const m = mock(), v = m.view(), first = m.encoder();
    m.owner.beginSample(first, 1); m.owner.encodeView(v); await m.owner.afterSubmit(first);
    assert.equal(m.observations.at(-1).value, false);
    assert.equal(new Uint32Array(m.readbacks()[0].data)[0], 2, 'Successful negative has completion marker, not demand');
    const next = m.encoder(omission); m.owner.beginSample(next, 1); m.owner.encodeView(v);
    const status = new Uint32Array(m.readbacks()[0].data)[0];
    assert.equal(status, omission.omitClassifier ? 0 : 0xffffffff);
    if (omission.omitCopy) assert.equal(new Uint32Array(m.buffers[1].data)[0], 2, 'Classifier ran but its copy was omitted');
    if (omission.omitAll) assert.equal(new Uint32Array(m.buffers[1].data)[0], 2, 'Old demand marker cannot rescue an invalid encoder');
    await m.owner.afterSubmit(next);
    assert.equal(m.observations.at(-1).value, true); assert.equal(m.observations.at(-1).details.unknown, true);
    assert.match(m.observations.at(-1).details.reason, /completion marker/);
    assert.equal(m.buffers.length, 3, 'Reused cohort must not hide omission through fresh allocation');
    const recovery = m.encoder(); m.owner.beginSample(recovery, 1); m.owner.encodeView(v); await m.owner.afterSubmit(recovery);
    assert.equal(m.observations.at(-1).value, false); assert.equal(m.observations.at(-1).details.unknown, false);
    await m.owner.close();
  }
});

test('synchronous observation callback errors reject only after mapping cleanup and clear active state', async () => {
  for (const failure of [Error('observation callback failed'), false]) {
    const m = mock(); await m.owner.close();
    const owner = createTransmissionDemandObserver({ device: m.device, runtime, onObservation() { throw failure; } });
    const e = m.encoder(); owner.beginSample(e, 2);
    owner.encodeView(m.view()); owner.encodeView(m.view(1, { viewOffsetX: 257 }));
    await assert.rejects(owner.afterSubmit(e), error => {
      assert.equal(error, failure); assert.equal(owner.busy, false);
      assert.ok(m.readbacks().every(b => b.mapState === 'unmapped')); return true;
    });
    const next = m.encoder(); owner.beginSample(next, 1); await owner.abort(next); await owner.close();
    assert.ok(m.buffers.every(b => b.destroys === 1));
  }
});

test('returned compiler promises do not own observer map lifetime', async () => {
  const m = mock(); await m.owner.close();
  let finishCompiler, called = 0;
  const compiler = new Promise(resolve => finishCompiler = resolve);
  const owner = createTransmissionDemandObserver({ device: m.device, runtime,
    onObservation() { called++; return compiler; } });
  const e = m.encoder(); owner.beginSample(e, 1); owner.encodeView(m.view()); await owner.afterSubmit(e);
  assert.equal(called, 1); assert.equal(owner.busy, false);
  assert.ok(m.readbacks().every(b => b.mapState === 'unmapped'));
  await owner.close(); finishCompiler(); await compiler;
});

test('telemetry records delivered negative then positive, caching immutable detached snapshots between callbacks', async () => {
  const m = mock(), initial = m.owner.getStatus(), hit0 = borrowed();
  assert.deepEqual(initial, { completed: 0, negative: 0, positive: 0, unknown: 0, last: null });
  assert.ok(Object.isFrozen(initial)); assert.equal(m.owner.getStatus(), initial);
  const first = m.encoder(); m.owner.beginSample(first, 1); m.owner.encodeView(m.view(0, { hit0 }));
  assert.equal(m.owner.getStatus(), initial);
  await m.owner.afterSubmit(first);
  const negative = m.owner.getStatus();
  assert.equal(negative.completed, 1); assert.equal(negative.negative, 1);
  assert.equal(negative.positive, 0); assert.equal(negative.unknown, 0);
  assert.equal(negative.last.needed, false); assert.equal(negative.last.classification, 'negative');
  assert.equal(negative.last.sampleId, 1); assert.equal(negative.last.expectedViews, 1);
  assert.equal(negative.last.observedViews, 1); assert.ok(Object.isFrozen(negative.last));
  assert.equal(m.owner.getStatus(), negative);
  assert.throws(() => { negative.completed = 99; }, TypeError);
  assert.throws(() => { negative.last.needed = true; }, TypeError);
  hit0.words = [1];
  const second = m.encoder(); m.owner.beginSample(second, 1); m.owner.encodeView(m.view(0, { hit0 }));
  await m.owner.afterSubmit(second);
  const positive = m.owner.getStatus();
  assert.equal(positive.completed, 2); assert.equal(positive.negative, 1); assert.equal(positive.positive, 1);
  assert.equal(positive.unknown, 0); assert.equal(positive.last.needed, true);
  assert.equal(positive.last.classification, 'positive'); assert.equal(positive.last.sampleId, 2);
  assert.equal(negative.completed, 1); assert.equal(negative.last.needed, false);
  assert.equal(initial.completed, 0); assert.equal(initial.last, null);
  await m.owner.close(); assert.equal(m.owner.getStatus(), positive);
});

test('telemetry excludes encoding/mapping cancellation and close, but counts delivered unknown conservatively', async () => {
  const m = mock({ behaviors: [{ deferred: true }] }), initial = m.owner.getStatus();
  let e = m.encoder(); m.owner.beginSample(e, 1); m.owner.encodeView(m.view());
  await m.owner.abort(e); assert.equal(m.owner.getStatus(), initial);
  e = m.encoder(); m.owner.beginSample(e, 1); m.owner.encodeView(m.view());
  const pending = m.owner.afterSubmit(e); await flush();
  await m.owner.abort(e); await pending; assert.equal(m.owner.getStatus(), initial);
  e = m.encoder(); m.owner.beginSample(e, 2); m.owner.encodeView(m.view());
  await m.owner.afterSubmit(e);
  const unknown = m.owner.getStatus();
  assert.equal(unknown.completed, 1); assert.equal(unknown.unknown, 1);
  assert.equal(unknown.positive, 0); assert.equal(unknown.negative, 0);
  assert.equal(unknown.last.unknown, true); assert.equal(unknown.last.needed, true);
  assert.equal(unknown.last.classification, 'unknown'); assert.match(unknown.last.reason, /Missing expected primary view/);
  assert.equal(unknown.last.expectedViews, 2); assert.equal(unknown.last.observedViews, 1);
  assert.equal(unknown.last.sampleId, 3);
  e = m.encoder(); m.owner.beginSample(e, 1); await m.owner.close();
  assert.equal(m.owner.getStatus(), unknown);
  assert.equal(m.observations.length, 1);
});

test('telemetry remains unchanged for closed pending maps; delivered callback throws still count and details are bounded', async () => {
  const m = mock({ behaviors: [{ deferred: true }] }), first = m.encoder(), initial = m.owner.getStatus();
  m.owner.beginSample(first, 1); m.owner.encodeView(m.view());
  const pending = m.owner.afterSubmit(first); await flush(); await m.owner.close(); await pending;
  assert.equal(m.owner.getStatus(), initial);
  const next = mock({ behaviors: [{ deferred: true }] }); await next.owner.close();
  let seenStatus, calls = 0;
  const owner = createTransmissionDemandObserver({ device: next.device, runtime, onObservation(needed, details) {
    calls++; seenStatus = owner.getStatus();
    assert.equal(needed, true); assert.ok(details.reason.length > 2048);
    throw 0;
  } });
  const e = next.encoder(); owner.beginSample(e, 1); owner.encodeView(next.view());
  const done = owner.afterSubmit(e); await flush();
  next.readbacks()[0].badRange = Error('x'.repeat(4096)); next.readbacks()[0].resolve();
  await assert.rejects(done, error => error === 0); await owner.close();
  assert.equal(calls, 1); assert.equal(seenStatus.completed, 1); assert.equal(seenStatus.unknown, 1);
  assert.equal(seenStatus.last.reason.length, 2048); assert.equal(seenStatus.last.needed, true);
  assert.ok(next.readbacks().every(buffer => buffer.mapState === 'unmapped'));
});
