import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadHeadlessRhiHost } from '../tools/helpers/headless-rhi-host.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
function noGpu() {
  return { requestAdapter() { throw Error('GPU execution forbidden in loader tests'); },
    getPreferredCanvasFormat() { throw Error('GPU execution forbidden in loader tests'); } };
}

test('validates explicit GPU, globals and source root', async () => {
  await assert.rejects(loadHeadlessRhiHost(), /gpu must be an object/);
  await assert.rejects(loadHeadlessRhiHost({ gpu: {} }), /requestAdapter/);
  await assert.rejects(loadHeadlessRhiHost({ gpu: noGpu(), globals: [] }), /globals must/);
  await assert.rejects(loadHeadlessRhiHost({ gpu: noGpu(), globals: { document: {} } }), /unsupported/);
  await assert.rejects(loadHeadlessRhiHost({ gpu: noGpu(), sourceRoot: '' }), /sourceRoot/);
  await assert.rejects(loadHeadlessRhiHost({ gpu: noGpu(), sourceRoot: new URL('.', import.meta.url).pathname + '/missing-checkout' }));
});
test('pipeline factory captures the early source hook before renderer loading without GPU execution',async()=>{
  const events=[];
  const host=await loadHeadlessRhiHost({gpu:noGpu(),sourceRoot:root,globals:{GPUShaderStage:{COMPUTE:4}},
    beforePipelineFactoryLoad(window){
      events.push('pipeline');assert.equal(window.EngineWebGPUProPipelines,undefined);
      const original=window.EngineRayPassManifest;
      window.EngineRayPassManifest=Object.freeze({...original,buildRayPassWGSL(){throw Error('early-source-hook');}});
    },beforeRendererLoad(){events.push('renderer');}});
  assert.deepEqual(events,['pipeline','renderer']);assert.equal(host.provenance.qaHooks.beforePipelineFactoryLoad,true);
  const device={createBindGroupLayout:d=>d,createPipelineLayout:d=>d};
  await assert.rejects(host.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,{
    maxSpheres:32,sceneBuffers:{},sceneTextures:{},worldGeometry:false,orbitalGeometry:false,
    primaryWater:false,primaryTransmission:false,cloudTransport:false,
    pipelineCache:{async getCompute(){throw Error('Source hook should run before cache');}},
  }),/early-source-hook/);
  await assert.rejects(loadHeadlessRhiHost({gpu:noGpu(),beforePipelineFactoryLoad:42}),/Synchronous/);
  await assert.rejects(loadHeadlessRhiHost({gpu:noGpu(),beforePipelineFactoryLoad:async()=>{}}),/synchronous/);
});

test('explicit extra shader loading is provenance-tracked and rejects non-shader paths', async () => {
  const host=await loadHeadlessRhiHost({gpu:noGpu(),sourceRoot:root,
    extraIifeFiles:['shaders/webgpu/wgsl-module-selector.js']});
  assert.ok(host.provenance.files.some(row=>row.relativePath==='shaders/webgpu/wgsl-module-selector.js'));
  await assert.rejects(loadHeadlessRhiHost({gpu:noGpu(),sourceRoot:root,extraIifeFiles:['rhi/webgpu.js']}),/explicit shader/);
});

test('registers actual production factories without requesting an adapter or importing the app', async () => {
  const gpu = noGpu();
  const fetch = () => { throw Error('Unexpected fetch'); };
  const createImageBitmap = () => { throw Error('Unexpected image decode'); };
  const host = await loadHeadlessRhiHost({ gpu, globals: { fetch, createImageBitmap }, sourceRoot: root });
  assert.ok(vm.isContext(host.context));
  assert.equal(host.window.window, host.window);
  assert.equal(host.window.navigator.gpu, gpu);
  assert.equal(host.window.fetch, fetch);
  assert.equal(host.window.createImageBitmap, createImageBitmap);
  assert.equal(host.window.document, undefined);
  assert.equal(host.window.Float32Array, Float32Array);
  assert.equal(host.window.ArrayBuffer, ArrayBuffer);
  assert.equal(host.window.structuredClone, structuredClone);
  const source={buffer:{type:'uniform',minBindingSize:16}};
  const cloned=host.window.structuredClone(source);
  assert.deepEqual(cloned,source);
  assert.notEqual(cloned.buffer,source.buffer,'Pruned GPU layouts must not mutate the scene descriptor');
  for (const [namespace, method] of [
    ['EngineWebGPURHI', 'createWebGPURHI'], ['EngineRigidPro', 'create'],
    ['EngineWebGPUTextures', 'createWebGPUSceneTextures'], ['EngineWebGPUPipelines', 'createWebGPUPostPipelines'],
    ['EngineWebGPUProPipelines', 'createWebGPUProRenderPipelines'], ['EngineOpticalView', 'create'],
    ['EngineWebGPUDof', 'create'], ['EngineExposureMeter', 'create'], ['EngineProgressiveCore', 'create'],
    ['EnginePrimarySkyView', 'split'], ['EnginePrimarySkyView', 'createOwner'],
    ['EngineTerrainGpuPacket', 'pack'], ['EngineTerrainGpuPacket', 'createUploadState'],
    ['EngineTerrainGpuPacket', 'createCollectionUploadState'], ['EngineCharacterMath', 'mat4ViewProjRayMatch'],
  ]) assert.equal(typeof host.window[namespace]?.[method], 'function', namespace);
  assert.equal(host.provenance.sourceRoot, realpathSync(root));
  assert.ok(host.provenance.files.length > 50);
  for (const file of host.provenance.files) {
    assert.equal(file.sha256, createHash('sha256').update(readFileSync(file.path)).digest('hex'));
    assert.ok(!file.relativePath.startsWith('..'));
    assert.ok(!/app\.js|game-audio|optical-game|scene-menu/.test(file.relativePath), file.relativePath);
  }
  assert.ok(host.provenance.registration.statements.some(source => source.includes('EngineRigidPro')));
  assert.ok(Object.isFrozen(host.provenance.files));
  await assert.rejects(host.create(null), /canvas requires/);
  await assert.rejects(host.create({ getContext() {} }, []), /options must/);
  await assert.rejects(host.create({ getContext() {} }), /GPUBufferUsage/);
});

test('host globals reach ESM factories and instances are isolated (no GPU)', async () => {
  const marker = { UNIFORM: 123 };
  const first = await loadHeadlessRhiHost({ gpu: noGpu(), globals: { GPUBufferUsage: marker } });
  const second = await loadHeadlessRhiHost({ gpu: noGpu() });
  assert.equal(first.window.GPUBufferUsage, marker);
  assert.equal(second.window.GPUBufferUsage, undefined);
  assert.notEqual(first.window.EngineRigidPro.create, second.window.EngineRigidPro.create);
  const matrix = new Float32Array(16);
  const packet = first.window.EngineStaticSunShadow.receiver({
    shadow: { matrix, enabled: false }, anchor: [0, 0, 0], inputOrigin: [0, 0, 0],
    axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  });
  assert.ok(packet instanceof Float32Array);
  assert.equal(packet.byteLength, 144);
  // An ESM factory checks arguments before any device work. This is not a frame test.
  await assert.rejects(first.window.EngineRigidPro.create(null, { primaryOpaque: 'invalid' }), /Explicit primary opaque/);
});

test('create delegates capability validation to the unchanged production RHI before GPU work', async () => {
  const host = await loadHeadlessRhiHost({ gpu: noGpu(), globals: {
    GPUBufferUsage: {}, GPUTextureUsage: {}, GPUShaderStage: {}, GPUMapMode: {},
  } });
  const canvas = { getContext() { throw Error('No canvas access expected'); } };
  await assert.rejects(host.create(canvas, { adaptiveAerialField: 'invalid' }), /Adaptive aerial field must be boolean/);
});

test('accepts Dawn function-shaped enum namespaces without requesting a GPU',async()=>{
  class Constants {}
  const host=await loadHeadlessRhiHost({gpu:noGpu(),globals:{GPUBufferUsage:Constants,
    GPUTextureUsage:Constants,GPUShaderStage:Constants,GPUMapMode:Constants}});
  await assert.rejects(host.create({getContext(){}},{adaptiveAerialField:'invalid'}),/Adaptive aerial field must be boolean/);
});
