import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebGPUOpticalTemporalOwner } from '../rhi/webgpu-optical-temporal-owner.mjs';

globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2 };
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, STORAGE_BINDING: 2, COPY_SRC: 4 };
globalThis.GPUShaderStage = { COMPUTE: 4 };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const frame = (generation = 1, extra = {}) => ({ generation, viewId: 'mono', sceneEpoch: 1,
  opticsEpoch: 2, transportEpoch: 3, originEpoch: 4, ...extra });
function fake() {
  const created = [], calls = [], writes = [], fences = [], loss = deferred(); let pause, failDispatch = false;
  const own = d => { const r = { ...d, destroyed: 0, destroy() { this.destroyed++; }, createView() { return { texture: this }; } }; created.push(r); return r; };
  const device = { lost: loss.promise, limits: { maxTextureDimension2D: 4096 }, queue: {
    writeBuffer(buffer, offset, bytes) { writes.push({ buffer, offset, bytes: Uint8Array.from(bytes) }); calls.push('upload'); },
    submit() { calls.push('submit'); }, onSubmittedWorkDone() { const f = deferred(); fences.push(f); calls.push('fence'); return f.promise; },
  }, createShaderModule(d) { calls.push('module'); return { ...d, getCompilationInfo: async () => ({ messages: [] }) }; },
  createBindGroupLayout(d) { return d; }, createPipelineLayout(d) { return d; }, createBindGroup(d) { return d; },
  async createComputePipelineAsync(d) { calls.push('pipeline'); if (pause) { const p = pause; pause = null; await p.promise; } return d; },
  createTexture(d) { calls.push('texture'); return own({ ...d, width: d.size[0], height: d.size[1] }); },
  createBuffer(d) { calls.push('buffer'); return own(d); } };
  const encoder = () => ({ passes: [], beginComputePass() {
    const p = { ended: false, setPipeline(value) { this.pipeline = value; }, setBindGroup(index, value) { assert.equal(index, 0); this.group = value; },
      dispatchWorkgroups(...value) { if (failDispatch) throw Error('mock dispatch failure'); this.dispatch = value; }, end() { this.ended = true; } };
    this.passes.push(p); return p;
  } });
  const inputs = (width = 4, height = 3) => Object.fromEntries(['sample', 'guide', 'normal', 'motion', 'reactive'].map((name, i) => [name,
    { format: ['rgba16float', 'rgba32float', 'rgba16float', 'rgba16float', 'rgba8unorm'][i], width, height,
      usage: GPUTextureUsage.TEXTURE_BINDING, createView() { return { texture: this }; } }]));
  const settle = async () => { fences.splice(0).forEach(f => f.resolve()); await tick(); };
  const dispose = async owner => { const done = owner.dispose(); await settle(); await done; };
  return { device, created, calls, writes, fences, encoder, inputs, settle, dispose,
    pausePipeline() { const p = deferred(); pause = p; return p; }, failDispatch() { failDispatch = true; },
    async lose() { loss.resolve({ reason: 'destroyed' }); await tick(); } };
}
const make = (f, options = {}) => createWebGPUOpticalTemporalOwner({ device: f.device, ...options });
function sparseInputs(f) {
  const inputs = f.inputs(), texture = (width, height, format) => ({ width, height, format,
    usage: GPUTextureUsage.TEXTURE_BINDING, createView() { return { texture: this }; } });
  return { ...inputs, physicalDemand: texture(1, 1, 'r32uint'), fallback: texture(4, 3, 'rgba16float') };
}
async function ready(f, options) { const owner = make(f, options); await owner.prepare({ enabled: true }); await owner.configure({ width: 4, height: 3 }); return owner; }
function encode(owner, f, generation = 1, extra = {}) {
  const encoder = f.encoder(), inputs = f.inputs();
  const ticket = owner.encode({ encoder, frame: frame(generation), inputs, supportReady: true,
    primaryOwner: 'ray-aperture', lateRaster: false, ...extra });
  return { ticket, encoder, inputs };
}
async function submit(owner, f, ticket) { f.device.queue.submit([]); const done = ticket.afterSubmit(Promise.resolve(null)); await f.settle(); await done; }

test('sparse sampling borrows distinct provenance/fallback without extra owned payload or dense ABI changes', async () => {
  const f = fake(), owner = await ready(f, { sampling: 'sparse' });
  assert.equal(owner.getStatus().sampling, 'sparse'); assert.equal(owner.getStatus().retainedBytes, 4 * 3 * 96);
  const inputs = sparseInputs(f), { ticket, encoder } = encode(owner, f, 1, { inputs });
  assert.equal(encoder.passes[0].group.entries.find(e => e.binding === 14).resource.texture, inputs.physicalDemand);
  assert.equal(encoder.passes[1].group.entries.find(e => e.binding === 3).resource.texture, inputs.fallback);
  assert.equal(encoder.passes[1].group.entries.find(e => e.binding === 4).resource.texture, inputs.physicalDemand);
  ticket.discard(); await f.dispose(owner);
  assert.equal(inputs.physicalDemand.destroyed, undefined); assert.equal(inputs.fallback.destroyed, undefined);
  const d = fake(), dense = await ready(d);
  assert.throws(() => encode(dense, d, 1, { inputs: sparseInputs(d) }), /explicit sparse/); await d.dispose(dense);
});

test('sparse inputs reject aliases, formats and extents before uploads or commands', async () => {
  const f = fake(), owner = await ready(f, { sampling: 'sparse' });
  for (const change of [i => { delete i.fallback; }, i => { i.fallback = i.sample; }, i => { i.physicalDemand = i.guide; },
    i => { i.physicalDemand.width = 2; }, i => { i.physicalDemand.format = 'rgba8unorm'; }, i => { i.fallback.width = 3; },
    i => { i.fallback.usage = 0; }, i => { i.fallback.sampleCount = 2; }]) {
    const inputs = sparseInputs(f); change(inputs); const before = f.calls.length;
    assert.throws(() => encode(owner, f, 1, { inputs }), /demand.*fallback/); assert.equal(f.calls.length, before);
  }
  await f.dispose(owner);
});

test('Off allocates/compiles nothing, readiness/timings persist across demand and configuration is exact', async () => {
  const f = fake(), owner = make(f), off = owner.prepare();
  assert.equal(f.created.length, 0); assert.equal(f.calls.includes('module'), false);
  assert.throws(() => owner.prepare({ enabled: true }), /transition/);
  await f.settle(); assert.equal(await off, false);
  assert.equal(await owner.prepare({ enabled: true }), true);
  const times = owner.getStatus().stages.map(s => s.milliseconds);
  assert.ok(times.every(t => Number.isFinite(t) && t >= 0)); assert.ok(owner.getStatus().stages.every(s => s.state === 'ready'));
  await owner.configure({ width: 4, height: 3 }); assert.equal(owner.getStatus().retainedBytes, 4 * 3 * 96);
  assert.equal(f.created.length, 9); await owner.configure({ width: 4, height: 3 }); assert.equal(f.created.length, 9);
  const disabled = owner.prepare({ enabled: false }); assert.ok(f.created.every(r => r.destroyed === 0)); await f.settle(); await disabled;
  assert.equal(owner.getStatus().retainedBytes, 0);
  await owner.prepare({ enabled: true }); assert.equal(f.calls.filter(c => c === 'pipeline').length, 2);
  assert.deepEqual(owner.getStatus().stages.map(s => s.milliseconds), times); await f.dispose(owner);
});

test('budget admission reserves 96B/pixel plus every 32B in-flight slot with no implicit reduction', async () => {
  const f = fake(), owner = make(f, { maxRetainedBytes: 4 * 3 * 96 + 3 * 32 - 1 });
  await owner.prepare({ enabled: true });
  await assert.rejects(owner.configure({ width: 4, height: 3 }), /budget/); assert.equal(f.created.length, 0);
  await owner.configure({ width: 4, height: 2 }); assert.deepEqual(owner.getStatus().size, [4, 2]);
  assert.equal(owner.getStatus().retainedBytes, 4 * 2 * 96); await f.dispose(owner);
});

test('immutable per-frame 32B writes, submit-only commits and alternating history bindings', async () => {
  const f = fake(), owner = await ready(f), first = encode(owner, f);
  assert.equal(first.ticket.historyValid, false); assert.equal(owner.getStatus().previousGeneration, null);
  assert.equal(f.writes.length, 1); assert.equal(f.writes[0].bytes.length, 32);
  assert.equal(new Uint32Array(f.writes[0].bytes.buffer)[3], 0);
  assert.equal(first.encoder.passes.length, 2); assert.ok(first.encoder.passes.every(p => p.ended));
  assert.equal(first.encoder.passes[0].group.entries[10].resource.texture, first.ticket.mean);
  const written = f.writes[0].bytes.slice(); first.ticket.packet.fill(255); assert.deepEqual(f.writes[0].bytes, written);
  await submit(owner, f, first.ticket); assert.equal(owner.getStatus().previousGeneration, 1);
  assert.equal(owner.getStatus().lastSubmittedGeneration, 1);
  const second = encode(owner, f, 2); assert.equal(second.ticket.historyValid, true);
  assert.equal(second.encoder.passes[0].group.entries[6].resource.texture, first.ticket.mean);
  assert.notEqual(second.ticket.mean, first.ticket.mean);
  assert.equal(new Uint32Array(f.writes[1].bytes.buffer)[3], 1);
  second.ticket.discard(); await f.dispose(owner);
});

test('all four epoch cuts, view changes and generation gaps reset history; motion pose is not an epoch', async () => {
  const f = fake(), owner = await ready(f); let generation = 1, state = frame(1);
  await submit(owner, f, encode(owner, f, 1).ticket);
  for (const key of ['sceneEpoch', 'opticsEpoch', 'transportEpoch', 'originEpoch', 'viewId']) {
    state = { ...state, generation: ++generation, [key]: key === 'viewId' ? 'right' : state[key] + 1 };
    const changed = encode(owner, f, generation, { frame: state }); assert.equal(changed.ticket.historyValid, false);
    await submit(owner, f, changed.ticket);
    state = { ...state, generation: ++generation }; const stable = encode(owner, f, generation, { frame: state });
    assert.equal(stable.ticket.historyValid, true); await submit(owner, f, stable.ticket);
  }
  const gap = encode(owner, f, generation + 2, { frame: { ...state, generation: generation + 2 } });
  assert.equal(gap.ticket.historyValid, false); gap.ticket.discard(); await f.dispose(owner);
});

test('pending tickets block encode/resize/disable; discard abandons history but never commits a generation', async () => {
  const f = fake(), owner = await ready(f), first = encode(owner, f);
  assert.throws(() => encode(owner, f, 2), /not ready/);
  await assert.rejects(owner.configure({ width: 5, height: 3 }), /not ready/);
  assert.throws(() => owner.prepare({ enabled: false }), /Discard or submit/);
  first.ticket.discard(); assert.equal(owner.getStatus().previousGeneration, null); assert.equal(owner.getStatus().lastSubmittedGeneration, -1);
  assert.throws(() => first.ticket.afterSubmit(Promise.resolve(null)), /Encoded ticket/);
  const retry = encode(owner, f); assert.equal(retry.ticket.historyValid, false); await submit(owner, f, retry.ticket);
  const abandoned = encode(owner, f, 2); abandoned.ticket.discard();
  assert.equal(owner.getStatus().previousGeneration, null); assert.equal(owner.getStatus().lastSubmittedGeneration, 1);
  assert.throws(() => encode(owner, f, 1), /increase/);
  const again = encode(owner, f, 2); assert.equal(again.ticket.historyValid, false); again.ticket.discard(); await f.dispose(owner);
});

test('borrowed input/support/ownership/policy violations reject before passes or uniform allocations', async () => {
  const f = fake(), owner = await ready(f);
  const changes = [o => { o.supportReady = false; }, o => { delete o.supportReady; }, o => { o.primaryOwner = 'raster'; },
    o => { o.lateRaster = true; }, o => { delete o.lateRaster; }, o => { o.inputs.motion = o.inputs.normal; },
    o => { o.inputs.guide.format = 'rgba16float'; }, o => { o.inputs.sample.width = 3; }, o => { o.inputs.normal.usage = 0; },
    o => { o.inputs.sample.depthOrArrayLayers = 2; }, o => { o.inputs.sample.sampleCount = 4; },
    o => { o.inputs.sample.dimension = '3d'; }, o => { o.frame.camera = 0; }];
  for (const change of changes) {
    const o = { encoder: f.encoder(), inputs: f.inputs(), frame: frame(), supportReady: true, primaryOwner: 'ray-aperture', lateRaster: false };
    change(o); const count = f.created.length, writes = f.writes.length;
    assert.throws(() => owner.encode(o)); assert.equal(o.encoder.passes.length, 0);
    assert.equal(f.created.length, count); assert.equal(f.writes.length, writes);
  }
  const first = encode(owner, f); await submit(owner, f, first.ticket);
  assert.throws(() => encode(owner, f, 2, { inputs: { ...f.inputs(), sample: first.ticket.output } }), /Distinct/);
  await f.dispose(owner);
});

test('in-flight slots cannot recycle until both validation and fence complete', async () => {
  const f = fake(), owner = await ready(f, { maxInFlightFrames: 2 }), validation = deferred();
  const a = encode(owner, f), jobA = a.ticket.afterSubmit(validation.promise), fenceA = f.fences.shift();
  const b = encode(owner, f, 2), jobB = b.ticket.afterSubmit(Promise.resolve(null)), fenceB = f.fences.shift();
  assert.equal(owner.getStatus().retainedBytes, 4 * 3 * 96 + 64);
  const rejected = f.encoder(); assert.throws(() => encode(owner, f, 3, { encoder: rejected }), /in-flight/); assert.equal(rejected.passes.length, 0);
  fenceA.resolve(); await tick(); assert.throws(() => encode(owner, f, 3), /in-flight/);
  validation.resolve(null); await jobA;
  const c = encode(owner, f, 3); assert.equal(f.writes[2].buffer, f.writes[0].buffer); c.ticket.discard();
  fenceB.resolve(); await jobB; await f.dispose(owner);
});

test('resize awaits submitted jobs and destroys/reallocates only after validation plus fence', async () => {
  const f = fake(), owner = await ready(f), old = [...f.created], validation = deferred();
  const ticket = encode(owner, f).ticket, done = ticket.afterSubmit(validation.promise), gpu = f.fences.shift();
  const resize = owner.configure({ width: 5, height: 3 }); await tick();
  assert.equal(owner.getStatus().changing, true); assert.ok(old.every(r => r.destroyed === 0));
  assert.throws(() => encode(owner, f, 2), /not ready/); assert.throws(() => owner.prepare({ enabled: true }), /transition/);
  gpu.resolve(); await tick(); assert.ok(old.every(r => r.destroyed === 0));
  validation.resolve(null); await done; await resize;
  assert.ok(old.every(r => r.destroyed === 1)); assert.deepEqual(owner.getStatus().size, [5, 3]);
  assert.equal(owner.getStatus().retainedBytes, 5 * 3 * 96); assert.equal(owner.getStatus().lastSubmittedGeneration, 1);
  await f.dispose(owner);
});

test('validation rejection quarantines resources and prevents reuse until safe disposal fence', async () => {
  const f = fake(), owner = await ready(f), validation = deferred();
  const ticket = encode(owner, f).ticket, done = ticket.afterSubmit(validation.promise), gpu = f.fences.shift();
  validation.reject(Error('mock validation rejected')); await assert.rejects(done, /validation rejected/);
  assert.ok(f.created.every(r => r.destroyed === 0)); assert.throws(() => encode(owner, f, 2), /unavailable/);
  const dispose = owner.dispose(); assert.ok(f.created.every(r => r.destroyed === 0));
  gpu.resolve(); await f.settle(); await dispose;
  assert.ok(f.created.every(r => r.destroyed === 1)); assert.equal(owner.getStatus().retainedBytes, 0);
});

test('failed work/disposal fences do not authorize destruction; actual device loss releases quarantine', async () => {
  const f = fake(), owner = await ready(f), ticket = encode(owner, f).ticket;
  const done = ticket.afterSubmit(Promise.resolve(null)); f.fences.shift().reject(Error('mock work fence failed'));
  await assert.rejects(done, /fence failed/); assert.ok(f.created.every(r => r.destroyed === 0));
  assert.throws(() => owner.prepare({ enabled: true }), /unavailable/);
  const dispose = owner.dispose(); f.fences.shift().reject(Error('mock disposal fence failed'));
  await assert.rejects(dispose, /disposal fence failed/); assert.ok(f.created.every(r => r.destroyed === 0));
  await f.lose(); assert.ok(f.created.every(r => r.destroyed === 1)); assert.equal(owner.getStatus().retainedBytes, 0);
});

test('dispose does not wait unused compiler and late pipeline completion cannot publish', async () => {
  const f = fake(), pause = f.pausePipeline(), owner = make(f), preparation = owner.prepare({ enabled: true });
  await tick(); assert.equal(owner.getStatus().stages[0].state, 'compiling');
  const disposal = owner.dispose(); await f.settle(); await disposal;
  assert.equal(f.created.length, 0); pause.resolve(); assert.equal(await preparation, false);
  assert.equal(owner.getStatus().ready, false); assert.equal(owner.getStatus().retainedBytes, 0);
  assert.throws(() => owner.prepare({ enabled: true }), /unavailable/);
});

test('Off/resize cuts preserve lifetime generation monotonicity and allow a fresh consecutive submitted frame', async () => {
  const f = fake(), owner = await ready(f);
  await submit(owner, f, encode(owner, f, 5).ticket);
  const off = owner.prepare({ enabled: false }); await f.settle(); await off;
  assert.equal(owner.getStatus().previousGeneration, null); assert.equal(owner.getStatus().lastSubmittedGeneration, 5);
  await owner.prepare({ enabled: true }); await owner.configure({ width: 4, height: 3 });
  assert.throws(() => encode(owner, f, 5), /increase/);
  const next = encode(owner, f, 6); assert.equal(next.ticket.historyValid, false); await submit(owner, f, next.ticket);
  await owner.configure({ width: 3, height: 3 });
  assert.equal(owner.getStatus().lastSubmittedGeneration, 6); assert.equal(owner.getStatus().previousGeneration, null);
  assert.throws(() => encode(owner, f, 6, { inputs: f.inputs(3, 3) }), /increase/);
  const afterResize = encode(owner, f, 7, { inputs: f.inputs(3, 3) }); assert.equal(afterResize.ticket.historyValid, false);
  afterResize.ticket.discard(); await f.dispose(owner);
});

test('resolved validation error values are failures, and no arena becomes reusable after the fence', async () => {
  const f = fake(), owner = await ready(f), first = encode(owner, f);
  const done = first.ticket.afterSubmit(Promise.resolve(Error('mock validation scope error')));
  await f.settle(); await assert.rejects(done, /validation scope error/);
  assert.equal(owner.getStatus().previousGeneration, null);
  const writes = f.writes.length; assert.throws(() => encode(owner, f, 2), /unavailable/); assert.equal(f.writes.length, writes);
  assert.ok(f.created.every(r => r.destroyed === 0)); await f.dispose(owner);
  assert.ok(f.created.every(r => r.destroyed === 1));
});

test('partial allocation attempts all cleanup and retains failed textures at the nominal pool budget', async () => {
  const f = fake(), owner = make(f); await owner.prepare({ enabled: true });
  const createTexture = f.device.createTexture; let attempts = 0, destroyAttempts = 0, allowDestroy = false;
  f.device.createTexture = d => {
    if (++attempts === 4) throw Error('mock partial allocation');
    const texture = createTexture(d);
    if (attempts === 1) texture.destroy = () => {
      destroyAttempts++; if (!allowDestroy) throw Error('mock texture destroy'); texture.destroyed++;
    };
    return texture;
  };
  await assert.rejects(owner.configure({ width: 4, height: 3 }), /partial allocation/);
  assert.equal(attempts, 4); assert.equal(destroyAttempts, 1);
  assert.deepEqual(f.created.map(r => r.destroyed), [0, 1, 1]);
  assert.equal(owner.getStatus().retainedBytes, 4 * 3 * 96);
  assert.deepEqual(owner.getStatus().size, [4, 3]);
  await assert.rejects(owner.configure({ width: 5, height: 3 }), /unavailable/);
  assert.throws(() => owner.prepare({ enabled: true }), /unavailable/);
  assert.throws(() => encode(owner, f), /unavailable/); assert.equal(attempts, 4);
  const disposal = owner.dispose(); await f.settle(); await assert.rejects(disposal, /partial allocation/);
  assert.equal(destroyAttempts, 2); assert.equal(owner.getStatus().retainedBytes, 4 * 3 * 96);
  assert.deepEqual(f.created.map(r => r.destroyed), [0, 1, 1]);
  allowDestroy = true; await f.lose();
  assert.equal(destroyAttempts, 3); assert.equal(owner.getStatus().retainedBytes, 0);
  assert.ok(f.created.every(r => r.destroyed === 1));
});

test('Off, resize and dispose reject failed texture cleanup without overwriting quarantine', async () => {
  for (const operation of ['off', 'resize', 'dispose']) {
    const f = fake(), owner = await ready(f), resources = [...f.created]; let attempts = 0, allowDestroy = false;
    resources[3].destroy = () => {
      attempts++; if (!allowDestroy) throw Error('mock retained texture'); resources[3].destroyed++;
    };
    const done = operation === 'off' ? owner.prepare({ enabled: false })
      : operation === 'resize' ? owner.configure({ width: 5, height: 3 }) : owner.dispose();
    const rejected = assert.rejects(done, /retained texture/);
    await f.settle(); await rejected;
    assert.equal(attempts, 1); assert.equal(f.created.length, 9);
    assert.equal(owner.getStatus().retainedBytes, 4 * 3 * 96);
    assert.deepEqual(owner.getStatus().size, [4, 3]);
    resources.forEach((r, i) => assert.equal(r.destroyed, i === 3 ? 0 : 1));
    await assert.rejects(owner.configure({ width: 6, height: 3 }), /unavailable/);
    assert.throws(() => owner.prepare({ enabled: true }), /unavailable/);
    assert.equal(f.created.length, 9);
    allowDestroy = true; await f.lose();
    assert.equal(attempts, 2); assert.equal(owner.getStatus().retainedBytes, 0);
    assert.ok(resources.every(r => r.destroyed === 1));
  }
});

test('failed arena destruction remains quarantined and accounted after all textures are released', async () => {
  const f = fake(), owner = await ready(f), ticket = encode(owner, f).ticket;
  ticket.discard(); const buffer = f.writes[0].buffer; let attempts = 0, allowDestroy = false;
  buffer.destroy = () => { attempts++; if (!allowDestroy) throw Error('mock arena destroy'); buffer.destroyed++; };
  const disposal = owner.dispose(); await f.settle(); await assert.rejects(disposal, /arena destroy/);
  assert.equal(attempts, 1); assert.equal(owner.getStatus().retainedBytes, 32);
  assert.equal(owner.getStatus().size, null);
  assert.ok(f.created.filter(r => r !== buffer).every(r => r.destroyed === 1));
  assert.throws(() => encode(owner, f, 2), /unavailable/);
  assert.equal(owner.dispose(), disposal); assert.equal(attempts, 1);
  allowDestroy = true; await f.lose();
  assert.equal(attempts, 2); assert.equal(buffer.destroyed, 1); assert.equal(owner.getStatus().retainedBytes, 0);
  assert.ok(f.created.every(r => r.destroyed === 1));
});

test('dispatch failure ends the pass, abandons the ticket and permanently latches failure', async () => {
  const f = fake(), owner = await ready(f), encoder = f.encoder(); f.failDispatch();
  assert.throws(() => encode(owner, f, 1, { encoder }), /dispatch failure/);
  assert.equal(encoder.passes.length, 1); assert.equal(encoder.passes[0].ended, true);
  assert.equal(owner.getStatus().encoded, false); assert.equal(owner.getStatus().previousGeneration, null);
  assert.equal(owner.getStatus().lastSubmittedGeneration, -1);
  assert.equal(owner.getStatus().retainedBytes, 4 * 3 * 96 + 32);
  const creations = f.created.length, writes = f.writes.length;
  assert.throws(() => owner.prepare({ enabled: true }), /unavailable/);
  await assert.rejects(owner.configure({ width: 5, height: 3 }), /unavailable/);
  assert.throws(() => encode(owner, f), /unavailable/);
  assert.equal(f.created.length, creations); assert.equal(f.writes.length, writes);
  assert.ok(f.created.every(r => r.destroyed === 0));
  await f.dispose(owner); assert.ok(f.created.every(r => r.destroyed === 1));
  assert.equal(owner.getStatus().retainedBytes, 0);
});

test('non-callable then properties cannot commit a ticket or start its completion fence', async () => {
  const f = fake(), owner = await ready(f), { ticket } = encode(owner, f);
  const calls = f.calls.length;
  for (const invalid of [undefined, null, {}, { then: true }, { then: 1 }, { then: 'callable' }]) {
    assert.throws(() => ticket.afterSubmit(invalid), /explicit submission validation/);
    assert.equal(owner.getStatus().encoded, true); assert.equal(owner.getStatus().inFlight, 0);
    assert.equal(owner.getStatus().previousGeneration, null); assert.equal(owner.getStatus().lastSubmittedGeneration, -1);
    assert.equal(f.calls.length, calls);
  }
  await submit(owner, f, ticket); assert.equal(owner.getStatus().lastSubmittedGeneration, 1);
  await f.dispose(owner);
});
