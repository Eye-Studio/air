import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createWebGPUOpticalCameraGraph } from '../rhi/webgpu-optical-camera-graph.mjs';

globalThis.GPUBufferUsage = { UNIFORM: 1, STORAGE: 2, COPY_DST: 4 };
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, STORAGE_BINDING: 2, COPY_SRC: 4, COPY_DST: 8 };
globalThis.GPUShaderStage = { COMPUTE: 4 };
const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false,
  cloudTransport: false, lineLighting: false };
const frame = generation => ({ generation, viewId: 'mono', sceneEpoch: 1, opticsEpoch: 1, transportEpoch: 1, originEpoch: 1 });
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
function fake() {
  const calls = [], resources = [], writes = [], pipelines = [], fences = [], loss = deferred();
  let manual = false, paused;
  const own = d => { const r = { ...d, destroyed: 0, destroy() { this.destroyed++; }, createView() { return { texture: this }; } }; resources.push(r); return r; };
  const device = { lost: loss.promise, limits: { maxTextureDimension2D: 16384, minStorageBufferOffsetAlignment: 256,
    maxStorageBufferBindingSize: 128 * 1024 ** 2, maxBufferSize: 2 ** 30 }, queue: {
    writeBuffer(buffer, offset, input) { const bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength).slice(); writes.push({ buffer, offset, bytes }); calls.push('write'); },
    writeTexture() { calls.push('writeTexture'); }, submit() { calls.push('submit'); },
    onSubmittedWorkDone() { calls.push('fence'); if (!manual) return Promise.resolve(); const d = deferred(); fences.push(d); return d.promise; },
  }, createBuffer(d) { calls.push('buffer'); return own(d); },
  createTexture(d) { calls.push('texture'); return own({ ...d, width: d.size[0], height: d.size[1] }); },
  createShaderModule(d) { calls.push('module'); return { ...d, getCompilationInfo: async () => ({ messages: [] }) }; },
  createBindGroupLayout(d) { calls.push('layout'); return d; }, createPipelineLayout(d) { return d; }, createBindGroup(d) { calls.push('group'); return d; },
  async createComputePipelineAsync(d) { calls.push('pipeline'); pipelines.push(d);
    if (paused && (!paused.label || paused.label === d.compute.module.label)) { const p = paused; paused = null; await p.promise; } return d; } };
  const encoder = () => ({ passes: [], beginComputePass() {
    const p = { groups: [], dispatches: [], setPipeline(v) { this.pipeline = v; }, setBindGroup(i, v) { this.groups[i] = v; },
      dispatchWorkgroups(...v) { this.dispatch = v; this.dispatches.push({ pipeline: this.pipeline, groups: this.groups.slice(), dispatch: v }); }, end() { this.ended = true; } };
    this.passes.push(p); return p;
  } });
  const payloadBytes = () => resources.filter(r => !r.destroyed).reduce((s, r) => s + (r.format
    ? r.width * r.height * ({ rgba32float: 16, rgba16float: 8, rgba8unorm: 4, r32uint: 4 })[r.format] : r.size), 0);
  return { device, calls, resources, writes, pipelines, fences, encoder, payloadBytes,
    manual() { manual = true; }, auto() { manual = false; }, pause(label) { paused = deferred(); paused.label = label; return paused; },
    async settle() { fences.splice(0).forEach(f => f.resolve()); await tick(); }, async lose() { loss.resolve({ reason: 'destroyed' }); await tick(); } };
}
const make = (f, extra = {}) => createWebGPUOpticalCameraGraph({ device: f.device, h, params,
  sceneLayout: { borrowed: true }, features: { reflections: false, glossy: false }, width: 17, height: 9,
  capacity: [16, 8], inspect: true, ...extra });
async function ready(f, extra) { const graph = make(f, extra); assert.equal(await graph.prepare({ enabled: true }), true); return graph; }
function input(g, f, generation = 1) {
  const [w, ht] = g.plan.size;
  return { encoder: f.encoder(), sceneGroup: { borrowed: true }, frame: frame(generation), sequence: { sampleIndex: 0, count: 4, seed: 1 },
    guidePolicyBuffer: { size: 16, usage: GPUBufferUsage.UNIFORM }, previousGeometryBuffer: { size: 64, usage: GPUBufferUsage.STORAGE },
    reactivePlan: { frameBytes: new Uint8Array(new Uint32Array([0, 0, w, ht, 2, 2, 16, g.plan.tileMaskWords]).buffer),
      tileBytes: new Uint32Array(g.plan.tileMaskWords) } };
}
const label = pass => pass.pipeline.compute.module.label;
const entry = (pass, group, binding) => pass.groups[group].entries.find(e => e.binding === binding).resource;
async function submit(f, ticket) { f.device.queue.submit([]); const p = ticket.afterSubmit(Promise.resolve(null)); await f.settle(); await p; }

test('presentation borrows the exact pending encoder, central primary and resolved output only once', async () => {
  const f = fake(), g = await ready(f), o = input(g, f), ticket = g.encode(o);
  let captured;
  const request = { presenter: { encode(value) { captured = value; } }, scene: {}, focus: {},
    eyeOffsetX: 0, postDof: false, postTemporal: false, lateRaster: false };
  for (const focus of [ticket.inspection.normal, ticket.inspection.sample, ticket.output, ticket.inspection.mean]) {
    assert.throws(() => ticket.present({ ...request, focus }), /graph-owned history/);
    assert.equal(captured, undefined);
  }
  ticket.present(request);
  assert.equal(captured.encoder, o.encoder); assert.equal(captured.sceneGroup, o.sceneGroup);
  assert.equal(captured.radiance, ticket.output); assert.equal(captured.primaryOwner, 'ray-aperture');
  assert.equal(captured.motion, ticket.inspection.motion);
  const guidePass = o.encoder.passes.find(p => label(p) === 'optical-camera-guide');
  assert.deepEqual(captured.primary, [0, 1, 2, 3].map(b => entry(guidePass, 1, b).texture));
  assert.throws(() => ticket.present(request), /current unsubmitted/);
  ticket.discard(); assert.throws(() => ticket.present(request), /current unsubmitted/);
  const next = g.encode(input(g, f)); await submit(f, next);
  assert.throws(() => next.present(request), /current unsubmitted/); await g.dispose();
});

function sparseInput(g, f, selected = []) {
  const o = input(g, f); o.physicalDemand = new Uint32Array(g.plan.tileMaskWords);
  for (const i of selected) o.physicalDemand[i] = 1;
  o.fallback = { width: g.plan.width, height: g.plan.height, format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING,
    createView() { return { texture: this }; } };
  return o;
}

test('sparse graph omits empty transport tiles, keeps full central guides and accounts independent demand', async () => {
  for (const selected of [[], [5], [0, 1, 2, 3, 4, 5]]) {
    const f = fake(), g = await ready(f, { sparseSamples: true, transportPass: 'view' });
    assert.equal(g.plan.demandBytes, g.plan.tileMaskBytes * 2);
    const o = sparseInput(g, f, selected), t = g.encode(o), passes = o.encoder.passes;
    const guide = passes.findIndex(p => label(p) === 'optical-camera-guide');
    assert.equal(guide, selected.length ? 2 : 0);
    assert.equal(g.getStatus().temporal.sampling, 'sparse');
    if (selected.length) {
      assert.notEqual(entry(passes[0], 2, 1).texture, entry(passes[guide], 2, 1).texture,
        'Sample demand must never restrict central guides');
      assert.equal(passes[1].dispatches.length, (selected.length === 1 ? 1 : g.plan.tileCount) * 6);
    }
    assert.equal(g.getStatus().retainedBytes, f.payloadBytes());
    const display = passes.at(-1);
    assert.equal(entry(display, 0, 3).texture, o.fallback);
    t.discard(); await g.dispose(); assert.equal(f.payloadBytes(), 0);
  }
});

test('sparse graph rejects missing/wrong physical demand and borrowed fallback before GPU mutation', async () => {
  const f = fake(), g = await ready(f, { sparseSamples: true });
  for (const change of [o => { delete o.physicalDemand; }, o => { o.physicalDemand[0] = 2; },
    o => { delete o.fallback; }, o => { o.fallback.width--; }, o => { o.fallback.usage = 0; }]) {
    const o = sparseInput(g, f); change(o); const before = f.calls.length;
    assert.throws(() => g.encode(o)); assert.equal(f.calls.length, before); assert.equal(o.encoder.passes.length, 0);
  }
  await g.dispose();
});

test('constructor admits complete budget before GPU calls; Off allocates nothing and unsupported profiles reject', async () => {
  const f = fake(); assert.throws(() => make(f, { maxBytes: 1 }), /budget/); assert.deepEqual(f.calls, []);
  assert.throws(() => make(f, { h: { ...h, characterVisibility: null } }), /primary contracts/);
  assert.throws(() => make(f, { h: { ...h, opticalLensStateABI: null } }), /primary contracts/);
  for (const fullViewPrimary of [null, 0, 1, 'true'])
    assert.throws(() => make(f, { fullViewPrimary }), /primary scheduling policy/);
  const g = make(f); assert.equal(await g.prepare(), false); assert.deepEqual(f.calls, []);
  assert.equal(g.getStatus().retainedBytes, 0); await g.dispose();
  for (const key of ['worldGeometry', 'primaryWater', 'cloudTransport', 'primarySkyDeferred']) {
    const bad = fake(), graph = make(bad, { params: { ...params, [key]: true } });
    await assert.rejects(graph.prepare({ enabled: true }), /dry Lab/);
    assert.equal(bad.resources.length, 0); assert.equal(bad.pipelines.length, 0); await graph.dispose();
  }
});

test('explicit tiled primary retains the original per-tile schedule for controlled comparisons', async () => {
  const f = fake(), g = await ready(f, { fullViewPrimary: false, transportPass: 'view' });
  const o = input(g, f), t = g.encode(o);
  assert.equal(g.getStatus().fullViewPrimary, false);
  const guide = o.encoder.passes.findIndex(p => label(p) === 'optical-camera-guide');
  assert.equal(guide, 1);
  assert.equal(o.encoder.passes[0].dispatches.length, g.plan.tileCount * 7);
  t.discard(); await g.dispose();
});

test('exact own/child payload matches aligned-role and static-demand plan with persistent readiness timings', async () => {
  const f = fake(), g = await ready(f, { capacity: [3, 2] });
  assert.equal(g.plan.recordBytes, 256); assert.equal(g.plan.demandBytes, 24);
  assert.equal(g.getStatus().temporal.guideHistory, 'borrowed');
  assert.equal(g.plan.temporalBytes, 17 * 9 * 48);
  assert.equal(f.resources.filter(r => r.format === 'rgba32float').length, 5,
    'One primary, two central guides, two means: no duplicate temporal guide textures');
  assert.equal(g.getStatus().retainedBytes, f.payloadBytes());
  assert.equal(g.plan.totalBytes - f.payloadBytes(), 3 * 32, 'Only temporal uniform slots remain lazy');
  const timings = g.getStatus().stages; assert.equal(timings.length, 2);
  assert.ok(timings.every(s => s.state === 'ready' && Number.isFinite(s.milliseconds) && s.milliseconds >= 0));
  assert.ok(g.getStatus().transport.stages.every(s => s.state === 'ready'));
  const count = f.calls.length; assert.equal(await g.prepare({ enabled: true }), true); assert.equal(f.calls.length, count);
  assert.deepEqual(g.getStatus().stages, timings); await g.dispose();
  assert.equal(g.getStatus().retainedBytes, 0); assert.equal(f.payloadBytes(), 0);
});

test('sample shading completes before central overwrite, normal, reactive and temporal/display in that order', async () => {
  const f = fake(), g = await ready(f, { transportPass: 'view' }), o = input(g, f), t = g.encode(o), passes = o.encoder.passes;
  const guide = passes.findIndex(p => label(p) === 'optical-camera-guide');
  assert.equal(guide, 2, 'Full primary and all tile shading complete before central overwrite');
  assert.ok(passes.slice(0, guide).flatMap(p => p.dispatches).some(p => p.pipeline.compute.entryPoint === 'directMain'));
  assert.equal(passes[0].dispatches.length, 1, 'One full-view primary dispatch');
  assert.deepEqual(passes[0].dispatch, [Math.ceil(g.plan.width / 8), Math.ceil(g.plan.height / 8), 1]);
  assert.equal(passes[1].dispatches.length, g.plan.tileCount * 6, 'Direct5 and base remain present for every tile without retracing primary');
  assert.deepEqual(passes.slice(guide).map(label), ['optical-camera-guide', 'optical-camera-normal',
    'optical-reactive-seed', 'optical-temporal-resolve', 'optical-temporal-display']);
  assert.ok(passes.every(p => p.ended));
  assert.equal(entry(passes[guide], 1, 5).texture, t.inspection.guide);
  assert.equal(entry(passes[guide + 1], 0, 0).texture, entry(passes[guide], 1, 0).texture);
  const seqWrite = f.writes.findLast(w => w.buffer === entry(passes[guide], 2, 0).buffer);
  const rxWrite = f.writes.findLast(w => w.bytes.length === 32 && (new Uint32Array(w.bytes.buffer)[2] === 17));
  assert.ok(new Uint32Array(rxWrite.bytes.buffer)[6] & 1); assert.equal(new Uint32Array(rxWrite.bytes.buffer)[6] & 16, 0);
  const copy = seqWrite.bytes.slice(); o.sequence.seed = 999; assert.deepEqual(seqWrite.bytes, copy);
  t.discard(); await g.dispose();
});

test('guide history flips only on submit; discard resets history without consuming a generation', async () => {
  const f = fake(), g = await ready(f), first = g.encode(input(g, f));
  assert.equal(g.getStatus().temporal.lastSubmittedGeneration, -1);
  assert.throws(() => g.encode(input(g, f, 2)), /not ready/);
  first.discard(); const retryInput = input(g, f), retry = g.encode(retryInput);
  assert.equal(retry.inspection.guide, first.inspection.guide);
  await submit(f, retry); assert.equal(g.getStatus().temporal.lastSubmittedGeneration, 1);
  const nextInput = input(g, f, 2), next = g.encode(nextInput);
  assert.notEqual(next.inspection.guide, retry.inspection.guide);
  const seed = nextInput.encoder.passes.find(p => label(p) === 'optical-reactive-seed');
  assert.equal(entry(seed, 0, 5).texture, retry.inspection.guide);
  assert.ok(nextInput.encoder.passes.some(p => label(p) === 'optical-reactive-step'));
  const reactiveFrame = f.writes.findLast(w => w.buffer === entry(seed, 0, 0).buffer);
  assert.equal(new Uint32Array(reactiveFrame.bytes.buffer)[6], 16);
  next.discard(); assert.throws(() => g.encode(input(g, f, 1)), /increase/);
  const after = g.encode(input(g, f, 2)); assert.equal(after.inspection.guide, next.inspection.guide);
  after.discard(); await g.dispose();
});

test('in-flight frame packets are immutable, bounded and fenced before reuse; disposal waits', async () => {
  const f = fake(), g = await ready(f, { maxInFlightFrames: 2 }); f.manual();
  const a = g.encode(input(g, f)), va = deferred(), ja = a.afterSubmit(va.promise);
  const b = g.encode(input(g, f, 2)), jb = b.afterSubmit(Promise.resolve(null));
  const before = f.writes.length, buffers = f.resources.length;
  assert.throws(() => g.encode(input(g, f, 3)), /in-flight/); assert.equal(f.writes.length, before); assert.equal(f.resources.length, buffers);
  const sequenceBuffers = f.writes.filter(w => w.bytes.length === 16 && new Uint32Array(w.bytes.buffer)[1] === 4);
  assert.equal(new Set(sequenceBuffers.map(w => w.buffer)).size, 2);
  assert.equal(g.getStatus().retainedBytes, g.plan.totalBytes);
  await f.settle(); assert.equal(g.getStatus().inFlight, 1);
  const reused = g.encode(input(g, f, 3));
  const lastSequence = f.writes.findLast(w => w.bytes.length === 16 && new Uint32Array(w.bytes.buffer)[1] === 4);
  assert.equal(lastSequence.buffer, sequenceBuffers[1].buffer, 'Only the fully completed slot may recycle');
  assert.notEqual(lastSequence.buffer, sequenceBuffers[0].buffer, 'Pending validation protects its own slot');
  reused.discard();
  va.resolve(null); await ja; await jb;
  const c = g.encode(input(g, f, 3)); c.discard();
  const dispose = g.dispose(); assert.ok(f.resources.every(r => r.destroyed === 0));
  await tick();
  await f.settle(); await dispose; assert.equal(f.payloadBytes(), 0);
});

test('reflection/glossy demand retains all six Glossy lanes and accounts aligned role capacity', async () => {
  const f = fake(), g = await ready(f, { features: { reflections: true, glossy: true }, capacity: [3, 2] });
  assert.deepEqual(g.plan.recordRoleBytes, { direct: 256, specular: 2304, glossy: 6912 });
  assert.equal(g.getStatus().transport.recordBytes, 9472);
  assert.equal(g.getStatus().retainedBytes, f.payloadBytes());
  const o = input(g, f), ticket = g.encode(o);
  const dispatches = o.encoder.passes.flatMap(p => p.dispatches);
  const glossy = dispatches.filter(p => p.pipeline.compute.entryPoint === 'glossyMain');
  assert.ok(glossy.length > 0 && glossy.some(p => p.dispatch[2] === 6));
  assert.ok(dispatches.some(p => p.pipeline.compute.entryPoint === 'specularMain'));
  ticket.discard(); await g.dispose(); assert.equal(f.payloadBytes(), 0);
});

test('no graph or child-owned buffer can be borrowed as correspondence metadata', async () => {
  const f = fake(), g = await ready(f), o = input(g, f), ticket = g.encode(o);
  const guide = o.encoder.passes.find(p => label(p) === 'optical-camera-guide');
  const sequence = entry(guide, 2, 0).buffer; ticket.discard();
  const retry = input(g, f); retry.guidePolicyBuffer = sequence;
  const writes = f.writes.length;
  assert.throws(() => g.encode(retry), /alias|owned|borrowed|correspondence/i);
  assert.equal(f.writes.length, writes); assert.equal(retry.encoder.passes.length, 0);
  const owned = f.resources.filter(r => !r.format); assert.ok(owned.some(r => r.usage & GPUBufferUsage.STORAGE));
  for (const resource of owned) {
    const attempt = input(g, f), before = f.writes.length;
    if (resource.usage & GPUBufferUsage.UNIFORM) attempt.guidePolicyBuffer = resource;
    else attempt.previousGeometryBuffer = resource;
    assert.throws(() => g.encode(attempt), /alias|owned|borrowed|correspondence/i);
    assert.equal(attempt.encoder.passes.length, 0); assert.equal(f.writes.length, before);
  }
  const valid = g.encode(input(g, f)); valid.discard();
  await g.dispose();
});

test('view mismatch, stale generations and malformed/aliased correspondence reject before passes/uploads', async () => {
  const f = fake(), g = await ready(f);
  const mutate = [o => { new Uint32Array(o.reactivePlan.frameBytes.buffer)[2] = 18; },
    o => { o.reactivePlan.tileBytes = new Uint32Array(1); }, o => { o.guidePolicyBuffer.size = 15; },
    o => { o.previousGeometryBuffer.usage = 0; }, o => { o.guidePolicyBuffer.usage |= 2; o.previousGeometryBuffer = o.guidePolicyBuffer; },
    o => { o.frame.viewId = ''; }, o => { o.sequence.count = 3; }];
  for (const change of mutate) {
    const o = input(g, f); change(o); const n = f.writes.length;
    assert.throws(() => g.encode(o)); assert.equal(o.encoder.passes.length, 0); assert.equal(f.writes.length, n);
  }
  const t = g.encode(input(g, f)); await submit(f, t);
  const stale = input(g, f); assert.throws(() => g.encode(stale), /increase/); assert.equal(stale.encoder.passes.length, 0);
  await g.dispose();
});

test('dispose during child compiler work cannot publish late readiness or create payload after disposal', async () => {
  const f = fake(), pause = f.pause(), g = make(f), preparation = g.prepare({ enabled: true });
  await tick(); assert.ok(f.pipelines.length > 0); const disposal = g.dispose(); await disposal;
  const count = f.resources.length; pause.resolve(); assert.equal(await preparation, false);
  assert.equal(g.getStatus().ready, false); assert.equal(f.resources.length, count); assert.equal(f.payloadBytes(), 0);
  assert.throws(() => g.prepare({ enabled: true }), /unavailable/);
});

test('dispose during the guide compiler cannot publish a pool or allocate late frame payload', async () => {
  const f = fake(), pause = f.pause('optical-camera-guide'), g = make(f), preparation = g.prepare({ enabled: true });
  while (!f.pipelines.some(p => p.compute.module.label === 'optical-camera-guide')) await tick();
  const disposal = g.dispose(); await disposal; const count = f.resources.length;
  assert.equal(f.payloadBytes(), 0); pause.resolve(); assert.equal(await preparation, false);
  assert.equal(f.resources.length, count); assert.equal(g.getStatus().ready, false);
  assert.equal(g.getStatus().stages.find(s => s.id === 'guide').state, 'cancelled');
});

test('device loss during child compilation closes the graph and forbids late resource allocation', async () => {
  const f = fake(), pause = f.pause(), g = make(f), preparation = g.prepare({ enabled: true });
  await tick(); await f.lose(); await g.dispose();
  const count = f.resources.length; pause.resolve(); assert.equal(await preparation, false);
  assert.equal(g.getStatus().closed, true); assert.equal(g.getStatus().ready, false);
  assert.equal(f.resources.length, count); assert.equal(f.payloadBytes(), 0);
  assert.throws(() => g.prepare({ enabled: true }), /unavailable/);
});

test('dispatch errors close passes, abandon the pending ticket and latch graph failure until disposal', async () => {
  const f = fake(), g = await ready(f), o = input(g, f), begin = o.encoder.beginComputePass.bind(o.encoder);
  o.encoder.beginComputePass = () => { const p = begin(); p.dispatchWorkgroups = () => { throw Error('mock dispatch failed'); }; return p; };
  assert.throws(() => g.encode(o), /dispatch failed/); assert.ok(o.encoder.passes.every(p => p.ended));
  assert.equal(g.getStatus().encoded, false); assert.equal(g.getStatus().ready, false);
  assert.equal(g.getStatus().temporal.lastSubmittedGeneration, -1);
  const writes = f.writes.length; assert.throws(() => g.encode(input(g, f)), /unavailable/);
  assert.throws(() => g.prepare({ enabled: true }), /unavailable/); assert.equal(f.writes.length, writes);
  assert.ok(f.payloadBytes() > 0); await g.dispose(); assert.equal(f.payloadBytes(), 0);
});

test('throwing texture destruction retains conservative graph quarantine and does not retry successful resources', async () => {
  const f = fake(), g = await ready(f), texture = f.resources.find(r => r.format === 'r32uint');
  let attempts = 0, allowDestroy = false;
  texture.destroy = () => { attempts++; if (!allowDestroy) throw Error('mock demand destruction failed'); texture.destroyed++; };
  await assert.rejects(g.dispose(), /demand destruction failed/);
  assert.equal(attempts, 1); assert.equal(g.getStatus().resources, 1);
  assert.ok(g.getStatus().retainedBytes >= g.plan.demandBytes);
  assert.equal(f.payloadBytes(), g.plan.demandBytes);
  assert.ok(f.resources.filter(r => r !== texture).every(r => r.destroyed === 1));
  assert.throws(() => g.prepare({ enabled: true }), /unavailable/);
  allowDestroy = true; await f.lose(); assert.equal(attempts, 2);
  assert.equal(g.getStatus().resources, 0); assert.equal(f.payloadBytes(), 0);
  assert.ok(f.resources.every(r => r.destroyed === 1));
});

test('failed disposal fence keeps graph payload quarantined until device loss', async () => {
  const f = fake(), g = await ready(f); f.manual(); const done = g.dispose();
  const rejected = assert.rejects(done, /fence failed/); await tick();
  for (const d of f.fences.splice(0)) d.reject(Error('mock fence failed')); await rejected;
  assert.ok(f.resources.every(r => r.destroyed === 0));
  await f.lose(); assert.equal(f.payloadBytes(), 0, 'Actual device loss must release all graph-owned quarantine');
});
