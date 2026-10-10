import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('character frame admission preserves independent histories and resizes optional targets', () => {
  const copies = [], window = {};
  const device = {
    createTexture(descriptor) { return { descriptor, destroyed: false,
      createView() { return { texture: this }; }, destroy() { this.destroyed = true; } }; },
    createBindGroup: descriptor => descriptor,
  };
  vm.runInNewContext(readFileSync('rhi/webgpu-frame-targets.js', 'utf8'), { window,
    GPUTextureUsage: { STORAGE_BINDING: 8, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16, COPY_SRC: 1, COPY_DST: 2 } });
  const targets = window.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device, sceneFormat: 'rgba16float' });
  targets.ensurePostTextures(19, 13);
  assert.throws(() => targets.copyPostToHistory({}, true), /targets required/);
  const views = targets.getWaterAdmissionViews();
  assert.equal(targets.getWaterAdmissionViews().output.texture, views.output.texture);
  assert.equal(views.blitBindGroup.entries[1].resource.texture, views.output.texture);
  const encoder = { copyTextureToTexture(source, destination, size) { copies.push({ source, destination, size }); } };
  targets.copyPostToHistory(encoder, true);
  assert.equal(copies[0].source.texture, views.output.texture);
  assert.equal(copies[0].destination.texture, views.previous.texture);
  assert.equal(copies[1].source.texture, views.history.texture);
  assert.equal(copies[1].destination.texture, views.accumulated.texture);
  targets.copyPostToHistory(encoder);
  assert.equal(copies[2].source.texture, views.candidate.texture);
  assert.equal(copies[3].source.texture, views.candidate.texture);
  targets.ensurePostTextures(8, 4);
  assert.ok(views.output.texture.destroyed && views.history.texture.destroyed);
  const replacement = targets.getWaterAdmissionViews();
  assert.deepEqual(Array.from(replacement.output.texture.descriptor.size), [8, 4]);
  targets.dispose();
  assert.ok(replacement.output.texture.destroyed && replacement.history.texture.destroyed);
});
