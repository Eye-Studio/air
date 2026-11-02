import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createSpecularSkyViewOwner, prepareSpecularSkyView } from '../rhi/specular-sky-view.mjs';

globalThis.GPUBufferUsage ??= { UNIFORM: 64, STORAGE: 128, INDIRECT: 256, COPY_DST: 8, COPY_SRC: 4 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, STORAGE_BINDING: 8 };

function harness() {
  const events = [], buffers = [], textures = [], groups = [], fences = [], modules = [], pipelines = [];
  const pipeline = name => ({ name, getBindGroupLayout: index => ({ name, index }) });
  const demand = { classify: pipeline('classify'), finalize: pipeline('finalize') };
  const runtime = { producer: pipeline('producer'), consumer: pipeline('consumer'), demand };
  const resource = descriptor => ({ ...descriptor, destroyed: 0, destroy() { this.destroyed++; } });
  const device = {
    queue: {
      writeBuffer(buffer, offset, data) { events.push(['write', buffer, offset, [...data]]); },
      onSubmittedWorkDone() { return new Promise((resolve, reject) => fences.push({ resolve, reject })); },
    },
    createBuffer(descriptor) { const buffer = resource(descriptor); buffers.push(buffer); return buffer; },
    createTexture(descriptor) {
      const texture = resource(descriptor);
      texture.createView = () => ({ texture }); textures.push(texture); return texture;
    },
    createSampler: descriptor => ({ sampler: descriptor }),
    createBindGroup(descriptor) { groups.push(descriptor); return descriptor; },
    createBindGroupLayout: descriptor => descriptor,
    createPipelineLayout: descriptor => descriptor,
    createShaderModule(descriptor) {
      modules.push(descriptor); return { ...descriptor, getCompilationInfo: async () => ({ messages: [] }) };
    },
    async createComputePipelineAsync(descriptor) { pipelines.push(descriptor); return pipeline(descriptor.compute.entryPoint); },
  };
  const makeEncoder = () => ({
    clearBuffer(buffer) { events.push(['clear', buffer]); },
    beginComputePass({ label }) {
      events.push(['begin', label]);
      return {
        setPipeline: p => events.push(['pipeline', p]),
        setBindGroup: (index, group, offsets) => events.push(['group', index, group, offsets]),
        dispatchWorkgroups: (...grid) => events.push(['dispatch', ...grid]),
        dispatchWorkgroupsIndirect: (...args) => events.push(['indirect', ...args]),
        end: () => events.push(['end']),
      };
    },
  });
  const encoder = makeEncoder();
  const owner = createSpecularSkyViewOwner({ device, demandRuntime: demand });
  const input = { encoder, runtime, sceneBindGroup: {}, uniform: {}, slot: 0,
    hit0: {}, hit1: {}, hit2: {}, width: 17, height: 9, minEligible: 100 };
  return { device, owner, input, runtime, demand, encoder, makeEncoder, events, buffers, textures, groups, fences, modules, pipelines };
}
const binding = (group, index) => group.entries.find(e => e.binding === index).resource;
async function nextFence(h, index) {
  for (let i = 0; i < 20 && !h.fences[index]; i++) await Promise.resolve();
  assert.ok(h.fences[index], 'expected a queued completion fence');
  return h.fences[index];
}
async function close(h, fenceIndex = h.fences.length) {
  const done = h.owner.dispose(); (await nextFence(h, fenceIndex)).resolve(); await done;
}

test('current demand resets -> classify -> finalize -> indirect producer -> consumer resources', async () => {
  const h = harness(); h.owner.beginFrame();
  const lease = h.owner.encode(h.input);
  assert.deepEqual(h.events.filter(e => e[0] === 'begin').map(e => e[1]), [
    'specular-sky-demand-classify', 'specular-sky-demand-finalize', 'specular-sky-view-produce',
  ]);
  assert.deepEqual(h.events.filter(e => e[0] === 'write')[0][3], [17, 9, 100, 1]);
  const clears = h.events.filter(e => e[0] === 'clear').map(e => e[1]);
  assert.equal(clears.length, 2);
  assert.ok(h.events.findIndex(e => e[0] === 'begin') > h.events.findLastIndex(e => e[0] === 'clear'));
  assert.deepEqual(h.events.filter(e => e[0] === 'dispatch'), [['dispatch', 3, 2, 1], ['dispatch', 1, 1, 1]]);
  const indirect = h.events.find(e => e[0] === 'indirect');
  assert.equal(indirect[2], 16);
  assert.equal(indirect[1], clears[1]);
  const scratch = {}, parameters = {};
  const consumer = lease.group2({ scratch, parameters });
  assert.equal(lease.pipeline, h.runtime.consumer);
  assert.equal(binding(consumer, 0).buffer, scratch);
  assert.deepEqual(binding(consumer, 1), { buffer: parameters, size: 16 });
  assert.deepEqual(binding(consumer, 4), { buffer: indirect[1], size: 32 });
  assert.equal(indirect[1].usage & GPUBufferUsage.UNIFORM, GPUBufferUsage.UNIFORM);
  assert.equal(indirect[1].usage & GPUBufferUsage.INDIRECT, GPUBufferUsage.INDIRECT);
  const producer = h.groups.find(g => g.layout.name === 'producer' && g.layout.index === 2);
  assert.deepEqual(producer.entries.map(e => e.binding), [0]);
  assert.equal(binding(producer, 0), binding(consumer, 2));
  assert.notEqual(producer, consumer);
  assert.ok(!producer.entries.some(e => e.resource.buffer), 'producer never binds consumer scratch/control storage');
  assert.equal(h.textures[0].usage, GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING);
  assert.deepEqual(h.textures[0].size, [256, 128]);
  assert.equal(h.textures[0].format, 'rgba16float');
  assert.deepEqual(binding(consumer, 3).sampler, { minFilter: 'linear', magFilter: 'linear', addressModeU: 'repeat', addressModeV: 'clamp-to-edge' });
  h.owner.abort(h.encoder); await close(h);
});

test('fresh frame generations reset demand and regenerate a reused same-view texture', async () => {
  const h = harness(); h.owner.beginFrame();
  const first = h.owner.encode(h.input), args = { scratch: {}, parameters: {} };
  const firstGroup = first.group2(args);
  assert.equal(first.group2(args), firstGroup);
  h.owner.afterSubmit(h.encoder);
  assert.throws(() => first.group2(args), /Stale/);
  h.owner.beginFrame();
  assert.throws(() => first.group2(args), /Stale/);
  const second = h.owner.encode(h.input);
  assert.equal(second.group2(args), firstGroup);
  assert.throws(() => first.group2(args), /Stale/);
  assert.equal(h.textures.length, 1);
  assert.equal(h.buffers.length, 3);
  assert.equal(h.events.filter(e => e[0] === 'indirect').length, 2);
  assert.equal(h.events.filter(e => e[0] === 'clear').length, 4);
  assert.deepEqual(h.events.filter(e => e[0] === 'write').map(e => e[3][3]), [1, 2]);
  const changed = second.group2({ ...args, parameters: {} });
  assert.notEqual(changed, firstGroup);
  assert.equal(binding(changed, 0).buffer, args.scratch);
  assert.notEqual(second.group2({ scratch: {}, parameters: args.parameters }), changed);
  h.owner.abort(h.encoder); await close(h);
});

test('slots require immutable distinct uniforms, controls and textures; invalid views allocate nothing', async () => {
  const h = harness();
  assert.throws(() => h.owner.encode(h.input), /view\/config/);
  h.owner.beginFrame();
  for (const change of [{ slot: 3 }, { width: 0 }, { height: 1.5 }, { minEligible: 0 }])
    assert.throws(() => h.owner.encode({ ...h.input, ...change }), /view\/config/);
  assert.equal(h.buffers.length, 0); assert.equal(h.textures.length, 0);
  const left = h.owner.encode(h.input);
  assert.throws(() => h.owner.encode(h.input), /reused/);
  assert.throws(() => h.owner.encode({ ...h.input, slot: 1 }), /distinct immutable/);
  const right = h.owner.encode({ ...h.input, slot: 1, uniform: {} });
  const args = { scratch: {}, parameters: {} }, l = left.group2(args), r = right.group2(args);
  assert.notEqual(binding(l, 2), binding(r, 2));
  assert.notEqual(binding(l, 4).buffer, binding(r, 4).buffer);
  assert.equal(h.owner.getStatus().textures, 2);
  h.owner.abort(h.encoder); await close(h);
});

test('submitted/aborted/closed lifecycle enforces encoder identity and stale lease rejection', async () => {
  const h = harness(); h.owner.beginFrame(); const lease = h.owner.encode(h.input);
  const args = { scratch: {}, parameters: {} };
  assert.throws(() => h.owner.beginFrame(), /submit or abort/);
  assert.throws(() => h.owner.encode({ ...h.input, encoder: h.makeEncoder(), slot: 1, uniform: {} }), /encoder identity/);
  assert.throws(() => h.owner.afterSubmit({}), /submission identity/);
  assert.throws(() => h.owner.abort({}), /abort identity/);
  await assert.rejects(h.owner.dispose(), /submit or abort/);
  assert.equal(lease.group2(args).entries.length, 5, 'failed early close does not close active owner');
  h.owner.abort(h.encoder);
  assert.throws(() => lease.group2(args), /Stale/);
  assert.throws(() => h.owner.encode({ ...h.input, slot: 1, uniform: {} }), /reused/);
  h.owner.beginFrame();
  const nextEncoder = h.makeEncoder();
  const next = h.owner.encode({ ...h.input, encoder: nextEncoder });
  h.owner.afterSubmit(nextEncoder);
  assert.throws(() => next.group2(args), /Stale/);
  const done = h.owner.dispose();
  assert.equal(h.owner.dispose(), done);
  assert.throws(() => h.owner.beginFrame(), /closed/);
  assert.throws(() => h.owner.encode(h.input), /closed/);
  (await nextFence(h, 0)).resolve(); await done;
  await h.owner.dispose();
  assert.ok([...h.buffers, ...h.textures].every(r => r.destroyed === 1));
});

test('runtime identity rejects before any work and new compatible runtime gets separate bind groups', async () => {
  const h = harness(); h.owner.beginFrame();
  for (const runtime of [null, {}, { ...h.runtime, demand: { ...h.demand } }, { ...h.runtime, producer: null }, { ...h.runtime, consumer: null }])
    assert.throws(() => h.owner.encode({ ...h.input, runtime }), /runtime identity/);
  assert.throws(() => h.owner.encode({ ...h.input, sceneBindGroup: null }), /runtime identity/);
  assert.equal(h.events.length, 0); assert.equal(h.textures.length, 0);
  const args = { scratch: {}, parameters: {} };
  const first = h.owner.encode(h.input).group2(args); h.owner.abort(h.encoder); h.owner.beginFrame();
  const runtime = { ...h.runtime };
  const second = h.owner.encode({ ...h.input, runtime }).group2(args);
  assert.notEqual(first, second);
  assert.equal(binding(first, 2), binding(second, 2));
  h.owner.abort(h.encoder); await close(h);
});

test('failed disposal fence retains buffers/textures and retry destroys each exactly once', async () => {
  const h = harness(); h.owner.beginFrame(); h.owner.encode(h.input); h.owner.afterSubmit(h.encoder);
  const failed = h.owner.dispose(); (await nextFence(h, 0)).reject(Error('device fence failure'));
  await assert.rejects(failed, /device fence failure/);
  assert.ok([...h.buffers, ...h.textures].every(r => !r.destroyed));
  assert.throws(() => h.owner.beginFrame(), /closed/);
  await close(h, 1);
  assert.ok([...h.buffers, ...h.textures].every(r => r.destroyed === 1));
  assert.equal(h.owner.getStatus().textures, 0);
});

test('changed-view control retirement is fenced, retryable and does not retire the angular texture', async () => {
  const h = harness(); h.owner.beginFrame(); h.owner.encode(h.input); h.owner.afterSubmit(h.encoder);
  h.owner.beginFrame(); h.owner.encode({ ...h.input, width: 18 }); h.owner.afterSubmit(h.encoder);
  assert.equal(h.owner.getStatus().retired, 1); assert.equal(h.textures.length, 1);
  const failed = h.owner.retire(); (await nextFence(h, 0)).reject(Error('retire failure'));
  await assert.rejects(failed, /retire failure/);
  assert.equal(h.owner.getStatus().retired, 1);
  assert.ok([...h.buffers, ...h.textures].every(r => !r.destroyed));
  const retry = h.owner.retire(); (await nextFence(h, 1)).resolve(); await retry;
  assert.ok(h.buffers.slice(0, 3).every(r => r.destroyed === 1));
  assert.ok(h.buffers.slice(3).every(r => !r.destroyed)); assert.equal(h.textures[0].destroyed, 0);
  await close(h, 2);
  assert.ok([...h.buffers, ...h.textures].every(r => r.destroyed === 1));
});

const { ray, manifest, window: host } = await loadRayTransport('specular');
const selector = host.EngineWgslModuleSelector;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
  cloudTransport: false, lineLighting: false, reliefSourceCapability: 'single-point-v3' };
const producerBase = manifest.buildRayPassWGSL(ray, 'atmosphere', { ...params, pruneStageFunctions: false });
const solarSource = manifest.buildSpecularTransportWGSL(ray, params).files['specular-solar-lighting.wgsl'];
const sceneLayout = { entries: [{ binding: 0, visibility: 4, buffer: { type: 'uniform' } }] };
const effectsLayout = { entries: [] };
const transportLayout = { entries: [
  { binding: 0, visibility: 4, buffer: { type: 'storage', minBindingSize: 384 } },
  { binding: 1, visibility: 4, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } },
] };
const preparation = h => ({ device: h.device, ray, selector, producerBase, solarSource,
  sceneLayout, effectsLayout, transportLayout, demandRuntime: h.demand });

test('prepare compiles actual canonical closures through fake cache and preserves dynamic scratch/tile layout', async () => {
  const h = harness(), calls = [], before = JSON.stringify(transportLayout);
  let openChecks = 0;
  const runtime = await prepareSpecularSkyView({ ...preparation(h), assertOpen: () => openChecks++,
    pipelineCache: { async getCompute(device, descriptor) {
      assert.equal(device, h.device); calls.push(descriptor);
      selector.selectStageModuleSource(descriptor.code, descriptor.entryPoint);
      descriptor.assertOpen();
      return { entryPoint: descriptor.entryPoint };
    } },
  });
  assert.deepEqual(calls.map(c => c.entryPoint), ['specularSkyViewMain', 'specularMain']);
  assert.equal(runtime.demand, h.demand); assert.ok(Object.isFrozen(runtime)); assert.equal(openChecks, 6);
  assert.equal(runtime.consumer.entryPoint, 'specularMain');
  assert.equal(JSON.stringify(transportLayout), before);
  assert.deepEqual(calls[0].bindGroups, [sceneLayout, { entries: [] }, { entries: [
    { binding: 0, visibility: 4, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
  ] }]);
  assert.equal(calls[1].bindGroups[0], sceneLayout); assert.equal(calls[1].bindGroups[1], effectsLayout);
  const entries = calls[1].bindGroups[2].entries;
  assert.deepEqual(entries.slice(0, 2), transportLayout.entries);
  assert.equal(entries[1].buffer.hasDynamicOffset, true);
  assert.deepEqual(entries.slice(2).map(e => [e.binding, e.texture?.sampleType ?? e.sampler?.type ?? e.buffer?.minBindingSize]),
    [[2, 'float'], [3, 'filtering'], [4, 32]]);
  assert.match(calls[0].code, /integrateAtmosphere\(rd, -1.0\)/);
  assert.match(calls[1].code, /skyDemand.completion == 0x534b5931u/);
});

test('prepare without cache uses explicit pipeline layouts and can build canonical demand runtime', async () => {
  const h = harness();
  const runtime = await prepareSpecularSkyView({ ...preparation(h), demandRuntime: undefined });
  assert.deepEqual(h.modules.map(m => m.label), [
    'specularSkyViewMain', 'specularMain', 'specularSkyDemandClassifyMain', 'specularSkyDemandFinalizeMain',
  ]);
  for (const module of h.modules) selector.selectStageModuleSource(module.code, module.label);
  assert.equal(runtime.demand.classify.name, 'specularSkyDemandClassifyMain');
  assert.equal(runtime.demand.finalize.name, 'specularSkyDemandFinalizeMain');
  assert.deepEqual(h.pipelines[1].layout.bindGroupLayouts[2].entries.slice(0, 2), transportLayout.entries);
  assert.equal(h.pipelines[0].layout.bindGroupLayouts.length, 3);
});

test('prepare surfaces compile/cache errors and rejects late closure before publishing runtime', async () => {
  const h = harness();
  h.device.createShaderModule = () => ({ getCompilationInfo: async () => ({ messages: [{ type: 'error', message: 'bad shader' }] }) });
  await assert.rejects(prepareSpecularSkyView(preparation(h)), /bad shader/);
  assert.equal(h.pipelines.length, 0);
  await assert.rejects(prepareSpecularSkyView({ ...preparation(h),
    pipelineCache: { getCompute: async () => { throw Error('cache failed'); } } }), /cache failed/);
  let closed = false, calls = 0;
  await assert.rejects(prepareSpecularSkyView({ ...preparation(h),
    assertOpen() { if (closed) throw Error('late close'); },
    pipelineCache: { async getCompute() { calls++; closed = true; return {}; } },
  }), /late close/);
  assert.equal(calls, 1);
});
