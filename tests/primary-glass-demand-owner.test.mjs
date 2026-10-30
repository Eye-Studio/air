import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { preparePrimaryGlassDemand, createPrimaryGlassDemandOwner } from '../rhi/primary-glass-demand.mjs';

globalThis.GPUBufferUsage = Object.freeze({ UNIFORM: 64, STORAGE: 128, COPY_DST: 8, INDIRECT: 256 });
const context = { window: {} }; vm.createContext(context);
for (const path of ['rhi/glass-transport-plan.js', 'shaders/webgpu/wgsl-module-selector.js', 'shaders/webgpu/ray-pro-gbuffer.js'])
  vm.runInContext(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), context);
const planAPI = context.window.EngineGlassTransportPlan;
const functionRange = context.window.EngineWgslModuleSelector.functionRange;
const source = context.window.EngineShaderChunks.webgpuRay.createRayProGBufferCommonWGSL();
const plan = (edge = 128, width = 257, height = 129) => planAPI.selectTilePlan({
  viewWidth: width, viewHeight: height, recordStride: 1104, preferredTileEdge: edge });
const runtime = Object.freeze(Object.fromEntries(['classifier', 'finalizer'].map(name => [name,
  { name, getBindGroupLayout: index => { assert.equal(index, 0); return { name }; } }])));

function mockDevice({ failGroup = 0, failBuffer = 0, limits = {}, shaderErrors = [], onCompile } = {}) {
  const buffers = [], groups = [], events = [], layouts = [], modules = [], pipelines = [];
  let groupCalls = 0, bufferCalls = 0;
  const device = {
    limits, queue: { writeBuffer() { assert.fail('Immutable view uniforms must not use queue writes'); } },
    createBuffer(descriptor) {
      if (++bufferCalls === failBuffer) throw Error('buffer failure');
      const bytes = new ArrayBuffer(descriptor.size);
      const buffer = { descriptor, bytes, destroys: 0, unmaps: 0,
        getMappedRange() { assert.equal(descriptor.mappedAtCreation, true); return bytes; },
        unmap() { this.unmaps++; }, destroy() { this.destroys++; } };
      buffers.push(buffer); return buffer;
    },
    createBindGroup(descriptor) {
      if (++groupCalls === failGroup) throw Error('binding failure');
      const group = { descriptor }; groups.push(group); return group;
    },
    createShaderModule(descriptor) {
      modules.push(descriptor);
      return { getCompilationInfo: async () => ({ messages: shaderErrors }) };
    },
    createBindGroupLayout(descriptor) { layouts.push(descriptor); return descriptor; },
    createPipelineLayout(descriptor) { return descriptor; },
    async createComputePipelineAsync(descriptor) {
      pipelines.push(descriptor); onCompile?.(descriptor); return { descriptor };
    },
  };
  const encoder = () => ({
    clearBuffer(buffer) { events.push(['reset', buffer]); },
    beginComputePass({ label }) {
      events.push(['begin', label]); let ended = false;
      return { setPipeline(pipeline) { assert.equal(ended, false); events.push(['pipeline', pipeline]); },
        setBindGroup(index, group) { assert.equal(ended, false); events.push(['bind', index, group]); },
        dispatchWorkgroups(...grid) { assert.equal(ended, false); events.push(['dispatch', ...grid]); },
        end() { assert.equal(ended, false); ended = true; events.push(['end', label]); } };
    },
  });
  const indirectPass = { dispatchWorkgroupsIndirect(buffer, offset) { events.push(['indirect', buffer, offset]); } };
  return { device, buffers, groups, events, layouts, modules, pipelines, encoder, indirectPass };
}
const makeOwner = (m, targetWidth = 257, targetHeight = 129) => createPrimaryGlassDemandOwner({
  device: m.device, runtime, targetWidth, targetHeight, waterEnabled: false });
const view = (m, overrides = {}) => ({ encoder: m.encoder(), plan: plan(), slot: 0,
  hit0: { name: 'borrowed-hit0', destroy() { assert.fail('Borrowed texture destroyed'); } },
  hit2: { name: 'borrowed-hit2', destroy() { assert.fail('Borrowed texture destroyed'); } }, ...overrides });

test('banked owner allocates and selects exact per-tile Z1/Z3/Z12 offsets', () => {
  const m = mockDevice(), p = plan(), banks = Object.freeze([1, 3, 12]);
  const owner = createPrimaryGlassDemandOwner({ device: m.device, runtime: { ...runtime, dispatchDepths: banks },
    targetWidth: 257, targetHeight: 129, waterEnabled: false });
  owner.beginFrame(); const token = owner.prepare(view(m, { plan: p }));
  assert.equal(m.buffers[2].descriptor.size, p.tiles.length * 12 * banks.length);
  for (const z of banks) for (let i = 0; i < p.tiles.length; i++) token.dispatch(m.indirectPass, i, z);
  assert.deepEqual(m.events.filter(e => e[0] === 'indirect').map(e => e[2]),
    banks.flatMap((_, bank) => p.tiles.map((_, i) => (bank * p.tiles.length + i) * 12)));
  assert.throws(() => token.dispatch(m.indirectPass, 0, 4), /incompatible/);
  token.finish(); owner.dispose();
  const tiny = mockDevice({ limits: { maxComputeWorkgroupsPerDimension: 8 } });
  const limited = createPrimaryGlassDemandOwner({ device: tiny.device, runtime: { ...runtime, dispatchDepths: banks },
    targetWidth: 1, targetHeight: 1, waterEnabled: false });
  assert.throws(() => limited.prepare(view(tiny, { plan: plan(128, 1, 1) })), /device limits/);
  assert.equal(tiny.buffers.length, 0); limited.dispose();
});

test('immutable 48B per-slot uniforms and reset/classify/end/finalize/end precede indirect use', () => {
  const m = mockDevice(), owner = makeOwner(m), v = view(m);
  owner.beginFrame(); const token = owner.prepare(v);
  assert.equal(Object.isFrozen(token), true);
  assert.equal(m.buffers.length, 3);
  const uniform = m.buffers[0];
  assert.equal(uniform.descriptor.size, 48); assert.equal(uniform.descriptor.usage, GPUBufferUsage.UNIFORM);
  assert.equal(uniform.descriptor.mappedAtCreation, true); assert.equal(uniform.unmaps, 1);
  assert.deepEqual(Array.from(new Uint32Array(uniform.bytes)), [0, 0, 257, 129, 128, 3, 2, 0, 257, 129, 6, 0]);
  assert.deepEqual(m.events.filter(e => ['reset', 'begin', 'end', 'dispatch'].includes(e[0])).map(e => e[0] === 'reset' ? ['reset'] : e),
    [['reset'], ['begin', 'primary-glass-demand-classify'], ['dispatch', 33, 17, 1], ['end', 'primary-glass-demand-classify'],
      ['begin', 'primary-glass-demand-finalize'], ['dispatch', 1, 1, 1], ['end', 'primary-glass-demand-finalize']]);
  for (let i = 0; i < 6; i++) token.dispatch(m.indirectPass, i, 1);
  assert.deepEqual(m.events.filter(e => e[0] === 'indirect').map(e => e[2]), [0, 12, 24, 36, 48, 60]);
  assert.equal(m.buffers[2].descriptor.usage, GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT);
  for (const [tile, depth] of [[-1, 1], [6, 1], [0.5, 1], [0, 2], [0, undefined]])
    assert.throws(() => token.dispatch(m.indirectPass, tile, depth), /incompatible/);
  token.finish(); token.finish(); assert.throws(() => token.dispatch(m.indirectPass, 0, 1), /Stale/);
  owner.dispose();
});

test('stereo slots bind distinct input views/uniform offsets and reject same-frame slot or encoder reuse', () => {
  const m = mockDevice(), owner = makeOwner(m, 514), encoder = m.encoder();
  const left = view(m, { encoder }), right = view(m, { encoder, slot: 1, viewOffsetX: 257 });
  owner.beginFrame(); const a = owner.prepare(left), b = owner.prepare(right);
  assert.equal(new Uint32Array(m.buffers[0].bytes)[0], 0);
  assert.equal(new Uint32Array(m.buffers[3].bytes)[0], 257);
  assert.notEqual(m.buffers[0], m.buffers[3]);
  assert.equal(m.groups[0].descriptor.entries.find(e => e.binding === 1).resource, left.hit0);
  assert.equal(m.groups[2].descriptor.entries.find(e => e.binding === 2).resource, right.hit2);
  assert.notEqual(left.hit0, right.hit0);
  assert.throws(() => owner.prepare(left), /reused/);
  assert.throws(() => owner.prepare(view(m, { slot: 2 })), /reused/);
  a.finish(); assert.throws(() => owner.prepare(left), /reused/);
  owner.beginFrame(); assert.throws(() => b.dispatch(m.indirectPass, 0, 1), /Stale/);
  const allocations = m.buffers.length; owner.prepare(left);
  assert.equal(m.buffers.length, allocations); // Same immutable cohort can be reused next frame.
  owner.dispose(); owner.dispose(); assert.ok(m.buffers.every(buffer => buffer.destroys === 1));
  assert.throws(() => owner.beginFrame(), /disposed/);
});

test('real 128/256 plans and partial views replace cohorts without destroying in-flight retired resources', () => {
  const m = mockDevice(), owner = makeOwner(m), encoder = m.encoder(), v = view(m, { encoder });
  owner.beginFrame(); const old = owner.prepare(v); old.finish();
  owner.beginFrame(); const larger = owner.prepare({ ...v, plan: plan(256) });
  assert.deepEqual(Array.from(new Uint32Array(m.buffers[3].bytes)).slice(2, 7), [257, 129, 256, 2, 1]);
  assert.ok(m.buffers.slice(0, 3).every(b => b.destroys === 0));
  larger.finish(); owner.beginFrame(); assert.ok(m.buffers.slice(0, 3).every(b => b.destroys === 1));
  const partial = owner.prepare({ ...v, plan: plan(128, 127, 65), viewOffsetX: 130, viewOffsetY: 64 });
  assert.deepEqual(Array.from(new Uint32Array(m.buffers[6].bytes)).slice(0, 7), [130, 64, 127, 65, 127, 1, 1]);
  partial.finish(); assert.ok(m.buffers.slice(3, 6).every(b => b.destroys === 0));
  owner.beginFrame(); assert.ok(m.buffers.slice(3, 6).every(b => b.destroys === 1));
  const changedViews = owner.prepare({ ...v, plan: plan(128, 127, 65), viewOffsetX: 130, viewOffsetY: 64,
    hit0: {}, hit2: {} }); changedViews.finish();
  owner.dispose(); assert.ok(m.buffers.every(b => b.destroys === 1));
});

test('partial construction failure destroys allocations and does not consume the slot', () => {
  for (const options of [{ failBuffer: 2 }, { failBuffer: 3 }, { failGroup: 1 }, { failGroup: 2 }]) {
    const m = mockDevice(options), owner = makeOwner(m), v = view(m); owner.beginFrame();
    assert.throws(() => owner.prepare(v), /failure/);
    assert.ok(m.buffers.every(b => b.destroys === 1));
    const token = owner.prepare(v); token.dispatch(m.indirectPass, 0, 1); token.finish(); owner.dispose();
    assert.ok(m.buffers.every(b => b.destroys === 1));
  }
});

test('replacement binding failure preserves the previous cohort and cleans only the candidate', () => {
  const m = mockDevice({ failGroup: 4 }), owner = makeOwner(m), v = view(m);
  owner.beginFrame(); owner.prepare(v).finish(); owner.beginFrame();
  assert.throws(() => owner.prepare({ ...v, plan: plan(256) }), /binding failure/);
  assert.ok(m.buffers.slice(0, 3).every(b => b.destroys === 0));
  assert.ok(m.buffers.slice(3).every(b => b.destroys === 1));
  const allocations = m.buffers.length;
  owner.prepare(v).finish(); assert.equal(m.buffers.length, allocations);
  owner.beginFrame(); assert.ok(m.buffers.slice(0, 3).every(b => b.destroys === 0));
  owner.dispose(); assert.ok(m.buffers.every(b => b.destroys === 1));
});

test('device limits, target bounds and tile-plan mismatches reject before allocation', () => {
  for (const limits of [{ maxBufferSize: 64 }, { maxStorageBufferBindingSize: 64 }, { maxComputeWorkgroupsPerDimension: 16 }]) {
    const m = mockDevice({ limits }), owner = makeOwner(m); owner.beginFrame();
    assert.throws(() => owner.prepare(view(m)), /limits/); assert.equal(m.buffers.length, 0); owner.dispose();
  }
  const m = mockDevice(), owner = makeOwner(m), good = plan();
  for (const bad of [{ ...good, tiles: good.tiles.slice(1) },
    { ...good, tiles: good.tiles.map((t, i) => i ? t : { ...t, workgroupsX: 1 }) },
    { ...good, tiles: good.tiles.map((t, i) => i ? t : { ...t, x: 1 }) }])
    assert.throws(() => owner.prepare(view(m, { plan: bad })), /mismatch/);
  assert.throws(() => owner.prepare(view(m, { viewOffsetX: 1 })), /config/);
  assert.equal(m.buffers.length, 0); owner.dispose();
  assert.throws(() => createPrimaryGlassDemandOwner({ device: m.device, targetWidth: 257, targetHeight: 129, waterEnabled: false }), /runtime/);
});

test('dispose invalidates active tokens and never owns borrowed textures', () => {
  const m = mockDevice(), owner = makeOwner(m), v = view(m); owner.beginFrame();
  const token = owner.prepare(v); owner.dispose(); owner.dispose(); token.finish();
  assert.throws(() => token.dispatch(m.indirectPass, 0, 1), /disposed/);
  assert.throws(() => owner.prepare(v), /disposed/); assert.ok(m.buffers.every(b => b.destroys === 1));
});

test('pipelineCache receives exact canonical closure/layout descriptors and lifetime callback', async () => {
  const m = mockDevice(), calls = []; let checks = 0;
  const assertOpen = () => checks++;
  const cache = { async getCompute(device, descriptor) {
    assert.equal(device, m.device); calls.push(descriptor); return { entryPoint: descriptor.entryPoint };
  } };
  const result = await preparePrimaryGlassDemand({ device: m.device, source, functionRange, pipelineCache: cache, assertOpen });
  assert.equal(Object.isFrozen(result), true); assert.equal(checks, 4);
  assert.deepEqual(calls.map(c => c.entryPoint), ['primaryGlassDemandMain', 'primaryGlassDemandFinalizeMain']);
  assert.ok(calls.every(c => c.assertOpen === assertOpen && c.bindGroups.length === 1));
  assert.equal(functionRange(calls[0].code, 'unpackHitFlags').text, functionRange(source, 'unpackHitFlags').text);
  const entries = calls[0].bindGroups[0].entries;
  assert.deepEqual(entries.find(e => e.binding === 0).buffer, { type: 'uniform', minBindingSize: 48 });
  assert.equal(entries.find(e => e.binding === 1).storageTexture.format, 'rgba32float');
  assert.equal(entries.find(e => e.binding === 2).storageTexture.format, 'rgba16float');
  assert.equal(calls[1].bindGroups[0].entries.find(e => e.binding === 4).buffer.type, 'storage');
  assert.doesNotMatch(calls.map(c => c.code).join('\n'), /intersectGlobalRelief|composeGlass|var<uniform> u:/);
  assert.equal(m.modules.length, 0); assert.equal(m.layouts.length, 0);
});

test('direct compilation reports shader errors and late closure/abort never publishes runtime', async () => {
  const errorDevice = mockDevice({ shaderErrors: [{ type: 'error', message: 'actual shader diagnostic' }] });
  await assert.rejects(preparePrimaryGlassDemand({ device: errorDevice.device, source, functionRange }), /actual shader diagnostic/);
  assert.equal(errorDevice.pipelines.length, 0);
  const ok = mockDevice(); let checks = 0;
  const result = await preparePrimaryGlassDemand({ device: ok.device, source, functionRange, assertOpen: () => checks++ });
  assert.ok(result.classifier && result.finalizer); assert.equal(ok.pipelines.length, 2); assert.equal(checks, 6);
  const lifetime = new AbortController(), closed = mockDevice({ onCompile: () => lifetime.abort() });
  await assert.rejects(preparePrimaryGlassDemand({ device: closed.device, source, functionRange,
    assertOpen: () => { if (lifetime.signal.aborted) throw Error('closed'); } }), /closed/);
  assert.equal(closed.pipelines.length, 1);
  const cacheLifetime = new AbortController(); let published = false, cacheCalls = 0;
  await preparePrimaryGlassDemand({ device: ok.device, source, functionRange,
    pipelineCache: { async getCompute() {
      cacheCalls++; await Promise.resolve(); if (cacheCalls === 2) cacheLifetime.abort(); return {};
    } },
    assertOpen: () => { if (cacheLifetime.signal.aborted) throw Error('closed after cache await'); } })
    .then(() => published = true, error => assert.match(error.message, /closed after cache await/));
  assert.equal(published, false); assert.equal(cacheCalls, 2);
  const drift = source.replace('flags + 0.01', 'flags + 0.02');
  await assert.rejects(preparePrimaryGlassDemand({ device: ok.device, source: drift, functionRange }), /drift/);
});
