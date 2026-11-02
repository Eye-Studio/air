import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createFusedViewSkyField, prepareFusedViewSkyRuntime } from '../rhi/fused-view-sky-field.mjs';

const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};
const pipeline = name => ({ name, getBindGroupLayout: index => `${name}:${index}` });
function fixture() {
  const textures = [], groups = [], layouts = [], modules = [], compiled = [], events = [], fences = [];
  const device = {
    limits: { maxStorageTexturesPerShaderStage: 8, maxTextureDimension2D: 8192 },
    queue: { onSubmittedWorkDone() { const fence = deferred(); fences.push(fence); return fence.promise; } },
    pushErrorScope() {}, popErrorScope: async () => null,
    createShaderModule(desc) { modules.push(desc); return { getCompilationInfo: async () => ({ messages: [] }) }; },
    createBindGroupLayout(desc) { const value = structuredClone(desc); layouts.push(value); return value; },
    createPipelineLayout: desc => desc,
    async createComputePipelineAsync(desc) { compiled.push(desc); return pipeline(desc.label); },
    createTexture(desc) {
      const texture = { desc, destroyed: 0, view: {}, createView() { return this.view; }, destroy() { this.destroyed++; } };
      textures.push(texture); return texture;
    },
    createBindGroup(desc) { const value = { desc }; groups.push(value); return value; },
  };
  const encoder = () => ({ beginComputePass({ label }) {
    events.push(['begin', label]);
    return { setPipeline(p) { events.push(['pipeline', p]); },
      setBindGroup(i, g) { events.push(['group', i, g]); },
      dispatchWorkgroups(x, y) { events.push(['dispatch', x, y]); }, end() { events.push(['end']); } };
  } });
  const aerial = { producer: pipeline('original-producer'), resolve: pipeline('original-resolve'),
    producerLayout: {}, resolveLayout: {} };
  const runtime = { producer: pipeline('fused-producer'), directLayout: {}, specularLayout: {},
    producerLayout: aerial.producerLayout, originalProducer: aerial.producer, originalResolve: aerial.resolve,
    directEntries: [0, 1, 2, 3, 4], specularEntries: [0, 1, 2, 3, 9] };
  const views = Object.fromEntries(['gbufHit0View', 'gbufHit1View', 'gbufHit2View', 'gbufHit3View',
    'litColorView', 'fxScratchView', 'fxTempView', 'fxColorView'].map(k => [k, { destroyed: 0,
      destroy() { this.destroyed++; } }]));
  const owner = createFusedViewSkyField({ device, runtime });
  const options = { encoder: encoder(), sceneBindGroup: {}, views, slot: 0, targetWidth: 80, targetHeight: 33,
    viewWidth: 35, viewHeight: 33, viewOffsetX: 2, aerial };
  const context = { window: {}, GPUTextureUsage: { STORAGE_BINDING: 8 } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-aerial-field.js', import.meta.url), 'utf8'), context);
  const borrowed = context.window.EngineWebGPUAerialField.create({ device });
  const borrowOptions = metadata => ({ ...options, runtime: aerial, input: 'litColor', preparedField: metadata });
  return { device, textures, groups, layouts, modules, compiled, events, fences, encoder,
    aerial, runtime, views, owner, options, borrowed, borrowOptions };
}

test('async runtime preparation snapshots sources, original pipelines and actual layouts before awaits', async () => {
  const f = fixture(), gate = deferred();
  f.device.createShaderModule = desc => { f.modules.push(desc); return {
    getCompilationInfo: async () => { await gate.promise; return { messages: [] }; } }; };
  const sources = { producer: 'producer-source', directPrepare: 'direct-source', specularSolar: 'specular-source' };
  const pipelines = { directPrepare: pipeline('direct'), specularSolarLighting: pipeline('specular') };
  const contracts = { layouts: { shade: [{ binding: 0, visibility: 4, storageTexture: { access: 'read-only', format: 'rgba32float' } }],
    specular: [{ binding: 9, visibility: 4, storageTexture: { access: 'read-only', format: 'rgba16float' } }] } };
  const original = { ...f.aerial };
  const pending = prepareFusedViewSkyRuntime({ device: f.device, sources, pipelines, aerial: f.aerial, contracts });
  sources.directPrepare = 'mutated'; sources.specularSolar = 'mutated';
  pipelines.directPrepare = pipeline('mutated'); f.aerial.producer = pipeline('mutated');
  f.aerial.producerLayout = {}; contracts.layouts.shade.push({ binding: 7 });
  gate.resolve();
  const result = await pending;
  assert.deepEqual(f.modules.map(m => m.code), ['producer-source', 'direct-source', 'specular-source']);
  assert.deepEqual(f.compiled.map(p => p.compute.entryPoint), ['aerialFieldMain', 'directMain', 'specularMain']);
  assert.equal(f.compiled[0].layout.bindGroupLayouts[0], original.producer.getBindGroupLayout(0));
  assert.equal(f.compiled[0].layout.bindGroupLayouts[1], original.producerLayout);
  assert.equal(f.compiled[1].layout.bindGroupLayouts[0], 'direct:0');
  assert.equal(f.compiled[2].layout.bindGroupLayouts[2], 'specular:2');
  assert.equal(result.originalProducer, original.producer);
  assert.deepEqual(result.directEntries, [0]);
  assert.deepEqual(f.layouts[0].entries.map(e => e.binding), [0, 10]);
  assert.deepEqual(f.layouts[0].entries.at(-1).storageTexture,
    { access: 'read-only', format: 'rgba32float', viewDimension: '2d' });
});

test('prepare precedes Trace without dispatch, then one fused producer and the original borrowed resolve run', async () => {
  const f = fixture(), ready = f.owner.prepare(f.options);
  assert.equal(f.events.length, 0);
  assert.deepEqual(f.textures[0].desc.size, [18, 17]);
  assert.equal(f.textures[0].desc.format, 'rgba32float');
  assert.equal(ready.directStageEffects.directPrepare, f.groups[1]);
  assert.equal(ready.specularStageEffects.specularSolarLighting, f.groups[2]);
  assert.deepEqual(f.groups[0].desc.entries.map(e => e.binding), [0, 2, 10]);
  f.events.push(['Trace']);
  const metadata = ready.encodeProducer();
  f.borrowed.encode(f.borrowOptions(metadata));
  assert.deepEqual(f.events.filter(e => ['Trace', 'begin'].includes(e[0])),
    [['Trace'], ['begin', 'fused-view-sky-produce'], ['begin', 'aerial-field-resolve']]);
  assert.deepEqual(f.events.filter(e => e[0] === 'pipeline').map(e => e[1]), [f.runtime.producer, f.aerial.resolve]);
  assert.deepEqual(f.events.filter(e => e[0] === 'dispatch'), [['dispatch', 3, 3], ['dispatch', 5, 5]]);
  assert.equal(f.groups.at(-1).desc.entries.at(-1).resource, metadata.view);
  assert.throws(() => ready.encodeProducer(), /Stale\/duplicate/);
  await f.owner.afterSubmit(f.options.encoder);
});

test('view slots, source identities and active frame mismatches reject before accidental reuse', async () => {
  const f = fixture();
  for (const patch of [{ slot: -1 }, { slot: 4 }, { viewWidth: 81 }, { views: {} },
    { aerial: { ...f.aerial, producer: {} } }, { aerial: { ...f.aerial, resolve: {} } },
    { aerial: { ...f.aerial, producerLayout: {} } }]) {
    assert.throws(() => f.owner.prepare({ ...f.options, ...patch }));
  }
  assert.equal(f.textures.length, 0);
  const left = f.owner.prepare(f.options);
  assert.throws(() => f.owner.prepare(f.options), /already reserved/);
  assert.throws(() => f.owner.prepare({ ...f.options, encoder: f.encoder() }), /previous fused sky frame/);
  assert.throws(() => f.owner.afterSubmit(f.options.encoder), /Incomplete/);
  const right = f.owner.prepare({ ...f.options, slot: 1, viewOffsetX: 40 });
  assert.equal(f.textures.length, 2);
  assert.notEqual(left.encodeProducer().view, right.encodeProducer().view);
  assert.throws(() => f.owner.afterSubmit(f.encoder()), /Incomplete/);
  await f.owner.afterSubmit(f.options.encoder);
});

test('resized textures retire only after the submission fence resolves', async () => {
  const f = fixture();
  f.owner.prepare(f.options).encodeProducer(); await f.owner.afterSubmit(f.options.encoder);
  const next = { ...f.options, encoder: f.encoder(), viewWidth: 37 };
  f.owner.prepare(next).encodeProducer();
  assert.equal(f.textures[0].destroyed, 0);
  const submitted = f.owner.afterSubmit(next.encoder);
  assert.equal(f.fences.length, 1); assert.equal(f.textures[0].destroyed, 0);
  f.fences[0].resolve(); await submitted;
  assert.equal(f.textures[0].destroyed, 1); assert.equal(f.textures[1].destroyed, 0);
});

test('concurrent disposal shares a promise, waits outstanding retirements and destroys once', async () => {
  const f = fixture();
  f.owner.prepare(f.options).encodeProducer(); await f.owner.afterSubmit(f.options.encoder);
  const next = { ...f.options, encoder: f.encoder(), viewWidth: 37 };
  f.owner.prepare(next).encodeProducer();
  const submitted = f.owner.afterSubmit(next.encoder);
  const a = f.owner.dispose(), b = f.owner.dispose(); assert.equal(a, b);
  assert.throws(() => f.owner.prepare(f.options), /closed/);
  f.fences[0].resolve(); await submitted;
  for (let i = 0; i < 10 && f.fences.length < 2; i++) await Promise.resolve();
  assert.equal(f.fences.length, 2); assert.equal(f.textures[1].destroyed, 0);
  f.fences[1].resolve(); await Promise.all([a, b]);
  assert.deepEqual(f.textures.map(t => t.destroyed), [1, 1]);
  await f.owner.dispose(); assert.deepEqual(f.textures.map(t => t.destroyed), [1, 1]);
});

test('aborted or submitted records cannot produce later; unsubmitted disposal requires explicit discard', async () => {
  const f = fixture(), first = f.owner.prepare(f.options);
  assert.throws(() => f.owner.abortFrame(f.encoder()), /Wrong/);
  await assert.rejects(f.owner.dispose(), /Discard unsubmitted/);
  f.owner.abortFrame(f.options.encoder);
  assert.throws(() => first.encodeProducer(), /Stale\/duplicate/);
  const next = { ...f.options, encoder: f.encoder() }, second = f.owner.prepare(next);
  second.encodeProducer(); await f.owner.afterSubmit(next.encoder);
  assert.throws(() => second.encodeProducer(), /Stale\/duplicate/);
  f.owner.abortFrame(next.encoder);
  const disposal = f.owner.dispose(); await Promise.resolve(); await Promise.resolve();
  f.fences.at(-1).resolve(); await disposal;
  assert.equal(f.textures[0].destroyed, 1);
});

test('borrowed metadata rejects encoder, scene, hit-view, source, format and dimension mismatches', () => {
  const f = fixture(), metadata = f.owner.prepare(f.options).encodeProducer();
  for (const key of ['encoder', 'sceneBindGroup', 'hit0', 'hit2', 'sourceProducer', 'sourceResolve',
    'targetWidth', 'targetHeight', 'viewWidth', 'viewHeight', 'viewOffsetX', 'format', 'view']) {
    const before = f.events.length;
    assert.throws(() => f.borrowed.encode(f.borrowOptions({ ...metadata, [key]: key === 'view' ? null : {} })),
      /frame\/source\/view mismatch/);
    assert.equal(f.events.length, before);
  }
  assert.equal(f.textures.length, 1);
});

test('aerial borrower never destroys the fused field or borrowed frame targets on transition/dispose', async () => {
  const f = fixture(), metadata = f.owner.prepare(f.options).encodeProducer();
  f.borrowed.encode({ ...f.borrowOptions(metadata), preparedField: undefined });
  f.borrowed.encode(f.borrowOptions(metadata)); f.borrowed.dispose(); f.borrowed.dispose();
  assert.equal(f.textures.length, 2); assert.equal(f.textures[0].destroyed, 0);
  assert.equal(f.textures[1].destroyed, 1, 'only the aerial-owned allocation is destroyed by its owner');
  await f.owner.afterSubmit(f.options.encoder);
  const disposal = f.owner.dispose(); await Promise.resolve(); await Promise.resolve();
  f.fences.at(-1).resolve(); await disposal;
  assert.equal(f.textures[0].destroyed, 1);
  assert.equal(f.textures[1].destroyed, 1);
  for (const target of Object.values(f.views)) assert.equal(target.destroyed, 0);
});
