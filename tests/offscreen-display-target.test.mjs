import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const window = {};
vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-frame-targets.js', import.meta.url), 'utf8'),
  { window, GPUTextureUsage: { RENDER_ATTACHMENT: 16 } });

test('offscreen display reuses a full-size render attachment and owns resize/disposal', () => {
  const textures = [];
  let fail = false;
  const device = { createTexture(descriptor) {
    const texture = { descriptor, destroyed: 0, createView() {
      if (fail) throw Error('view failed');
      return { texture: this };
    }, destroy() { this.destroyed++; } };
    textures.push(texture);
    return texture;
  } };
  const display = window.EngineWebGPUFrameTargets.createOffscreenDisplayTarget(device, 'bgra8unorm');
  const first = display.acquire(2195, 1140);
  assert.equal(display.acquire(2195, 1140), first);
  assert.deepEqual(Array.from(first.texture.descriptor.size), [2195, 1140]);
  assert.equal(first.texture.descriptor.format, 'bgra8unorm');
  assert.equal(first.texture.descriptor.usage, 16);
  fail = true;
  assert.throws(() => display.acquire(1000, 500), /view failed/);
  assert.equal(textures[1].destroyed, 1);
  assert.equal(display.acquire(2195, 1140), first);
  fail = false;
  const second = display.acquire(1000, 500);
  assert.equal(first.texture.destroyed, 1);
  display.dispose(); display.dispose();
  assert.equal(second.texture.destroyed, 1);
});
