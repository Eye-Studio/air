import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const CLEAR = '464:clear0,clear1,clear2,clear3,clear4,clear5,clear6,clear7,clear8';
const CLOUD = '16:cloud0,cloud1,cloud2,cloud3,cloud4';

function fixture({ legacy = false, sharedOwner = false } = {}) {
  const textures = [], allocations = [], owners = [], window = {};
  const device = {
    createTexture(descriptor) {
      const texture = { descriptor, destroys: 0,
        createView() { return { texture: this }; },
        destroy() { this.destroys++; } };
      textures.push(texture);
      return texture;
    },
    createBindGroup: descriptor => descriptor,
  };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-frame-targets.js', import.meta.url), 'utf8'), {
    window,
    GPUTextureUsage: { STORAGE_BINDING: 8, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16, COPY_SRC: 1, COPY_DST: 2 },
  });
  const targets = window.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device,
    context: { getCurrentTexture: () => ({ createView: () => ({}) }) },
    canvas: { width: 20, height: 12 }, sceneFormat: 'rgba16float', postUniformBuffers: [{}, {}] });
  const controller = {
    key: CLEAR, source: 'base', passes: ['direct'], pipelines: { bank: 'clear-base' },
    getDispatchOrder() { return this.passes; },
    createDirectTransportResources(width, height) {
      allocations.push({ key: this.key, width, height });
      if (sharedOwner && owners.length) return owners[0];
      const owner = { key: this.key, width, height, begins: 0, disposes: 0, encodes: [],
        beginFrame() { assert.equal(this.disposes, 0); this.begins++; },
        dispose() { this.disposes++; },
        encode(encoder, pipelines, scene, group, viewWidth, viewHeight, slot) {
          assert.equal(this.disposes, 0);
          const command = { owner: this, pipelines, scene, group, viewWidth, viewHeight, slot };
          this.encodes.push(command);
          encoder.commands.push(command);
        } };
      owners.push(owner);
      return owner;
    },
  };
  if (!legacy) controller.getDirectTransportPlanKey = function () { return this.key; };
  function publish(key, source) {
    controller.key = key;
    controller.source = source;
    controller.pipelines = { bank: `${key}/${source}` };
  }
  function draw(encoder = { commands: [] }, scene = {}, group = {}, options = {}) {
    targets.dispatchProRender(encoder, controller, scene, { direct: group }, options);
    return encoder;
  }
  return { targets, controller, publish, draw, textures, allocations, owners };
}

test('Direct A -> B -> A retains old/new owners and same-encoder eye bindings without resizing', () => {
  const f = fixture(), { targets, owners, textures } = f;
  targets.beginFrame({});
  const textureCount = textures.length, generation = targets.state.generation;
  const encoder = { commands: [] }, leftScene = {}, rightScene = {}, leftGroup = {}, rightGroup = {};
  assert.equal(targets.nextViewSlot(2), 0);
  f.draw(encoder, leftScene, leftGroup, { viewWidth: 10, viewHeight: 12 });
  const a = owners[0], firstPipelines = f.controller.pipelines;
  f.publish(CLOUD, 'full');
  assert.equal(targets.nextViewSlot(2), 1);
  f.draw(encoder, rightScene, rightGroup, { viewWidth: 10, viewHeight: 11, viewOffsetX: 10 });
  const b = owners[1], cloudPipelines = f.controller.pipelines;
  f.publish(CLEAR, 'full');
  assert.equal(targets.nextViewSlot(2), 0);
  f.draw(encoder, leftScene, leftGroup, { viewWidth: 9, viewHeight: 12 });
  assert.deepEqual(f.allocations, [
    { key: CLEAR, width: 20, height: 12 }, { key: CLOUD, width: 20, height: 12 },
  ]);
  assert.deepEqual(encoder.commands.map(c => c.owner), [a, b, a]);
  assert.deepEqual(encoder.commands.map(c => c.slot), [0, 1, 0]);
  assert.deepEqual(encoder.commands.map(c => c.scene), [leftScene, rightScene, leftScene]);
  assert.deepEqual(encoder.commands.map(c => c.group), [leftGroup, rightGroup, leftGroup]);
  assert.deepEqual(encoder.commands.map(c => c.viewWidth), [10, 10, 9]);
  assert.deepEqual(encoder.commands.map(c => c.viewHeight), [12, 11, 12]);
  assert.equal(encoder.commands[0].pipelines, firstPipelines);
  assert.equal(encoder.commands[1].pipelines, cloudPipelines);
  assert.equal(encoder.commands[2].pipelines, f.controller.pipelines);
  assert.deepEqual(owners.map(o => o.disposes), [0, 0]);
  assert.equal(textures.length, textureCount);
  assert.equal(targets.state.generation, generation);
  assert.ok(textures.every(t => t.destroys === 0));
  // No submit has happened: both cached owners must remain alive.
  targets.beginFrame({});
  assert.deepEqual(owners.map(o => o.begins), [1, 1]);
  targets.beginFrame({});
  assert.deepEqual(owners.map(o => o.begins), [2, 2]);
  targets.dispose();
  assert.deepEqual(owners.map(o => o.disposes), [1, 1]);
});

test('source publication with an unchanged plan reuses the owner and no Direct pass allocates nothing', () => {
  const f = fixture();
  f.targets.beginFrame({});
  f.draw();
  const a = f.owners[0], generation = f.targets.state.generation, textureCount = f.textures.length;
  for (const source of ['terrain', 'full', 'base']) {
    f.publish(CLEAR, source);
    f.draw();
  }
  f.publish(CLOUD, 'full');
  f.controller.passes = [];
  f.draw();
  assert.equal(f.allocations.length, 1);
  assert.equal(a.encodes.length, 4);
  assert.equal(a.disposes, 0);
  assert.equal(f.targets.state.generation, generation);
  assert.equal(f.textures.length, textureCount);
  f.targets.dispose();
});

test('resize retires both plans once and creates fresh owners with the new extent', () => {
  const f = fixture();
  f.targets.beginFrame({}); f.draw();
  f.publish(CLOUD, 'full'); f.draw();
  const old = f.owners.slice();
  f.targets.beginFrame({ renderWidth: 24, renderHeight: 16 });
  assert.deepEqual(old.map(o => o.disposes), [1, 1]);
  assert.deepEqual(old.map(o => o.begins), [0, 0]);
  f.draw(); f.publish(CLEAR, 'base'); f.draw();
  assert.deepEqual(f.allocations.slice(2), [
    { key: CLOUD, width: 24, height: 16 }, { key: CLEAR, width: 24, height: 16 },
  ]);
  assert.notEqual(f.owners[2], old[1]);
  assert.notEqual(f.owners[3], old[0]);
  f.targets.beginFrame({ renderWidth: 24, renderHeight: 16 });
  assert.deepEqual(f.owners.map(o => o.begins), [0, 0, 1, 1]);
  f.targets.dispose(); f.targets.dispose();
  assert.deepEqual(f.owners.map(o => o.disposes), [1, 1, 1, 1]);
});

test('legacy controllers without a plan key retain single-owner behavior', () => {
  const f = fixture({ legacy: true });
  f.targets.beginFrame({}); f.draw();
  f.publish(CLOUD, 'full'); f.draw(); f.publish(CLEAR, 'base'); f.draw();
  assert.equal(f.allocations.length, 1);
  assert.equal(f.owners[0].encodes.length, 3);
  f.targets.beginFrame({});
  assert.equal(f.owners[0].begins, 1);
  f.targets.dispose(); f.targets.dispose();
  assert.equal(f.owners[0].disposes, 1);
});

test('aliased owners under two keys receive no double beginFrame or dispose', () => {
  const f = fixture({ sharedOwner: true });
  f.targets.beginFrame({}); f.draw(); f.publish(CLOUD, 'full'); f.draw();
  assert.equal(f.allocations.length, 2);
  assert.equal(f.owners.length, 1);
  f.targets.beginFrame({});
  assert.equal(f.owners[0].begins, 1);
  f.targets.ensurePostTextures(24, 16);
  f.targets.dispose(); f.targets.dispose();
  assert.equal(f.owners[0].disposes, 1);
});

test('a third plan fails closed without eviction or allocation; cached plans remain usable', () => {
  const f = fixture();
  f.targets.beginFrame({}); f.draw(); f.publish(CLOUD, 'full'); f.draw();
  f.publish('unsupported-third-plan', 'full');
  const encoder = { commands: [] };
  assert.throws(() => f.draw(encoder), /Direct transport plan cache capacity/);
  assert.equal(encoder.commands.length, 0);
  assert.equal(f.allocations.length, 2);
  assert.deepEqual(f.owners.map(o => o.disposes), [0, 0]);
  f.publish(CLEAR, 'base'); f.draw(encoder);
  assert.equal(encoder.commands[0].owner, f.owners[0]);
  f.targets.dispose();
});
