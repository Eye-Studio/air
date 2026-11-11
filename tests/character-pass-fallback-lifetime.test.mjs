import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('character pass owns fallback textures through replacement and destroys them exactly once', async () => {
  const textures = [], buffers = [], window = { EngineCharacterShaders: { surface: '', shadow: '' } };
  const resource = (descriptor, list) => { const item = { descriptor, destroyed: 0,
    createView: () => ({ texture: item }), destroy() { item.destroyed++; } }; list.push(item); return item; };
  const device = { createSampler: () => ({}), createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipelineAsync: async () => ({}), createTexture: d => resource(d, textures),
    createBuffer: d => resource(d, buffers), queue: { writeBuffer() {} } };
  vm.runInNewContext(readFileSync(new URL('../rhi/character-pass.js', import.meta.url), 'utf8'), {
    window, GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 }, GPUBufferUsage: { VERTEX: 1, COPY_DST: 2, INDEX: 4 },
    GPUTextureUsage: { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2 }, Uint32Array,
  });
  const pass = await window.EngineCharacterPass.createWebGPUPass(device, 'rgba8unorm', { proOnly: true });
  pass.setTextureViews({ color: {}, normal: {}, metallic: {}, roughness: {} });
  const mesh = { vertexCount: 3, sourceVertexCount: 3, indices: new Uint32Array([0, 1, 2]), indexCount: 3 };
  await pass.uploadMesh(mesh);
  assert.equal(textures.length, 2);
  assert.deepEqual(textures.map(t => t.descriptor.label), ['character-fallback-scene', 'character-fallback-focus']);
  const borrowed = [{ destroyed: 0 }, { destroyed: 0 }];
  pass.setSceneReflectionView(borrowed[0]); pass.setSceneDepthView(borrowed[1]);
  await pass.uploadMesh(mesh);
  assert.ok(textures.every(t => t.destroyed === 0), 'Keep fallbacks alive until owner disposal, not during encoder use');
  pass.setSceneReflectionView(null); pass.setSceneDepthView(null); await pass.uploadMesh(mesh);
  assert.equal(textures.length, 2, 'Reuse owned fallbacks instead of leaking on null/reupload');
  pass.dispose(); assert.ok(textures.every(t => t.destroyed === 1));
  assert.ok(borrowed.every(t => t.destroyed === 0));
  pass.dispose(); assert.ok(textures.every(t => t.destroyed === 1));
});
