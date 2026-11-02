import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemandSkyField, prepareDemandSkyRuntime } from '../rhi/demand-sky-field.mjs';

function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
const pipeline = name => ({ name, getBindGroupLayout: n => `${name}:${n}` });
function fixture() {
  const textures = [], buffers = [], groups = [], layouts = [], modules = [], compiled = [], events = [], fences = [];
  const device = {
    limits: { maxTextureDimension2D: 8192, maxStorageBuffersPerShaderStage: 8,
      maxStorageTexturesPerShaderStage: 8, maxComputeWorkgroupsPerDimension: 65535 },
    queue: { onSubmittedWorkDone() { const d = deferred(); fences.push(d); return d.promise; } },
    pushErrorScope() {}, popErrorScope: async () => null,
    createShaderModule(desc) { modules.push(desc); return { getCompilationInfo: async () => ({ messages: [] }) }; },
    createPipelineLayout: desc => desc,
    async createComputePipelineAsync(desc) { compiled.push(desc); return pipeline(desc.label); },
    createBindGroupLayout(desc) { const value = structuredClone(desc); layouts.push(value); return value; },
    createBindGroup(desc) { const value = { desc }; groups.push(value); return value; },
    createTexture(desc) {
      const t = { desc, destroyed: 0, view: {}, createView() { return this.view; }, destroy() { this.destroyed++; } };
      textures.push(t); return t;
    },
    createBuffer(desc) {
      const b = { desc, destroyed: 0, data: new ArrayBuffer(desc.size), getMappedRange() { return this.data; },
        unmap() {}, destroy() { this.destroyed++; } };
      buffers.push(b); return b;
    },
  };
  const pass = () => ({ setPipeline(p) { events.push(['pipeline', p]); },
    setBindGroup(i, g) { events.push(['group', i, g]); }, dispatchWorkgroups(...v) { events.push(['dispatch', ...v]); },
    end() { events.push(['end']); } });
  const encoder = () => ({ beginComputePass(desc) { events.push(['begin', desc.label]); return pass(); } });
  const runtime = { producer: pipeline('producer'), clear: pipeline('clear'), primaryMark: pipeline('primary'),
    specularMark: pipeline('scan'), directEntries: [0, 1, 2, 3, 4], specularEntries: [0, 1, 2, 3, 9],
    layouts: Object.fromEntries(['direct', 'specular', 'produce', 'primary', 'scan', 'clear'].map(n => [n, { name: n }])) };
  const views = Object.fromEntries(['gbufHit0View', 'gbufHit1View', 'gbufHit2View', 'gbufHit3View',
    'litColorView', 'fxScratchView', 'fxTempView'].map(k => [k, { destroyed: 0, destroy() { this.destroyed++; } }]));
  const scratch = { destroyed: 0, destroy() { this.destroyed++; } };
  const options = { encoder: encoder(), sceneBindGroup: {}, views, slot: 0,
    targetWidth: 10, targetHeight: 2, viewWidth: 4, viewHeight: 2, viewOffsetX: 1 };
  const plan = { width: 4, height: 2, tiles: [{ x: 0, y: 0, width: 2, height: 2 }, { x: 2, y: 0, width: 2, height: 2 }] };
  const owner = createDemandSkyField({ device, runtime });
  const tile = (ready, i, p = plan, slot = 0, s = scratch) => ready.stageObserver.encode({
    pass: pass(), scratch: s, plan: p, tile: p.tiles[i], tileIndex: i, slot });
  const complete = (ready, p = plan, slot = 0) => { ready.encodePrimary(); p.tiles.forEach((_, i) => tile(ready, i, p, slot)); ready.seal(); };
  const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  return { device, runtime, views, scratch, options, plan, owner, pass, encoder, tile, complete, flush,
    textures, buffers, groups, layouts, modules, compiled, events, fences };
}

function runtimeInput(f) {
  return { device: f.device, sources: Object.fromEntries(['producer', 'primaryMark', 'specularMark', 'directPrepare', 'specularSolar', 'clear'].map(n => [n, n + '-source'])),
    pipelines: { directPrepare: pipeline('original-direct'), specularSolarLighting: pipeline('original-specular') },
    contracts: { sceneLayout: Array.from({ length: 7 }, (_, binding) => ({ binding, buffer: { type: 'read-only-storage' } })),
      layouts: { shade: [{ binding: 0, storageTexture: { format: 'rgba32float', access: 'read-only' } }],
        specular: [{ binding: 9, storageTexture: { format: 'rgba16float', access: 'read-only' } }] } } };
}

test('runtime snapshots six sources and pipeline identities; layouts enforce unchanged buffer/texture caps', async () => {
  const f = fixture(), args = runtimeInput(f), gate = deferred();
  f.device.createShaderModule = desc => { f.modules.push(desc); return {
    getCompilationInfo: async () => { await gate.promise; return { messages: [] }; } }; };
  const original = { ...args.pipelines }, pending = prepareDemandSkyRuntime(args);
  for (const key of Object.keys(args.sources)) args.sources[key] = 'mutated';
  args.pipelines.directPrepare = pipeline('mutated'); args.pipelines.specularSolarLighting = pipeline('mutated');
  gate.resolve(); const result = await pending;
  assert.deepEqual(f.modules.map(m => m.code), ['clear-source', 'specularMark-source', 'primaryMark-source', 'producer-source', 'directPrepare-source', 'specularSolar-source']);
  assert.equal(result.originals.direct, original.directPrepare); assert.equal(result.originals.specular, original.specularSolarLighting);
  assert.equal(f.compiled[3].layout.bindGroupLayouts[0], 'original-direct:0');
  assert.equal(f.compiled[5].layout.bindGroupLayouts[2], 'original-specular:2');
  assert.deepEqual(result.layouts.produce.entries.map(e => e.binding), [0, 1]);
  assert.deepEqual(result.layouts.primary.entries.map(e => e.binding), [0, 1]);
  assert.deepEqual(result.layouts.scan.entries.map(e => e.buffer.type), ['uniform', 'read-only-storage', 'storage']);
  assert.equal(result.layouts.direct.entries.at(-1).storageTexture.format, 'rgba32float');
  for (const kind of ['storage', 'textures', 'collision']) {
    const g = fixture(), bad = runtimeInput(g);
    if (kind === 'storage') g.device.limits.maxStorageBuffersPerShaderStage = 7;
    if (kind === 'textures') g.device.limits.maxStorageTexturesPerShaderStage = 1;
    if (kind === 'collision') bad.contracts.layouts.shade.push({ binding: 10 });
    await assert.rejects(prepareDemandSkyRuntime(bad), /budget|collision/);
    assert.equal(g.compiled.length, 0);
  }
});

test('primary clear/mark/produce precedes ordered tile scan/produce, seal and submission', async () => {
  const f = fixture(), ready = f.owner.prepare(f.options);
  assert.equal(f.events.length, 0); assert.equal(ready.stageObserver.stageId, 'specularExpand');
  assert.equal(ready.directStageEffects.directPrepare, f.groups[0]);
  assert.equal(ready.specularStageEffects.specularSolarLighting, f.groups[1]);
  f.complete(ready);
  assert.deepEqual(f.events.filter(e => e[0] === 'pipeline').map(e => e[1].name),
    ['clear', 'primary', 'producer', 'scan', 'producer', 'scan', 'producer']);
  assert.deepEqual(f.events.filter(e => e[0] === 'dispatch'),
    [['dispatch', 64, 64], ['dispatch', 1, 1], ['dispatch', 64, 64], ['dispatch', 1], ['dispatch', 64, 64], ['dispatch', 1], ['dispatch', 64, 64]]);
  assert.deepEqual(Array.from(new Uint32Array(f.buffers.find(b => b.desc.label === 'demand-sky-count').data)), [4, 0, 0, 0]);
  await f.owner.afterSubmit(f.options.encoder);
});

test('wrong slots/dimensions, out-of-order tiles, duplicate primary/seal and premature submit reject', async () => {
  const f = fixture();
  for (const patch of [{ slot: -1 }, { slot: 4 }, { viewWidth: 11 }, { viewOffsetX: -1 }, { views: {} }]) {
    assert.throws(() => f.owner.prepare({ ...f.options, ...patch }));
  }
  assert.equal(f.textures.length, 0);
  const ready = f.owner.prepare(f.options);
  assert.throws(() => f.owner.prepare(f.options), /already active/);
  assert.throws(() => f.owner.prepare({ ...f.options, encoder: f.encoder(), slot: 1 }), /already active/);
  assert.throws(() => f.tile(ready, 0), /order\/view/);
  assert.throws(() => ready.seal(), /Incomplete/);
  ready.encodePrimary(); assert.throws(() => ready.encodePrimary(), /Duplicate/);
  assert.throws(() => f.tile(ready, 1), /order\/view/);
  assert.throws(() => f.tile(ready, 0, f.plan, 1), /order\/view/);
  assert.throws(() => f.tile(ready, 0, { ...f.plan, width: 5 }), /order\/view/);
  f.tile(ready, 0); assert.throws(() => f.tile(ready, 0), /order\/view/);
  assert.throws(() => f.owner.afterSubmit(f.options.encoder), /Incomplete/);
  f.tile(ready, 1); ready.seal(); assert.throws(() => ready.seal(), /Incomplete/);
  assert.throws(() => f.owner.afterSubmit(f.encoder()), /Incomplete/);
  await f.owner.afterSubmit(f.options.encoder);
});

test('fixed 512 flags/field allocations reuse per view across dimensions but never alias sibling views', async () => {
  const f = fixture(), first = f.owner.prepare(f.options); f.complete(first);
  const sibling = f.owner.prepare({ ...f.options, slot: 1, viewOffsetX: 5 }); f.complete(sibling, f.plan, 1);
  assert.notEqual(first.fieldForInspection.texture, sibling.fieldForInspection.texture);
  assert.notEqual(first.fieldForInspection.flags, sibling.fieldForInspection.flags);
  assert.deepEqual(f.textures.map(t => t.desc.size), [[512, 512], [512, 512]]);
  assert.equal(first.fieldForInspection.flags.desc.size, 512 * 512 * 4);
  await f.owner.afterSubmit(f.options.encoder);
  const encoder = f.encoder(), resized = f.owner.prepare({ ...f.options, encoder, viewWidth: 5 });
  assert.equal(resized.fieldForInspection.texture, first.fieldForInspection.texture);
  assert.equal(resized.fieldForInspection.flags, first.fieldForInspection.flags);
  assert.equal(f.textures.length, 2); f.owner.abortFrame(encoder);
});

test('parameter-plan replacements retire old uniform buffers only after submission fences', async () => {
  const f = fixture(), first = f.owner.prepare(f.options); f.complete(first);
  await f.owner.afterSubmit(f.options.encoder);
  const old = f.buffers.find(b => b.desc.label === 'demand-sky-count');
  const encoder = f.encoder(), next = f.owner.prepare({ ...f.options, encoder });
  f.complete(next, { ...f.plan, tiles: [...f.plan.tiles] });
  const newer = f.buffers.filter(b => b.desc.label === 'demand-sky-count').at(-1);
  assert.notEqual(newer, old); assert.equal(old.destroyed, 0);
  const submitted = f.owner.afterSubmit(encoder);
  assert.equal(f.fences.length, 1); assert.equal(old.destroyed, 0);
  f.fences[0].resolve(); await submitted; assert.equal(old.destroyed, 1); assert.equal(newer.destroyed, 0);
});

test('stale records, wrong aborts and unsubmitted disposal cannot publish or destroy active fields', async () => {
  const f = fixture(), ready = f.owner.prepare(f.options);
  await assert.rejects(f.owner.dispose(), /Discard unsubmitted/);
  assert.throws(() => f.owner.abortFrame(f.encoder()), /Wrong/);
  f.owner.abortFrame(f.options.encoder);
  assert.throws(() => ready.encodePrimary(), /Stale/); assert.throws(() => ready.seal(), /Stale/);
  const next = { ...f.options, encoder: f.encoder() }, second = f.owner.prepare(next); f.complete(second);
  await f.owner.afterSubmit(next.encoder);
  assert.throws(() => f.tile(second, 0), /Stale/);
  const disposal = f.owner.dispose(); await f.flush();
  assert.throws(() => f.owner.prepare(f.options), /identity/);
  assert.equal(f.textures[0].destroyed, 0); f.fences.at(-1).resolve(); await disposal;
  assert.equal(f.textures[0].destroyed, 1);
});

test('pending preparation honors abort; concurrent disposal waits retirements and one final queue fence', async () => {
  const compile = fixture(), args = runtimeInput(compile), gate = deferred(), abort = new AbortController();
  args.signal = abort.signal;
  compile.device.createShaderModule = desc => { compile.modules.push(desc); return {
    getCompilationInfo: async () => { await gate.promise; return { messages: [] }; } }; };
  const preparation = prepareDemandSkyRuntime(args); abort.abort(Error('cancelled preparation')); gate.resolve();
  await assert.rejects(preparation, /cancelled preparation/); assert.equal(compile.compiled.length, 0);
  const f = fixture(); f.complete(f.owner.prepare(f.options)); await f.owner.afterSubmit(f.options.encoder);
  const encoder = f.encoder(); f.complete(f.owner.prepare({ ...f.options, encoder }), { ...f.plan, tiles: [...f.plan.tiles] });
  const submitted = f.owner.afterSubmit(encoder), a = f.owner.dispose(), b = f.owner.dispose();
  assert.equal(a, b); f.fences[0].resolve(); await submitted; await f.flush();
  assert.equal(f.fences.length, 2); assert.equal(f.textures[0].destroyed, 0);
  f.fences[1].resolve(); await Promise.all([a, b]);
  for (const resource of [...f.textures, ...f.buffers]) assert.equal(resource.destroyed, 1);
  await f.owner.dispose(); for (const resource of [...f.textures, ...f.buffers]) assert.equal(resource.destroyed, 1);
});

test('dispose destroys only owned allocations, never targets or transport scratch', async () => {
  const f = fixture(), ready = f.owner.prepare(f.options); f.complete(ready);
  const scan = f.groups.find(g => g.desc.layout === f.runtime.layouts.scan);
  assert.equal(scan.desc.entries[1].resource.buffer, f.scratch);
  await f.owner.afterSubmit(f.options.encoder);
  const disposal = f.owner.dispose(); await f.flush(); f.fences.at(-1).resolve(); await disposal;
  for (const view of Object.values(f.views)) assert.equal(view.destroyed, 0);
  assert.equal(f.scratch.destroyed, 0);
  for (const resource of [...f.textures, ...f.buffers]) assert.equal(resource.destroyed, 1);
});
