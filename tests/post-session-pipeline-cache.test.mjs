import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function fixture() {
  const window = {
    EngineShaders: { webgpu: { createPostWGSL: () => 'post', createBlitWGSL: () => 'blit' } },
    EngineShaderChunks: { webgpuPost: { createTileVelocityWGSL: () => 'tiles' } },
  };
  const context = { window, GPUShaderStage: { COMPUTE: 4, FRAGMENT: 2 }, console };
  for (const file of ['webgpu-pipeline-cache.js', 'webgpu-pipelines.js'])
    vm.runInNewContext(readFileSync(new URL('../rhi/' + file, import.meta.url), 'utf8'), context);
  const compute = [], modules = [], render = [];
  const device = {
    createBindGroupLayout: descriptor => ({ descriptor }), createPipelineLayout: descriptor => descriptor,
    createShaderModule(descriptor) {
      modules.push(descriptor);
      return { ...descriptor, getCompilationInfo: async () => ({ messages: [] }) };
    },
    createComputePipelineAsync: async descriptor => { compute.push(descriptor); return { descriptor }; },
    createRenderPipelineAsync: async descriptor => { render.push(descriptor); return { descriptor }; },
    createSampler: descriptor => ({ descriptor }),
  };
  const cache = window.EngineWebGPUPipelineCache.create();
  const create = (pipelineCache = cache, extra = {}) => window.EngineWebGPUPipelines.createWebGPUPostPipelines(device, {
    canvasFormat: 'bgra8unorm', pipelineCache, ...extra,
  });
  return { window, device, cache, create, compute, modules, render };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('post compute pipelines survive scene reentry without module validation or recompilation', async () => {
  const f = fixture(), first = await f.create();
  assert.deepEqual(f.modules.map(module => module.code), ['post', 'tiles', 'blit'], 'cold tile module stays shared');
  const before = f.modules.length;
  const second = await f.create();
  for (const id of ['postPipeline', 'tileMaxPipeline', 'tileNeighborPipeline']) assert.equal(first[id], second[id]);
  assert.equal(f.compute.length, 3);
  assert.equal(f.modules.length - before, 1, 'only uncached presentation module is rebuilt');
  assert.equal(f.render.length, 2, 'presentation stays scene-local');
  assert.equal(f.cache.snapshot(f.device).readyHits, 3);
});

test('cached post WGSL, entry points and explicit layouts match the uncached route', async () => {
  const f = fixture();
  await f.create(null); const old = f.compute.splice(0);
  const cached = await f.create();
  assert.equal(old.length, 3); assert.equal(f.compute.length, 3);
  for (let i = 0; i < 3; i++) {
    assert.equal(f.compute[i].compute.module.code, old[i].compute.module.code);
    assert.equal(f.compute[i].compute.entryPoint, old[i].compute.entryPoint);
    assert.deepEqual(plain(f.compute[i].layout), plain(old[i].layout));
  }
  assert.deepEqual(plain(cached.postBindGroupLayout), plain(f.compute[0].layout.bindGroupLayouts[0]));
  assert.deepEqual(plain(cached.tileBindGroupLayout), plain(f.compute[1].layout.bindGroupLayouts[0]));
});

test('cancelled post owner cannot publish work kept alive by a replacement scene', async () => {
  const f = fixture(); let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const original = f.device.createShaderModule;
  f.device.createShaderModule = descriptor => {
    const module = original(descriptor);
    if (descriptor.code === 'post') module.getCompilationInfo = () => { entered(); return gate; };
    return module;
  };
  let open = true;
  const old = f.create(f.cache, { assertOpen() { if (!open) throw Error('old scene closed'); } });
  const rejected = assert.rejects(old, /old scene closed/);
  await started;
  const next = f.create();
  while (f.cache.snapshot(f.device).pendingHits < 1) await new Promise(resolve => setImmediate(resolve));
  open = false; release({ messages: [] });
  await rejected; const ready = await next;
  assert.equal(f.compute.length, 3); assert.equal(f.render.length, 1);
  assert.ok(ready.postPipeline); assert.equal(f.cache.snapshot(f.device).rejectedBuilds, 0);
});

test('ready cache hits still enforce each post owner lifetime', async () => {
  const f = fixture(); await f.create();
  let open = true;
  await assert.rejects(f.create(f.cache, {
    onStage: async (name, build) => { if (name === 'Post · create pipeline') open = false; return build(); },
    assertOpen() { if (!open) throw Error('closed'); },
  }), /closed/);
  assert.equal(f.compute.length, 3); assert.equal(f.render.length, 1);
});

test('post source changes rebuild only the affected exact compute contract', async () => {
  const f = fixture(); const first = await f.create();
  f.window.EngineShaders.webgpu.createPostWGSL = () => 'post-v2';
  const second = await f.create();
  assert.notEqual(first.postPipeline, second.postPipeline);
  assert.equal(first.tileMaxPipeline, second.tileMaxPipeline);
  assert.equal(first.tileNeighborPipeline, second.tileNeighborPipeline);
  assert.equal(f.compute.length, 4);
});
