import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../rhi/webgpu-sky-frame.js', import.meta.url), 'utf8');

function fixture({ suppliedEmpty = false, sky = false } = {}) {
  const operations = [], buffers = [], groups = [], layouts = [];
  const textures = [];
  const listeners = new Map();
  const usage = { STORAGE: 128, UNIFORM: 64 };
  const weakMaps = [];
  const context = { window: {}, Float32Array, Uint32Array, GPUBufferUsage: usage, GPUTextureUsage: { STORAGE_BINDING: 8, TEXTURE_BINDING: 4 }, WeakMap: class extends WeakMap {
    constructor() { super(); weakMaps.push(this); }
  } };
  vm.runInNewContext(source, context);
  const device = {
    addEventListener(name, listener) { listeners.set(name, listener); },
    removeEventListener(name, listener) { if (listeners.get(name) === listener) listeners.delete(name); },
    createTexture(descriptor) {
      const view = {}, texture = { descriptor, view, destroys: 0, createView: () => view, destroy() { this.destroys++; } };
      textures.push(texture); return texture;
    },
    createBuffer(descriptor) {
      const buffer = { descriptor, destroys: 0, destroy() { this.destroys++; } };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroup(descriptor) {
      const group = { descriptor };
      groups.push(group);
      return group;
    },
    createBindGroupLayout(descriptor) {
      const layout = { descriptor };
      layouts.push(layout);
      return layout;
    },
    queue: new Proxy({}, { get() { throw new Error('CPU upload/readback is forbidden'); } }),
  };
  const pipeline = {}, outputLayout = {}, emptyLayout = suppliedEmpty ? {} : undefined;
  const skyPipeline = {}, skyOutputLayout = {};
  const owner = context.window.EngineWebGPUSkyFrame.create({ device, pipeline, outputLayout, emptyLayout,
    skyViewLut: sky ? { pipeline: skyPipeline, outputLayout: skyOutputLayout, width: 256, height: 128 } : null });
  const encoder = {
    beginComputePass(descriptor) {
      operations.push(['begin', descriptor.label]);
      return {
        setPipeline(value) { operations.push(['pipeline', value]); },
        setBindGroup(index, value) { operations.push(['group', index, value]); },
        dispatchWorkgroups(...args) { operations.push(['dispatch', ...args]); },
        end() { operations.push(['end']); },
      };
    },
  };
  function view(key = {}) {
    const buffer = owner.allocate(key), scene = {}, producer = {};
    owner.register(scene, { key, producerSceneBindGroup: producer });
    return { key, buffer, scene, producer };
  }
  return { owner, encoder, view, operations, buffers, groups, layouts, pipeline, outputLayout, emptyLayout, weakMaps,
    textures, skyPipeline, skyOutputLayout, listeners };
}

test('SkyView textures belong to view keys, are written in distinct passes and retire once', () => {
  const f = fixture({ sky: true }), left = f.view(), right = f.view();
  const leftView = f.owner.allocateSkyView(left.key), rightView = f.owner.allocateSkyView(right.key);
  assert.notEqual(leftView, rightView);
  assert.equal(f.owner.allocateSkyView(left.key), leftView);
  assert.equal(f.textures.length, 2);
  assert.equal(f.textures[0].descriptor.format, 'rgba16float');
  assert.deepEqual(Array.from(f.textures[0].descriptor.size), [256, 128]);
  f.owner.beginFrame(); f.owner.encode(f.encoder, left.scene); f.owner.encode(f.encoder, right.scene);
  assert.deepEqual(f.operations.filter(row => row[0] === 'begin').map(row => row[1]),
    ['pro-skyFrame', 'pro-skyViewLut', 'pro-skyFrame', 'pro-skyViewLut']);
  assert.deepEqual(f.operations.filter(row => row[0] === 'dispatch'),
    [['dispatch', 1], ['dispatch', 32, 16], ['dispatch', 1], ['dispatch', 32, 16]]);
  f.owner.destroy(); f.owner.destroy();
  assert.ok(f.textures.every(texture => texture.destroys === 1));
  assert.throws(() => f.owner.allocateSkyView(left.key), /disposed/);
  assert.throws(() => fixture().owner.allocateSkyView({}), /absent/);
});

test('sky LUT reuses exact submitted inputs but refreshes metadata and all physical changes', () => {
  const f = fixture({ sky: true }), v = f.view(), uniforms = new Float32Array(124);
  const terrain = {}, relief = {};
  const run = (t = terrain, r = relief, submit = true) => {
    f.owner.beginFrame();
    f.owner.setSkyViewInputs(v.scene, uniforms, t, r);
    const before = f.operations.filter(row => row[0] === 'begin').length;
    f.owner.encode(f.encoder, v.scene);
    if (submit) f.owner.afterSubmit(f.encoder);
    return f.operations.filter(row => row[0] === 'begin').length - before;
  };
  assert.equal(run(), 2);
  assert.equal(run(), 1);
  f.owner.beginFrame();
  let before = f.operations.filter(row => row[0] === 'begin').length;
  f.owner.encode(f.encoder, v.scene); f.owner.afterSubmit(f.encoder);
  assert.equal(f.operations.filter(row => row[0] === 'begin').length - before, 2,
    'missing current-frame input certificate must recompute');
  assert.equal(run(), 2);
  assert.equal(run(), 1);
  for (const index of [3, 7, 8, 9, 10, 11, 21, 39, 72, 76, 80, 104, 108]) {
    uniforms[index]++;
    assert.equal(run(), 1, `irrelevant uniform ${index}`);
  }
  for (const index of [4, 5, 6, 40, 41, 42, 43, 46, 47, 48, 56, 57, 58, 59, 89]) {
    uniforms[index]++;
    assert.equal(run(), 2, `physical uniform ${index}`);
    assert.equal(run(), 1);
  }
  uniforms[4] = -0;
  assert.equal(run(), 2);
  uniforms[4] = 0;
  assert.equal(run(), 2, 'signed zero changes packed arithmetic');
  assert.equal(run({}, relief), 2);
  assert.equal(run(terrain, {}), 2);
  assert.equal(run(), 2);
  assert.equal(run(), 1);
  uniforms[40]++;
  assert.equal(run(terrain, relief, false), 2);
  assert.equal(run(), 2, 'abandoned encoder is not a cache publication');
  uniforms[41]++;
  assert.equal(run(terrain, relief, false), 2);
  f.owner.abort(f.encoder);
  f.owner.afterSubmit(f.encoder);
  assert.equal(run(), 2, 'failed submit cannot publish validity');
  uniforms[40] = NaN;
  assert.equal(run(), 2);
  assert.equal(run(), 2, 'unknown/NaN input never reuses');
});

test('sky LUT input snapshots are copied, view-local and preserve same-frame guards', () => {
  const f = fixture({ sky: true }), a = f.view(), b = f.view(), data = new Float32Array(124);
  const t = {}, r = {};
  f.owner.beginFrame();
  f.owner.setSkyViewInputs(a.scene, data, t, r);
  data[4] = 99;
  f.owner.setSkyViewInputs(b.scene, data, t, r);
  f.owner.encode(f.encoder, a.scene); f.owner.encode(f.encoder, b.scene);
  f.owner.afterSubmit(f.encoder);
  assert.throws(() => f.owner.setSkyViewInputs(a.scene, data, t, r), /already produced/);
  f.owner.beginFrame();
  f.owner.setSkyViewInputs(a.scene, data, t, r);
  f.owner.setSkyViewInputs(b.scene, data, t, r);
  const before = f.operations.filter(row => row[0] === 'begin').length;
  f.owner.encode(f.encoder, a.scene); f.owner.encode(f.encoder, b.scene);
  assert.equal(f.operations.filter(row => row[0] === 'begin').length - before, 3);
});

test('asynchronous GPU rejection poisons cache reuse and retires its listener', () => {
  const f = fixture({ sky: true }), v = f.view(), data = new Float32Array(124), t = {}, r = {};
  const run = () => {
    f.owner.beginFrame(); f.owner.setSkyViewInputs(v.scene, data, t, r);
    const before = f.operations.filter(row => row[0] === 'begin').length;
    f.owner.encode(f.encoder, v.scene); f.owner.afterSubmit(f.encoder);
    return f.operations.filter(row => row[0] === 'begin').length - before;
  };
  assert.equal(run(), 2); assert.equal(run(), 1);
  f.listeners.get('uncapturederror')({ error: Error('async validation failure') });
  assert.equal(run(), 2); assert.equal(run(), 2);
  f.owner.destroy(); assert.equal(f.listeners.size, 0);
});

test('distinct stereo snapshots encode separate passes with producer-only scene groups', () => {
  const f = fixture(), left = f.view(), right = f.view();
  assert.notEqual(left.buffer, right.buffer);
  assert.equal(f.owner.allocate(left.key), left.buffer);
  f.owner.beginFrame();
  for (const v of [left, right]) f.owner.encode(f.encoder, v.scene);
  assert.equal(f.buffers.length, 2);
  for (const [i, v] of [left, right].entries()) {
    assert.equal(v.buffer.descriptor.size, 32);
    assert.equal(v.buffer.descriptor.usage, 192);
    const output = f.groups.find(g => g.descriptor.entries[0]?.resource.buffer === v.buffer);
    assert.equal(output.descriptor.layout, f.outputLayout);
    assert.equal(output.descriptor.entries[0].binding, 0);
    assert.equal(output.descriptor.entries[0].resource.size, 32);
    assert.deepEqual(f.operations.slice(i * 7, i * 7 + 7), [
      ['begin', 'pro-skyFrame'], ['pipeline', f.pipeline],
      ['group', 0, v.producer], ['group', 1, f.groups[0]], ['group', 2, output],
      ['dispatch', 1], ['end'],
    ]);
    assert.equal(v.buffer.destroys, 0);
  }
});

test('every frame refreshes, while beginFrame and allocation never overwrite late-consumer data', () => {
  const f = fixture(), v = f.view();
  for (let frame = 0; frame < 3; frame++) {
    const before = f.operations.length;
    f.owner.beginFrame();
    assert.equal(f.operations.length, before);
    assert.equal(f.owner.allocate(v.key), v.buffer);
    f.owner.encode(f.encoder, v.scene);
    assert.throws(() => f.owner.encode(f.encoder, v.scene), /already produced/);
  }
  assert.equal(f.operations.filter(op => op[0] === 'dispatch').length, 3);
  assert.equal(f.buffers.length, 1);
  assert.equal(v.buffer.destroys, 0);
});

test('relief replacements share output without mutating earlier registrations or bypassing reuse guard', () => {
  const f = fixture(), old = f.view(), replacement = f.view(old.key);
  assert.equal(old.buffer, replacement.buffer);
  assert.equal(f.groups.length, 2);
  f.owner.beginFrame();
  f.owner.encode(f.encoder, old.scene);
  assert.throws(() => f.owner.encode(f.encoder, replacement.scene), /already produced/);
  assert.equal(f.operations.length, 7);
  f.owner.beginFrame();
  f.owner.encode(f.encoder, replacement.scene);
  assert.equal(f.operations[9][2], replacement.producer);
  assert.equal(f.operations[4][2], f.operations[11][2]);
  f.owner.beginFrame();
  f.owner.encode(f.encoder, old.scene);
  assert.equal(f.operations[16][2], old.producer);
  assert.throws(() => f.owner.register(old.scene, { key: old.key, producerSceneBindGroup: {} }), /replace/);
  f.owner.register(old.scene, { key: old.key, producerSceneBindGroup: old.producer });
});

test('allocation is not production and unknown registrations cannot allocate implicitly', () => {
  const f = fixture(), key = {}, scene = {}, producerSceneBindGroup = {};
  assert.throws(() => f.owner.register(scene, { key, producerSceneBindGroup }), /allocated key/);
  assert.equal(f.buffers.length, 0);
  f.owner.allocate(key);
  assert.throws(() => f.owner.assertAvailable(scene), /unregistered/);
  assert.throws(() => f.owner.encode(f.encoder, scene), /unregistered/);
  assert.equal(f.operations.length, 0);
  f.owner.register(scene, { key, producerSceneBindGroup });
  f.owner.encode(f.encoder, scene);
  assert.equal(f.operations.length, 7);
});

test('invalid inputs fail before encoder mutation; consumer alias is rejected', () => {
  const f = fixture();
  for (const key of [undefined, null, 0, 'view', true, () => {}]) {
    assert.throws(() => f.owner.allocate(key), /key/);
  }
  const v = f.view();
  assert.throws(() => f.owner.register({}, { key: v.key }), /producer scene/);
  assert.throws(() => f.owner.register(null, { key: v.key, producerSceneBindGroup: {} }), /scene bind/);
  assert.throws(() => f.owner.register(v.scene, { key: v.key, producerSceneBindGroup: v.scene }), /alias/);
  assert.throws(() => f.owner.encode(f.encoder, {}), /unregistered/);
  assert.throws(() => f.owner.encode(null, v.scene), /encoder/);
  assert.equal(f.operations.length, 0);
  f.owner.encode(f.encoder, v.scene);
});

test('provided empty layout is honored; otherwise one empty layout is constructed', () => {
  for (const suppliedEmpty of [false, true]) {
    const f = fixture({ suppliedEmpty });
    assert.equal(f.layouts.length, suppliedEmpty ? 0 : 1);
    assert.equal(f.groups[0].descriptor.layout, suppliedEmpty ? f.emptyLayout : f.layouts[0]);
    assert.equal(f.groups[0].descriptor.entries.length, 0);
    if (!suppliedEmpty) assert.equal(f.layouts[0].descriptor.entries.length, 0);
  }
});

test('destroy covers unregistered allocations once and prevents all subsequent use', () => {
  const f = fixture(), v = f.view();
  f.owner.allocate({});
  f.owner.allocate(v.key);
  f.owner.destroy();
  f.owner.destroy();
  assert.deepEqual(f.buffers.map(b => b.destroys), [1, 1]);
  for (const action of [
    () => f.owner.allocate(v.key), () => f.owner.beginFrame(),
    () => f.owner.register({}, { key: v.key, producerSceneBindGroup: {} }),
    () => f.owner.encode(f.encoder, v.scene),
    () => f.owner.assertAvailable(v.scene),
  ]) assert.throws(action, /disposed/);
  assert.equal(f.operations.length, 0);
});

test('partial encoding ends its pass and cannot silently retry the same key', () => {
  const f = fixture(), v = f.view();
  const encoder = { beginComputePass() {
    return {
      setPipeline() { throw new Error('injected failure'); },
      end() { f.operations.push(['end']); },
    };
  } };
  assert.throws(() => f.owner.encode(encoder, v.scene), /injected failure/);
  assert.deepEqual(f.operations, [['end']]);
  assert.throws(() => f.owner.encode(f.encoder, v.scene), /already produced/);
  assert.throws(() => f.owner.assertAvailable(v.scene), /already produced/);
});

test('availability preflight blocks modulo uniform overwrites before upload without reserving a key', () => {
  const f = fixture(), original = f.view(), replacement = f.view(original.key), other = f.view();
  let uploads = 0;
  function upload(scene) {
    f.owner.assertAvailable(scene);
    uploads++;
  }
  f.owner.beginFrame();
  upload(original.scene);
  upload(original.scene);
  assert.equal(uploads, 2);
  assert.equal(f.operations.length, 0);
  f.owner.encode(f.encoder, original.scene);
  for (const scene of [original.scene, replacement.scene]) {
    assert.throws(() => upload(scene), /already produced/);
  }
  assert.equal(uploads, 2);
  assert.equal(f.operations.length, 7);
  upload(other.scene);
  for (const scene of [{}, null, undefined, 1]) {
    assert.throws(() => upload(scene), /unregistered/);
  }
  assert.equal(uploads, 3);
  f.owner.beginFrame();
  upload(replacement.scene);
  f.owner.encode(f.encoder, replacement.scene);
  assert.equal(uploads, 4);
});

test('registrations use weak keys and destroy resets the weak registry', () => {
  const f = fixture(), first = f.view(), replacement = f.view(first.key);
  assert.equal(f.weakMaps.length, 1);
  const registry = f.weakMaps[0];
  assert.ok(registry instanceof WeakMap);
  assert.equal(registry.get(first.scene).producerSceneBindGroup, first.producer);
  assert.equal(registry.get(replacement.scene).producerSceneBindGroup, replacement.producer);
  assert.equal(registry.get(first.scene).outputGroup, registry.get(replacement.scene).outputGroup);
  f.owner.destroy();
  assert.equal(f.weakMaps.length, 2);
  assert.equal(f.weakMaps[1].get(first.scene), undefined);
  f.owner.destroy();
  assert.equal(f.weakMaps.length, 2);
});
