import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const usage = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
function context() {
  const allocations = [], samplers = [], window = {};
  const device = { limits: { maxTextureDimension2D: 8192 },
    createTexture(descriptor) {
      const texture = { descriptor, usage: descriptor.usage, destroyed: false,
        createView(view = {}) { return { texture: this, descriptor: view }; }, destroy() { this.destroyed = true; } };
      allocations.push(texture); return texture;
    },
    createSampler(descriptor) { const sampler = { descriptor }; samplers.push(sampler); return sampler; },
    createBindGroup(descriptor) { return descriptor; },
    queue: { writeTexture() {} },
  };
  const sandbox = { window, GPUTextureUsage: usage, Uint8Array, console, AbortController, setTimeout, clearTimeout };
  for (const file of ['rhi/webgpu-textures.js', 'rhi/webgpu-frame-targets.js']) vm.runInNewContext(readFileSync(file, 'utf8'), sandbox);
  return { allocations, samplers, device, window };
}

test('scene textures default usages unchanged; opt-in exposes exact handles, views and sampler descriptor', async () => {
  const mounts = [];
  for (const captureReadback of [false, true]) {
    const h = context();
    const owner = await h.window.EngineWebGPUTextures.createWebGPUSceneTextures(h.device, { captureReadback });
    mounts.push(h.allocations.map(t => t.usage));
    assert.equal(h.allocations.length, 10);
    if (!captureReadback) {
      assert.throws(() => owner.getCaptureResources(), /unavailable/);
      assert.throws(() => owner.getCaptureSampler(), /unavailable/);
    } else {
      const entries = owner.getCaptureResources();
      assert.deepEqual(Array.from(entries, e => e.id), [3,4,5,8,9,10,11,13,14,15].map(b => `group0:${b}`));
      assert.equal(new Set(entries.map(e => e.texture)).size, 10);
      assert.ok(entries.every(e => e.kind === 'texture' && Object.isFrozen(e) && Object.isFrozen(e.viewDescriptor)));
      for (const [id, view] of [[3, owner.groundTextureView], [4, owner.nightTextureView], [5, owner.terrainTextureView],
        [8, owner.characterColorView], [9, owner.characterNormalView], [10, owner.characterMetallicView],
        [11, owner.characterRoughnessView], [13, owner.labFloorView], [14, owner.labWallView], [15, owner.labCeilingView]]) {
        assert.equal(entries.find(e => e.id === `group0:${id}`).texture, view.texture);
      }
      const sampler = owner.getCaptureSampler();
      assert.equal(sampler.sampler, owner.sampler);
      assert.equal(sampler.descriptor, h.samplers[0].descriptor);
      assert.equal(sampler.descriptor.maxAnisotropy, 8);
      assert.ok(Object.isFrozen(sampler.descriptor));
      entries.length = 0;
      assert.equal(owner.getCaptureResources().length, 10);
    }
    owner.dispose();
    assert.throws(() => owner.getCaptureResources(), /unavailable/);
    assert.throws(() => owner.getCaptureSampler(), /unavailable/);
    assert.ok(h.allocations.every(t => t.destroyed));
  }
  assert.deepEqual(mounts[1], mounts[0].map(value => value | usage.COPY_SRC));
});

test('texture capture option validates before allocation; terrain retains all mip levels', async () => {
  const h = context();
  await assert.rejects(h.window.EngineWebGPUTextures.createWebGPUSceneTextures(h.device, { captureReadback: 1 }), /boolean/);
  assert.equal(h.allocations.length + h.samplers.length, 0);
  const owner = await h.window.EngineWebGPUTextures.createWebGPUSceneTextures(h.device, { captureReadback: true, surfaceImagery: true });
  const terrain = owner.getCaptureResources().find(e => e.id === 'group0:5').texture;
  assert.equal(terrain.descriptor.mipLevelCount, 11);
  assert.deepEqual(Array.from(terrain.descriptor.size), [1024, 1024]);
  assert.ok(terrain.usage & usage.COPY_SRC);
  owner.dispose();
});

test('frame capture enables only requested usages and follows resize/disposal identities', () => {
  const traces = [];
  for (const captureReadback of [false, true]) {
    const h = context();
    const targets = h.window.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device: h.device, sceneFormat: 'rgba16float', captureReadback });
    assert.throws(() => targets.getCaptureResources(), /unavailable/);
    targets.ensurePostTextures(9, 7);
    traces.push(h.allocations.map(t => t.usage));
    if (captureReadback) {
      const first = targets.getCaptureResources();
      assert.deepEqual(Array.from(first, e => e.id), [0,1,2,3,4,8,9].map(b => `group1:${b}`));
      assert.ok(first.every(e => e.texture.usage & usage.COPY_SRC));
      const views = targets.getProBufferViews();
      for (const [id, name] of [[0,'gbufHit0View'],[1,'gbufHit1View'],[2,'gbufHit2View'],[3,'gbufHit3View'],
        [4,'litColorView'],[8,'fxScratchView'],[9,'fxTempView']]) assert.equal(first.find(e => e.id === `group1:${id}`).texture, views[name].texture);
      targets.ensurePostTextures(5, 3);
      assert.ok(first.every(e => e.texture.destroyed));
      assert.ok(targets.getCaptureResources().every(e => !first.some(old => old.texture === e.texture)));
    } else assert.throws(() => targets.getCaptureResources(), /unavailable/);
    targets.dispose();
    assert.throws(() => targets.getCaptureResources(), /unavailable/);
  }
  const changed = traces[0].flatMap((value, i) => value === traces[1][i] ? [] : [i]);
  assert.equal(changed.length, 4, 'only hit1/hit2/hit3/litColor gain COPY_SRC');
  for (const i of changed) assert.equal(traces[1][i], traces[0][i] | usage.COPY_SRC);
  const h = context();
  assert.throws(() => h.window.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device: h.device, captureReadback: 'yes' }), /boolean/);
  assert.equal(h.allocations.length, 0);
});
