import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
function fixture() {
  const window = { EngineShaders: { webgpu: {} } };
  vm.runInNewContext(read('shaders/webgpu/blit.js'), { window });
  window.EngineShaders.webgpu.createBlitWGSL = window.EngineShaderChunks.webgpuBlit.createBlitWGSL;
  vm.runInNewContext(read('rhi/webgpu-pipelines.js'), { window, GPUShaderStage: { COMPUTE: 4, FRAGMENT: 2 }, console });
  return window;
}
test('upscale is a separate specialized module with the same display/overlay contract', () => {
  const make = fixture().EngineShaders.webgpu.createBlitWGSL;
  const regular = make(), upscale = make({ upscale: true });
  assert.doesNotMatch(regular, /fn reconstruct/);
  assert.match(upscale, /let reconstructed = reconstruct\(in.uv\)/);
  assert.match(upscale, /let sampled = presentationAA\(in.uv, reconstructed\)/);
  assert.equal(upscale.slice(upscale.indexOf('  var color: vec3f;')), regular.slice(regular.indexOf('  var color: vec3f;')));
  assert.match(upscale, /split - 1/);
  assert.match(upscale, /max\(localMax, vec3f\(0.0\)\)/);
  assert.match(upscale, /mask & select\(1u, 2u, secondView\)/);
  assert.match(read('rhi/webgpu.js'), /edgeAA: frame.enableAA > 0.5/);
  assert.match(read('index.html'), /id="enableAA" checked/);
});
test('upscale compilation is demand-driven, cached, and drained on teardown', async () => {
  const window = fixture();
  const modules = [], render = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  window.EngineShaders.webgpu.createPostWGSL = () => 'post';
  window.EngineShaderChunks.webgpuPost = { createTileVelocityWGSL: () => 'tile' };
  const device = {
    createShaderModule(descriptor) {
      modules.push(descriptor);
      return { ...descriptor, async getCompilationInfo() {
        if (descriptor.label === 'spatial-upscale') await gate;
        return { messages: [] };
      } };
    },
    createBindGroupLayout: x => x, createPipelineLayout: x => x,
    createComputePipelineAsync: async x => x,
    createRenderPipelineAsync: async x => { render.push(x); return x; },
    createSampler: x => x,
  };
  const passes = await window.EngineWebGPUPipelines.createWebGPUPostPipelines(device, { canvasFormat: 'bgra8unorm' });
  assert.equal(modules.length, 3);
  assert.equal(passes.requestUpscalePipeline(), null);
  assert.equal(passes.requestUpscalePipeline(), null);
  assert.equal(modules.length, 4);
  const draining = passes.stopUpscaleCompilation();
  let drained = false;
  draining.then(() => { drained = true; });
  await Promise.resolve();
  assert.equal(drained, false);
  release();
  await draining;
  assert.equal(render.length, 1, 'no new render pipeline after stop during diagnostics');
  assert.equal(passes.requestUpscalePipeline(), null);
});

test('successful upscale compiles once and returns its dedicated pipeline', async () => {
  const window = fixture();
  window.EngineShaders.webgpu.createPostWGSL = () => 'post';
  window.EngineShaderChunks.webgpuPost = { createTileVelocityWGSL: () => 'tile' };
  const stages = [], renders = [];
  const device = {
    createShaderModule: x => ({ ...x, getCompilationInfo: async () => ({ messages: [] }) }),
    createBindGroupLayout: x => x, createPipelineLayout: x => x,
    createComputePipelineAsync: async x => x,
    createRenderPipelineAsync: async x => { renders.push(x); return x; },
    createSampler: x => x,
  };
  const passes = await window.EngineWebGPUPipelines.createWebGPUPostPipelines(device, {
    canvasFormat: 'bgra8unorm-srgb', onStage: async (name, build) => { stages.push(name); return build(); },
  });
  assert.equal(renders.length, 1);
  assert.equal(passes.requestUpscalePipeline(), null);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(renders.length, 2);
  const ready = passes.requestUpscalePipeline();
  assert.equal(ready, renders[1]);
  assert.notEqual(ready, passes.blitPipeline);
  assert.equal(ready.layout, passes.blitPipeline.layout);
  assert.equal(ready.fragment.constants.TARGET_IS_SRGB, 1);
  assert.equal(stages.filter(x => x.startsWith('Upscale')).length, 1);
  await passes.stopUpscaleCompilation();
  assert.equal(passes.requestUpscalePipeline(), null);
});
