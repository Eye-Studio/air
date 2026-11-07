import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebGPUApertureIntegrationOwner } from '../rhi/webgpu-aperture-integration-owner.mjs';

globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, STORAGE_BINDING: 2, COPY_SRC: 4, COPY_DST: 8 };
globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, COPY_SRC: 4, STORAGE: 8 };
globalThis.GPUShaderStage = { COMPUTE: 4 };
const tick = () => new Promise(resolve => setImmediate(resolve));
const factories = { accumulate: () => 'mock accumulate', resolve: () => 'mock resolve' };

function fake() {
  const calls = [], owned = [], writes = [], fences = [];
  let id = 0, lost = false, loseDevice, failCopy = false, failDispatch = false;
  const loss = new Promise(resolve => { loseDevice = resolve; });
  const resource = descriptor => {
    const r = { ...descriptor, id: ++id, destroyed: 0, views: 0, destroy() { this.destroyed++; },
      createView(options) { this.views++; return { texture: this, options }; } };
    owned.push(r); return r;
  };
  const device = {
    lost: loss, limits: { minUniformBufferOffsetAlignment: 256, maxTextureDimension2D: 4096, maxBufferSize: 16 * 1024 ** 2 },
    queue: {
      writeBuffer(buffer, offset, bytes) { calls.push('upload'); writes.push({ buffer, offset, bytes: Uint8Array.from(bytes) }); },
      submit(encoders) { calls.push('submit'); assert.ok(encoders.every(e => e.finished)); },
      onSubmittedWorkDone() {
        calls.push('fence');
        if (lost) return Promise.reject(Error('device lost'));
        return new Promise((resolve, reject) => fences.push({ resolve, reject }));
      },
    },
    createShaderModule(d) { calls.push('module'); return { descriptor: d, getCompilationInfo: async () => ({ messages: [] }) }; },
    createBindGroupLayout(d) { return d; }, createPipelineLayout(d) { return d; },
    async createComputePipelineAsync(d) { calls.push('pipeline'); return { descriptor: d }; },
    createTexture(d) { calls.push('texture'); return resource({ ...d, width: d.size[0], height: d.size[1] }); },
    createBuffer(d) { calls.push('buffer'); return resource(d); },
    createBindGroup(d) { calls.push('group'); return d; },
  };
  const encoder = () => ({ passes: [], copies: [], finished: false,
    copyTextureToTexture(source, destination, size) {
      if (failCopy) throw Error('mock copy failure');
      this.copies.push({ source, destination, size });
    },
    beginComputePass(d) {
      const p = { label: d.label, ended: false,
        setPipeline(pipeline) { this.pipeline = pipeline; },
        setBindGroup(index, group, offsets) { assert.equal(index, 0); this.group = group; this.offsets = [...offsets]; },
        dispatchWorkgroups(...size) { if (failDispatch) throw Error('mock dispatch failure'); this.size = size; },
        end() { this.ended = true; } };
      this.passes.push(p); return p;
    },
    finish() { this.finished = true; return this; },
  });
  const external = () => {
    const t = (format, width, height, usage) => ({ format, width, height, usage, createView: () => ({}) });
    return { original: t('rgba16float', 32, 24, 1), target: t('rgba16float', 32, 24, 2),
      sample: t('rgba16float', 32, 24, 1), demand: t('r32uint', 3, 3, 4),
      viewRect: [3, 0, 21, 17], inputRect: [11, 8, 13, 9], outputRect: [4, 2, 13, 9] };
  };
  const settle = async () => { await tick(); fences.splice(0).forEach(f => f.resolve()); await tick(); };
  const dispose = async owner => { const promise = owner.dispose(); await settle(); await settle(); await promise; };
  return { device, calls, owned, writes, fences, encoder, external, settle, dispose,
    lose: async () => { lost = true; loseDevice({ reason: 'destroyed' }); await tick(); await tick(); },
    failCopy: value => { failCopy = value; }, failDispatch: value => { failDispatch = value; } };
}
const make = (f, options = {}) => createWebGPUApertureIntegrationOwner({ device: f.device, shaderFactories: factories,
  capacity: [16, 16], maxPacketsPerFrame: 16, ...options });
async function ready(f, options) { const owner = make(f, options); assert.equal(await owner.prepare({ enabled: true }), true); return owner; }
function tile(owner, f, encoder, generation = 0, sampleCount = 3) {
  const external = f.external(); owner.beginFrame({ encoder, generation });
  const token = owner.beginTile({ ...external, enabled: true, key: 'tile', sampleCount });
  return { external, token };
}
function finishTile(owner, token, sample, count) {
  for (let sampleIndex = 0; sampleIndex < count; sampleIndex++) owner.accumulate({ tile: token, sample, sampleIndex });
  owner.resolveTile(token);
}

test('Off is allocation/compile/upload free and stable compilation is cached', async () => {
  const f = fake(), owner = make(f);
  assert.equal(await owner.prepare(), false); assert.deepEqual(f.calls, []);
  const e = f.encoder(); owner.beginFrame({ encoder: e, generation: 0 });
  assert.equal(owner.beginTile({ enabled: false }), null); assert.equal(owner.sealFrame(), false);
  f.device.queue.submit([e.finish()]); owner.afterSubmit();
  assert.equal(owner.getStatus().retainedBytes, 0); assert.deepEqual(f.writes, []);
  await owner.prepare({ enabled: true }); const times = owner.getStatus().stages.map(s => s.milliseconds);
  await owner.prepare({ enabled: false }); await owner.prepare({ enabled: true });
  assert.equal(f.calls.filter(c => c === 'pipeline').length, 2);
  assert.deepEqual(owner.getStatus().stages.map(s => s.milliseconds), times);
  await f.dispose(owner);
});

test('one contiguous arena upload preserves immutable dynamic slots and cached ping-pong groups', async () => {
  const f = fake(), owner = await ready(f), e = f.encoder();
  const { external, token } = tile(owner, f, e, 7, 4);
  finishTile(owner, token, external.sample, 4);
  assert.equal(f.writes.length, 0); assert.equal(owner.getStatus().encodedPackets, 5);
  assert.equal(owner.getStatus().encodedGroups, 3);
  assert.equal(owner.getStatus().poolBytes, 16 * 16 * 32 + 2 * 2 * 4);
  assert.equal(owner.getStatus().cpuStagingBytes, 16 * 256);
  assert.equal(owner.sealFrame(), true); assert.equal(f.writes.length, 1);
  const write = f.writes[0]; assert.equal(write.bytes.length, 5 * 256);
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(e.passes[i].offsets, [i * 256]); assert.ok(e.passes[i].ended);
    assert.deepEqual(e.passes[i].size, [2, 2]);
    const words = new Uint32Array(write.bytes.buffer, i * 256, 12);
    assert.deepEqual([...words.slice(0, 4)], external.inputRect);
    assert.deepEqual([...words.slice(4, 8)], external.outputRect);
    assert.deepEqual([...words.slice(8)], [i === 4 ? 3 : i, 1, 4, 0]);
    assert.equal(e.passes[i].group.entries[0].resource.size, 48);
  }
  assert.equal(e.passes[0].group, e.passes[2].group); assert.equal(e.passes[1].group, e.passes[3].group);
  assert.notEqual(e.passes[0].group.entries[2].resource.texture, e.passes[0].group.entries[4].resource.texture);
  const copy = e.copies[0]; assert.deepEqual(copy.source.origin, [1, 1, 0]); assert.deepEqual(copy.size, [2, 2, 1]);
  assert.equal(copy.source.texture, external.demand);
  assert.equal(copy.destination.texture.format, 'r32uint'); assert.equal(copy.destination.texture.usage & GPUTextureUsage.COPY_DST, 8);
  assert.throws(() => owner.sealFrame(), /not open/);
  f.device.queue.submit([e.finish()]); owner.afterSubmit(); await f.settle();
  assert.ok(f.calls.indexOf('upload') < f.calls.indexOf('submit')); assert.ok(f.calls.indexOf('submit') < f.calls.indexOf('fence'));
  await f.dispose(owner); assert.equal(owner.getStatus().retainedBytes, 0); f.owned.forEach(r => assert.equal(r.destroyed, 1));
});

test('strict sequence, opaque token identity, sealing and generation guards reject misuse', async () => {
  const f = fake(), owner = await ready(f), e = f.encoder();
  const { external, token } = tile(owner, f, e, 10, 2);
  assert.throws(() => owner.beginFrame({ encoder: e, generation: 11 }), /already open/);
  assert.throws(() => owner.afterSubmit(), /Seal/);
  assert.throws(() => owner.resolveTile(token), /incomplete/);
  assert.throws(() => owner.sealFrame(), /incomplete/);
  assert.throws(() => owner.dispose(), /Submit or discard/);
  assert.throws(() => owner.accumulate({ tile: { ...token }, sample: external.sample, sampleIndex: 0 }), /Stale/);
  assert.throws(() => owner.accumulate({ tile: token, sample: external.sample, sampleIndex: 1 }), /order/);
  owner.accumulate({ tile: token, sample: external.sample, sampleIndex: 0 });
  assert.throws(() => owner.accumulate({ tile: token, sample: external.sample, sampleIndex: 0 }), /order/);
  owner.accumulate({ tile: token, sample: external.sample, sampleIndex: 1 }); owner.resolveTile(token);
  assert.throws(() => owner.resolveTile(token), /Stale/); owner.sealFrame();
  f.device.queue.submit([e.finish()]); owner.afterSubmit();
  assert.throws(() => owner.beginFrame({ encoder: f.encoder(), generation: 10 }), /fresh/);
  assert.throws(() => owner.beginFrame({ encoder: f.encoder(), generation: 9 }), /fresh/);
  owner.beginFrame({ encoder: f.encoder(), generation: 11 });
  assert.throws(() => owner.accumulate({ tile: token, sample: external.sample, sampleIndex: 0 }), /Stale/);
  owner.discardFrame(); await f.settle(); await f.dispose(owner);
});

test('bad rectangles/mask/alignment/texture contracts reject before allocating or dispatching', async () => {
  const f = fake(), owner = await ready(f), e = f.encoder(), external = f.external();
  owner.beginFrame({ encoder: e, generation: 0 }); const before = f.owned.length;
  const base = { ...external, enabled: true, key: 'bad', sampleCount: 2 };
  for (const delta of [
    { inputRect: [12, 8, 12, 9], outputRect: [4, 2, 12, 9] },
    { inputRect: [3, 0, 17, 9], outputRect: [0, 0, 17, 9] },
    { inputRect: [19, 8, 13, 9] }, { inputRect: Array(4) }, { viewRect: null },
    { outputRect: [30, 0, 13, 9] }, { outputRect: [0, 0, 12, 9] },
    { demand: { ...external.demand, width: 4 } }, { demand: { ...external.demand, usage: 1 } },
    { original: { ...external.original, format: 'rgba32float' } }, { target: external.original },
    { sampleCount: 0 }, { sampleCount: 65 },
  ]) assert.throws(() => owner.beginTile({ ...base, ...delta }));
  assert.equal(f.owned.length, before); assert.equal(e.copies.length, 0); assert.equal(e.passes.length, 0);
  owner.discardFrame(); await f.dispose(owner);
});

test('tile overlap and duplicate keys reject while disjoint output tiles share one upload', async () => {
  const f = fake(), owner = await ready(f), e = f.encoder();
  const { external, token } = tile(owner, f, e, 0, 1); finishTile(owner, token, external.sample, 1);
  const base = { ...external, enabled: true, sampleCount: 1 };
  assert.throws(() => owner.beginTile({ ...base, key: 'tile' }), /duplicated/);
  assert.throws(() => owner.beginTile({ ...base, key: 'overlap' }), /Overlapping/);
  const second = owner.beginTile({ ...base, key: 'other', inputRect: [3, 0, 8, 8], outputRect: [20, 12, 8, 8] });
  finishTile(owner, second, external.sample, 1); owner.sealFrame();
  assert.equal(e.copies.length, 2); assert.equal(f.writes.length, 1); assert.equal(f.writes[0].bytes.length, 4 * 256);
  f.device.queue.submit([e.finish()]); owner.afterSubmit(); await f.settle(); await f.dispose(owner);
});

test('packet/retained/tile budgets fail before copy or dispatch', async () => {
  for (const options of [{ maxPacketsPerFrame: 2 }, { maxRetainedBytes: 1 }]) {
    const f = fake(), owner = await ready(f, options), e = f.encoder();
    owner.beginFrame({ encoder: e, generation: 0 });
    assert.throws(() => owner.beginTile({ ...f.external(), enabled: true, key: 'x', sampleCount: 2 }), /budget/);
    assert.equal(e.copies.length, 0); assert.equal(e.passes.length, 0); assert.equal(f.writes.length, 0);
    assert.equal(owner.getStatus().retainedBytes, 0); owner.discardFrame(); await f.dispose(owner);
  }
  const f = fake(), owner = await ready(f, { maxTilesPerFrame: 1 }), e = f.encoder();
  const { external, token } = tile(owner, f, e, 0, 1); finishTile(owner, token, external.sample, 1);
  assert.throws(() => owner.beginTile({ ...external, enabled: true, key: 'next', sampleCount: 1 }), /budget/);
  assert.equal(e.copies.length, 1); owner.discardFrame(); await f.dispose(owner);
});

test('in-flight arenas cannot be reused before fence and are reused after it', async () => {
  const f = fake(), owner = await ready(f, { maxInFlightFrames: 1 }), e = f.encoder();
  const { external, token } = tile(owner, f, e, 1, 1); finishTile(owner, token, external.sample, 1); owner.sealFrame();
  const arena = f.writes[0].buffer; f.device.queue.submit([e.finish()]); owner.afterSubmit();
  assert.equal(owner.getStatus().pendingArenas, 1);
  const next = f.encoder(); owner.beginFrame({ encoder: next, generation: 2 });
  assert.throws(() => owner.beginTile({ ...external, enabled: true, key: 'pending', sampleCount: 1 }), /in-flight/);
  assert.equal(next.copies.length, 0); await f.settle();
  const retry = owner.beginTile({ ...external, enabled: true, key: 'pending', sampleCount: 1 });
  finishTile(owner, retry, external.sample, 1); owner.sealFrame(); assert.equal(f.writes[1].buffer, arena);
  owner.discardFrame(); await f.dispose(owner);
});

test('discard retries the same generation without implicit uploads; encoding errors require abandonment', async () => {
  const f = fake(), owner = await ready(f), e = f.encoder();
  const { external, token } = tile(owner, f, e, 5, 1);
  f.failDispatch(true); assert.throws(() => owner.accumulate({ tile: token, sample: external.sample, sampleIndex: 0 }), /dispatch failure/);
  assert.ok(e.passes[0].ended); assert.throws(() => owner.sealFrame(), /not open/);
  owner.discardFrame(); assert.equal(f.writes.length, 0); f.failDispatch(false);
  const retryEncoder = f.encoder(), retry = tile(owner, f, retryEncoder, 5, 1);
  finishTile(owner, retry.token, retry.external.sample, 1); owner.sealFrame();
  assert.equal(owner.getStatus().arenas, 1); owner.discardFrame(); await f.dispose(owner);
});

test('failed fence quarantines resources; actual device loss eventually releases them', async () => {
  const f = fake(), owner = await ready(f), e = f.encoder();
  const { external, token } = tile(owner, f, e, 0, 1); finishTile(owner, token, external.sample, 1); owner.sealFrame();
  f.device.queue.submit([e.finish()]); owner.afterSubmit(); await tick();
  assert.equal(f.fences.length, 1); f.fences.shift().reject(Error('mock fence rejected')); await tick();
  assert.equal(owner.getStatus().quarantinedArenas, 1); f.owned.forEach(r => assert.equal(r.destroyed, 0));
  assert.throws(() => owner.beginFrame({ encoder: f.encoder(), generation: 1 }), /unavailable/);
  const disposal = owner.dispose(); const observed = assert.rejects(disposal, /mock fence rejected|dispose fence rejected/);
  await tick(); f.fences.splice(0).forEach(fence => fence.reject(Error('dispose fence rejected'))); await observed;
  f.owned.forEach(r => assert.equal(r.destroyed, 0));
  await f.lose(); assert.equal(owner.getStatus().retainedBytes, 0); f.owned.forEach(r => assert.equal(r.destroyed, 1));
});

test('teardown does not wait for an unused compiler and late completion cannot publish readiness', async () => {
  const f = fake(); let finishCompiler;
  f.device.createComputePipelineAsync = () => new Promise(resolve => { finishCompiler = resolve; });
  const owner = make(f), preparing = owner.prepare({ enabled: true });
  await tick(); assert.equal(typeof finishCompiler, 'function');
  await f.dispose(owner);
  assert.equal(owner.getStatus().closed, true); assert.equal(owner.getStatus().retainedBytes, 0);
  finishCompiler({}); assert.equal(await preparing, false);
  assert.equal(owner.getStatus().ready, false); assert.equal(owner.getStatus().retainedBytes, 0);
  assert.equal(f.calls.filter(c => c === 'module').length, 1);
  assert.equal(f.calls.filter(c => c === 'fence').length, 0);
});

test('late compiler rejection after teardown cannot start the next stage or publish readiness', async () => {
  const f = fake(); let rejectCompiler;
  f.device.createComputePipelineAsync = () => new Promise((resolve, reject) => { rejectCompiler = reject; });
  const owner = make(f), preparing = owner.prepare({ enabled: true });
  const observed = assert.rejects(preparing, /late compiler failure/);
  await tick(); await f.dispose(owner);
  rejectCompiler(Error('late compiler failure')); await observed;
  assert.equal(owner.getStatus().closed, true); assert.equal(owner.getStatus().ready, false);
  assert.equal(owner.getStatus().retainedBytes, 0);
  assert.equal(f.calls.filter(c => c === 'module').length, 1);
  assert.equal(f.calls.filter(c => c === 'fence').length, 0);
});
