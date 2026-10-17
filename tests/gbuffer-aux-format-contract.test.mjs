import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

function context() {
  const window = {};
  const ctx = vm.createContext({window, GPUShaderStage: {COMPUTE: 4},
    GPUTextureUsage: {TEXTURE_BINDING: 1, STORAGE_BINDING: 2, RENDER_ATTACHMENT: 4, COPY_SRC: 8, COPY_DST: 16}});
  const load = file => vm.runInContext(read(file), ctx);
  load('shaders/webgpu/ray-pro-gbuffer.js');
  load('shaders/webgpu/ray-pass-manifest.js');
  return {window, load};
}

test('actual shader declarations, all Pro layouts and allocated aux texture share one format', async () => {
  const {window, load} = context();
  const ray = window.EngineShaderChunks.webgpuRay;
  const format = ray.proGBufferAuxFormat;
  assert.ok(['rgba16float', 'rgba32float'].includes(format));
  for (const [name, factory] of Object.entries(ray)) {
    if (!name.startsWith('createRayProGBuffer') || typeof factory !== 'function') continue;
    const source = factory();
    const declarations = [...source.matchAll(/var gbufHit3: texture_storage_2d<([^,]+),/g)];
    for (const match of declarations) assert.equal(match[1], format, name);
  }
  const layouts = [];
  load('rhi/webgpu-pro-pipelines.js');
  const stop = new Error('stop before shader compilation');
  await assert.rejects(window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines({
    createBindGroupLayout(d) {layouts.push(d); return d;},
  }, {maxSpheres: 32, onStage: () => Promise.reject(stop)}), e => e === stop);
  const auxBindings = layouts.flatMap(d => d.entries.filter(e => e.binding === 3 && e.storageTexture));
  assert.equal(auxBindings.length, 9);
  assert.ok(auxBindings.every(e => e.storageTexture.format === format));

  load('rhi/webgpu-frame-targets.js');
  const textures = [];
  const targets = window.EngineWebGPUFrameTargets.createWebGPUFrameTargets({
    device: {
      createTexture(d) { textures.push(d); return {createView: () => ({texture: d}), destroy() {}}; },
      createBindGroup: d => d,
    }, postUniformBuffers: [{}], sceneFormat: 'rgba16float',
  });
  targets.ensurePostTextures(16, 8);
  assert.equal(targets.getProBufferViews().gbufHit3View.texture.format, format);
  assert.ok(textures.length > 4);
  targets.dispose();
});
