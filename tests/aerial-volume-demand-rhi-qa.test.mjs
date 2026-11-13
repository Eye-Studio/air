import test from 'node:test';
import assert from 'node:assert/strict';
import { createAerialVolumeDemandRhiQa } from '../tools/helpers/aerial-volume-demand-rhi-qa.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

globalThis.GPUTextureUsage = { STORAGE_BINDING: 8 };
const config = { tilePixels: 16, depthSegments: 32, farDistance: 1e6, depthScale: 1 };
const { window, ray, manifest } = await loadRayTransport('direct');
window.EngineWebGPUAerialField = { create() { throw Error('Legacy owner must not run'); } };
const source = manifest.buildRayPassWGSL(manifest.createRuntimeRaySourceProvider(ray), 'atmosphere', {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, primarySkyDeferred: false, pruneStageFunctions: false,
});
const qa = createAerialVolumeDemandRhiQa({ config, maxBytes: 64 * 1024 ** 2 });
qa.install(window);
const graph = window.EngineAerialField.build(source);
const selector = window.EngineWgslModuleSelector;
const producerCode = selector.selectStageModuleSource(graph.producer, 'aerialFieldMain');

test('exact producer layout gains bounds, while resolve stays seven storage textures', () => {
  const st = (binding, format, access) => ({ binding, visibility: 4, storageTexture: { format, access, viewDimension: '2d' } });
  const before = { entries: [st(0, 'rgba32float', 'read-only'), st(2, 'rgba16float', 'read-only'), st(10, 'rgba32float', 'write-only')] };
  const copy = structuredClone(before), after = qa.adaptBindGroupLayoutDescriptor(before);
  assert.deepEqual(before, copy); assert.deepEqual(after.entries.map(e => e.binding), [10, 11]);
  assert.equal(after.entries[0].storageTexture.viewDimension, '3d');
  assert.equal(after.entries[1].storageTexture.format, 'r32uint');
  const resolve = qa.adaptBindGroupLayoutDescriptor({ entries: [0, 1, 2, 3, 5, 9, 10].map(binding =>
    st(binding, [0, 10].includes(binding) ? 'rgba32float' : 'rgba16float', binding === 5 ? 'write-only' : 'read-only')) });
  assert.equal(resolve.entries.length, 7);
});

test('demand pipeline is awaited before publishing producer and real owner dispatches three passes', async () => {
  const calls = [], passes = [];
  const device = { limits: { maxTextureDimension2D: 8192, maxTextureDimension3D: 2048 },
    createBindGroupLayout: desc => ({ desc }), createPipelineLayout: desc => ({ desc }),
    createShaderModule: desc => ({ desc, getCompilationInfo: async () => ({ messages: [] }) }),
    createComputePipelineAsync: async desc => { calls.push(desc.compute.entryPoint); return { entry: desc.compute.entryPoint }; },
    createTexture: desc => ({ desc, createView() { return {}; }, destroy() {} }), createBindGroup: desc => ({ desc }) };
  const module = device.createShaderModule({ code: producerCode }), layout = device.createPipelineLayout({ bindGroupLayouts: [{}, {}] });
  qa.noteModule(module, { code: producerCode }); qa.notePipelineLayout(layout, layout.desc);
  const producer = await qa.createPipeline(device, { layout, compute: { module, entryPoint: 'aerialFieldMain' } });
  assert.deepEqual(calls, ['aerialDemandMain', 'aerialFieldMain']);
  const owner = window.EngineWebGPUAerialField.create({ device });
  const views = Object.fromEntries(['gbufHit0View', 'gbufHit1View', 'gbufHit2View', 'gbufHit3View', 'fxColorView', 'fxTempView'].map(k => [k, {}]));
  owner.encode({ encoder: { beginComputePass({ label }) { passes.push(label); return {
    setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {},
  }; } }, runtime: { producer, producerLayout: {}, resolve: {}, resolveLayout: {} }, sceneBindGroup: {}, views,
  input: 'fxTemp', targetWidth: 513, targetHeight: 321, viewWidth: 513, viewHeight: 321 });
  owner.dispose();
  assert.deepEqual(passes, ['aerial-volume-demand', 'aerial-volume-produce', 'aerial-volume-resolve']);
  assert.equal(qa.receipt().demandPipelineCount, 1); assert.equal(qa.receipt().demandCount, 1);
});

test('unregistered producer metadata and failed demand compilation never publish ready runtime', async () => {
  const desc = { layout: {}, compute: { module: {}, entryPoint: 'aerialFieldMain' } };
  await assert.rejects(qa.createPipeline({}, desc), /Authenticated/);
  const layout = {}, module = {};
  qa.noteModule(module, { code: producerCode }); qa.notePipelineLayout(layout, { bindGroupLayouts: [{}, {}] });
  let attempts = 0;
  await assert.rejects(qa.createPipeline({ createBindGroupLayout() { return {}; }, createShaderModule() {
    return { getCompilationInfo: async () => ({ messages: [] }) };
  }, createPipelineLayout() { return {}; }, async createComputePipelineAsync() { attempts++; throw Error('demand rejected'); } },
  { layout, compute: { module, entryPoint: 'aerialFieldMain' } }), /demand rejected/);
  assert.equal(attempts, 1); assert.equal(qa.receipt().demandPipelineCount, 1);
});
