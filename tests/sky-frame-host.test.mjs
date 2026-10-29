import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
function host() {
  const builds = [], buffers = [], pipelines = [], groups = [], producers = [];
  const manifest = {
    PRO_RENDER_CORE_ORDER: ['trace', 'direct', 'resolve', 'output'],
    PRO_RENDER_REFLECTION_ORDER: ['glass', 'specular', 'glossy', 'indirect', 'atmosphere'],
    PRO_RENDER_OPTIONAL_ORDER: ['outputDof'],
    PASSES: Object.fromEntries(['trace', 'resolve', 'output', 'indirect', 'atmosphere', 'outputDof']
      .map(id => [id, { entryPoints: { compute: id + 'Main' } }])),
    buildRayPassWGSL(_, id, params) { builds.push({ id, params }); return id + ':' + !!params.skyFrame; },
  };
  for (const family of ['Direct', 'Glass', 'Specular', 'Glossy']) {
    const id = family.toLowerCase(), stages = [{ id: id + 'Prepare', file: id + '.wgsl' }];
    manifest[id.toUpperCase() + '_TRANSPORT_STAGES'] = stages;
    manifest['build' + family + 'TransportWGSL'] = (_, params) => {
      builds.push({ id, params });
      return { files: { [id + '.wgsl']: id + ':' + !!params.skyFrame }, manifest: { bytesPerPixel: 16 } };
    };
  }
  manifest.getGlassTransportStages = () => manifest.GLASS_TRANSPORT_STAGES;
  const device = {
    createBindGroupLayout: descriptor => descriptor,
    createSampler: descriptor => descriptor,
    createTexture: descriptor => ({ ...descriptor, createView: () => ({ descriptor }), destroy() {} }),
    createPipelineLayout: descriptor => descriptor,
    createBindGroup: descriptor => { groups.push(descriptor); return descriptor; },
    createBuffer: descriptor => { const buffer = { ...descriptor, destroyed: 0, destroy() { this.destroyed++; } }; buffers.push(buffer); return buffer; },
    createShaderModule: descriptor => ({ ...descriptor, getCompilationInfo: async () => ({ messages: [] }) }),
    createComputePipelineAsync: async descriptor => { pipelines.push(descriptor); return descriptor; },
  };
  const window = { EngineRayPassManifest: manifest, EngineShaderChunks: { webgpuRay: {
    createSkyFrameProducerWGSL: (base, options) => { producers.push({ base, options }); return 'producer:' + base; },
    createSkyViewLutProducerWGSL: base => 'sky-lut-producer:' + base,
  } } };
  const context = vm.createContext({ window, GPUShaderStage: { COMPUTE: 4 },
    GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 }, GPUTextureUsage: { STORAGE_BINDING: 8, TEXTURE_BINDING: 4 }, performance, console: { info() {} } });
  for (const file of ['engine/render/reflection-demand.js', 'rhi/webgpu-sky-frame.js', 'rhi/webgpu-pro-pipelines.js'])
    vm.runInContext(read(file), context);
  return { builds, buffers, pipelines, groups, producers, create: options => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 1, worldGeometry: true, primaryWater: false, cloudTransport: false,
    sceneBuffers: {}, sceneTextures: {}, ...options,
  }) };
}

test('host creates a storage producer before cached consumers and separates aliased layouts', async () => {
  const state = host(), owner = await state.create({ skyFrame: true });
  assert.equal(state.pipelines[0].label, 'pro-skyFrame-pipeline');
  const producerLayouts = state.pipelines[0].layout.bindGroupLayouts;
  assert.ok(!producerLayouts[0].entries.some(entry => entry.binding === 19));
  assert.equal(producerLayouts[1].entries.length, 0);
  assert.equal(producerLayouts[2].entries[0].buffer.type, 'storage');
  for (const pipeline of state.pipelines.slice(1))
    assert.equal(pipeline.layout.bindGroupLayouts[0].entries.at(-1).binding, 19);
  assert.equal(state.builds[0].params.skyFrame, undefined);
  assert.ok(state.builds.slice(1).every(build => build.params.skyFrame === true));
  const uniform = {}, first = owner.createSceneBindGroup(uniform), replacement = owner.createSceneBindGroup(uniform, {});
  assert.equal(state.buffers.length, 1);
  assert.equal(first.entries.at(-1).resource.buffer, replacement.entries.at(-1).resource.buffer);
  const events = [], encoder = { beginComputePass(descriptor) { events.push(descriptor.label); return {
    setPipeline() {}, setBindGroup(index, group) { if (index === 0) assert.ok(!group.entries.some(entry => entry.binding === 19)); },
    dispatchWorkgroups(n) { assert.equal(n, 1); }, end() { events.push('end'); },
  }; } };
  owner.beginSkyFrame(); owner.assertSkyFrameViewAvailable(first); owner.encodeSkyFrame(encoder, first);
  assert.deepEqual(events, ['pro-skyFrame', 'end']);
  assert.throws(() => owner.assertSkyFrameViewAvailable(replacement), /already produced/);
  owner.beginSkyFrame(); owner.encodeSkyFrame(encoder, replacement);
  owner.disposeSkyFrame(); owner.disposeSkyFrame();
  assert.equal(state.buffers[0].destroyed, 1);
  assert.throws(() => owner.encodeSkyFrame(encoder, first), /disposed/);
});

test('cloud publication reuses the exact producer and retains cached consumer admission', async () => {
  const state = host(), owner = await state.create({ skyFrame: true });
  const producer = owner.pipelines.skyFrame;
  owner.setCloudTransportDemand(true);
  for (let attempt = 0; attempt < 100 && owner.getCloudTransportStatus().state !== 'prepared'; attempt++)
    await new Promise(resolve => setImmediate(resolve));
  assert.equal(owner.getCloudTransportStatus().state, 'prepared');
  assert.equal(owner.publishCloudTransport(), true);
  assert.equal(owner.pipelines.skyFrame, producer);
  assert.equal(state.pipelines.filter(pipeline => pipeline.label === 'pro-skyFrame-pipeline').length, 1);
  assert.ok(state.builds.filter(build => build.params.cloudTransport === true)
    .every(build => build.params.skyFrame === true));
});

test('SkyView host requires ownership and binds separate sampled/write-only texture layouts', async () => {
  const state = host(), owner = await state.create({ skyFrame: true, skyViewLut: true });
  assert.deepEqual(state.pipelines.slice(0, 2).map(pipeline => pipeline.label), ['pro-skyFrame-pipeline', 'pro-skyViewLut-pipeline']);
  const skyPipeline = state.pipelines[1];
  assert.equal(skyPipeline.layout.bindGroupLayouts[2].entries[0].storageTexture.access, 'write-only');
  assert.ok(!skyPipeline.layout.bindGroupLayouts[0].entries.some(entry => entry.binding >= 19));
  const group = owner.createSceneBindGroup({});
  assert.deepEqual(Array.from(group.entries.slice(-3), entry => entry.binding), [19, 20, 21]);
  assert.equal(group.entries.at(-1).resource.addressModeU, 'repeat');
  assert.ok(state.builds.filter(build => build.params.skyFrame).every(build => build.params.skyViewLut === true));
  await assert.rejects(host().create({ skyViewLut: true }), /requires/);
  await assert.rejects(host().create({ skyViewLut: 1 }), /boolean/);
  const ordinary = await host().create({});
  await assert.rejects(ordinary.compilePass('skyViewLut'), /absent/);
  owner.disposeSkyFrame();
});

test('relief certificate uses canonical producer inputs and the existing per-view ABI', async () => {
  const state = host(), owner = await state.create({ skyFrame: true, globalRelief: true, reliefFrame: true });
  assert.equal(state.producers.length, 1);
  assert.equal(state.producers[0].base, 'direct:false');
  assert.equal(state.producers[0].options.reliefFrame, true);
  assert.ok(state.builds.filter(build => build.params.skyFrame).every(build => build.params.reliefFrame === true));
  const group = owner.createSceneBindGroup({});
  assert.equal(group.entries.at(-1).binding, 19);
  assert.equal(state.buffers[0].size, 32);
  for (const options of [{ reliefFrame: 1 }, { reliefFrame: true },
    { reliefFrame: true, skyFrame: true }, { reliefFrame: true, globalRelief: true }])
    await assert.rejects(host().create(options), /reliefFrame|ReliefFrame/);
  owner.disposeSkyFrame();
});

test('ordinary host has no producer, binding19, or cache allocations; malformed admission fails closed', async () => {
  const state = host(), owner = await state.create({});
  assert.ok(state.pipelines.every(pipeline => pipeline.label !== 'pro-skyFrame-pipeline'));
  assert.ok(state.builds.every(build => build.params.skyFrame === undefined));
  assert.ok(!owner.createSceneBindGroup({}).entries.some(entry => entry.binding === 19));
  owner.beginSkyFrame(); owner.encodeSkyFrame(null, null); owner.disposeSkyFrame();
  assert.equal(state.buffers.length, 0);
  await assert.rejects(owner.compilePass('skyFrame'), /absent from this graph/);
  for (const options of [{ skyFrame: 1 }, { skyFrame: true, primaryWater: true },
    { skyFrame: true, worldGeometry: false }, { skyFrame: true, cooperativeAtmosphere: true }])
    await assert.rejects(host().create(options), /SkyFrame|skyFrame/);
});

test('producer is encoded before the first scene pass, never again for late output', () => {
  const source = read('rhi/webgpu-frame-targets.js');
  const start = source.indexOf('      dispatchProRender('), end = source.indexOf('      dispose:', start);
  const events = [];
  const context = { targetWidth: 8, targetHeight: 8 };
  const dispatch = vm.runInNewContext('({' + source.slice(start, end) + '}).dispatchProRender', context);
  const owner = { getDispatchPlan: () => ({ passes: ['output'], atmosphereInput: null }),
    pipelines: { output: {} }, encodeSkyFrame() { events.push('producer'); } };
  const encoder = { beginComputePass() { events.push('consumer'); return { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }; } };
  dispatch(encoder, owner, {}, { output: {} });
  dispatch(encoder, owner, {}, { output: {} }, { outputOnly: true });
  assert.deepEqual(events, ['producer', 'consumer', 'consumer']);
  const rhi = read('rhi/webgpu.js');
  assert.ok(rhi.indexOf('proPipelines.assertSkyFrameViewAvailable') < rhi.indexOf('writeWebGPUUniforms({', rhi.indexOf('      drawView(view)')));
  assert.match(rhi, /targets.beginFrame\(frame\);\s*proPipelines.beginSkyFrame\(\)/);
  assert.match(rhi, /onSubmittedWorkDone\(\)[\s\S]*?disposeSkyFrame\(\)/);
});
