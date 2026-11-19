import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaticSunShadowPass } from '../rhi/static-sun-shadow-pass.mjs';
import { createStaticSunShadowFrame } from '../engine/render/static-sun-shadow-frame.mjs';
import {
  STATIC_SUN_SHADOW_DEPTH_WGSL,
  STATIC_SUN_SHADOW_INSTANCE_DEPTH_WGSL,
  STATIC_SUN_SHADOW_INSTANCE_LAYOUT,
  STATIC_SUN_SHADOW_VERTEX_LAYOUT,
} from '../shaders/webgpu/static-sun-shadow.mjs';

globalThis.GPUBufferUsage = { COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64 };
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16 };
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const frame = (enabled = true) => ({ ...createStaticSunShadowFrame({
  bounds: { min: [-1, 0, -1], max: [1, 4, 1] },
  axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], worldSun: [0, 1, 0],
}), enabled });
const borrowed = (usage, size) => ({ usage, size, mapState: 'unmapped', destroys: 0,
  destroy() { this.destroys++; } });
const geometry = () => ({ vertexBuffer: borrowed(32, 128), indexBuffer: borrowed(16, 24), indexCount: 6 });
function fixture(options = {}) {
  const buffers = [], textures = [], writes = [], passes = [], pipelines = [], shaders = [];
  const loss = deferred();
  const device = {
    limits: { maxTextureDimension2D: options.limit ?? 8192 }, lost: loss.promise,
    queue: {
      writeBuffer(buffer, offset, data) {
        writes.push({ buffer, offset, data: new Float32Array(data) });
        if (options.writeFailure) throw new Error('write failed');
      },
      onSubmittedWorkDone: () => options.fence?.promise ?? Promise.resolve(),
    },
    createShaderModule(descriptor) {
      shaders.push(descriptor);
      return { getCompilationInfo: async () => ({ messages: options.shaderErrors ?? [] }) };
    },
    async createRenderPipelineAsync(descriptor) {
      pipelines.push(descriptor);
      if (options.compileFailure) throw new Error('compile failed');
      return { getBindGroupLayout: () => ({}) };
    },
    createTexture(descriptor) {
      const texture = { descriptor, destroys: 0, destroy() { this.destroys++; },
        createView() { return { texture: this }; } };
      textures.push(texture); return texture;
    },
    createBuffer(descriptor) {
      if (options.bufferFailure) throw new Error('buffer failed');
      const buffer = { descriptor, destroys: 0, destroy() { this.destroys++; } };
      buffers.push(buffer); return buffer;
    },
    createBindGroup(descriptor) {
      if (options.groupFailure) throw new Error('group failed');
      return { descriptor };
    },
  };
  const encoder = () => ({ beginRenderPass(descriptor) {
    const calls = [];
    passes.push({ descriptor, calls });
    return Object.fromEntries(['setPipeline', 'setBindGroup', 'setVertexBuffer', 'setIndexBuffer', 'drawIndexed', 'end']
      .map(name => [name, (...args) => { calls.push([name, ...args]); }]));
  } });
  return { device, buffers, textures, writes, passes, pipelines, shaders, loss, encoder };
}

test('fixed depth32float owner draws the actual borrowed packed32B uint32 buffers', async () => {
  const f = fixture(), owner = await createStaticSunShadowPass(f.device), mesh = geometry(), input = frame();
  assert.equal(f.shaders[0].code, STATIC_SUN_SHADOW_DEPTH_WGSL);
  assert.equal(f.shaders.length, 1);
  assert.deepEqual(f.pipelines[0].vertex.buffers, [STATIC_SUN_SHADOW_VERTEX_LAYOUT]);
  assert.equal(f.pipelines.length, 1);
  assert.deepEqual(f.pipelines[0].primitive, { topology: 'triangle-list', cullMode: 'none' });
  assert.deepEqual(f.pipelines[0].depthStencil, { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less',
    depthBias: 2, depthBiasSlopeScale: 1 });
  assert.equal(f.buffers.length, 1); assert.equal(f.buffers[0].descriptor.size, 64);
  assert.equal(f.textures.length, 1); assert.deepEqual(f.textures[0].descriptor.size, [2048, 2048]);
  assert.equal(f.textures[0].descriptor.format, 'depth32float');
  owner.beginFrame(); const encoder = f.encoder();
  const snapshot = owner.encode(encoder, { geometry: mesh, frame: input });
  assert.equal(snapshot.enabled, true); assert.equal(snapshot.resolution, 2048);
  assert.equal(snapshot.view.texture, f.textures[0]);
  assert.deepEqual(snapshot.matrix, input.matrix); assert.notEqual(snapshot.matrix, input.matrix);
  const { descriptor, calls } = f.passes[0];
  assert.deepEqual(descriptor.colorAttachments, []);
  assert.deepEqual(descriptor.depthStencilAttachment, { view: snapshot.view, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' });
  assert.deepEqual(calls.find(c => c[0] === 'setVertexBuffer'), ['setVertexBuffer', 0, mesh.vertexBuffer]);
  assert.deepEqual(calls.find(c => c[0] === 'setIndexBuffer'), ['setIndexBuffer', mesh.indexBuffer, 'uint32']);
  assert.deepEqual(calls.find(c => c[0] === 'drawIndexed'), ['drawIndexed', 6]);
  assert.equal(calls.at(-1)[0], 'end');
  input.matrix.fill(99); snapshot.matrix.fill(88);
  assert.notEqual(f.writes[0].data[0], 99); assert.notEqual(f.writes[0].data[0], 88);
  await owner.afterSubmit(encoder); await owner.dispose();
  assert.equal(mesh.vertexBuffer.destroys, 0); assert.equal(mesh.indexBuffer.destroys, 0);
});

test('opt-in translated instances batch one indexed draw with compact local offsets', async () => {
  const f = fixture(), owner = await createStaticSunShadowPass(f.device, {instanced:true});
  assert.equal(f.shaders[1].code, STATIC_SUN_SHADOW_INSTANCE_DEPTH_WGSL);
  assert.deepEqual(f.pipelines[1].vertex.buffers, [STATIC_SUN_SHADOW_VERTEX_LAYOUT, STATIC_SUN_SHADOW_INSTANCE_LAYOUT]);
  const ground = geometry(), trees = geometry();
  const instanceBuffer = borrowed(32, 64);
  const draws = [
    ground,
    { ...trees, instanceBuffer, instanceCount: 4 },
  ];
  owner.beginFrame(); const encoder = f.encoder();
  owner.encode(encoder, { geometry: draws, frame: frame() });
  assert.equal(f.passes.length, 1); assert.equal(f.writes.length, 1);
  const calls = f.passes[0].calls;
  assert.deepEqual(calls.filter(c => c[0] === 'drawIndexed'), [
    ['drawIndexed', 6],
    ['drawIndexed', 6, 4],
  ]);
  assert.deepEqual(calls.filter(c => c[0] === 'setVertexBuffer'), [
    ['setVertexBuffer', 0, ground.vertexBuffer],
    ['setVertexBuffer', 0, trees.vertexBuffer],
    ['setVertexBuffer', 1, instanceBuffer],
  ]);
  assert.equal(instanceBuffer.destroys, 0);
  owner.discard(encoder); await owner.dispose();
});

test('instance admission rejects before GPU writes; single-anchor path stays no-instance', async () => {
  const f = fixture(), owner = await createStaticSunShadowPass(f.device, {instanced:true});
  const mesh = geometry(), instanceBuffer = borrowed(32, 32);
  owner.beginFrame();
  for (const patch of [
    { instanceCount: 1, instanceBuffer },
    { instanceCount: 17, instanceBuffer: borrowed(32, 17 * 16) },
    { instanceCount: 4, instanceBuffer: borrowed(32, 32) },
    { instanceCount: 4, instanceBuffer: borrowed(16, 64) },
    { instanceCount: 4 },
  ]) {
    assert.throws(() => owner.encode(f.encoder(), {
      geometry: { ...mesh, ...patch }, frame: frame(),
    }));
    assert.equal(f.writes.length, 0); assert.equal(f.passes.length, 0);
  }
  const encoder = f.encoder();
  owner.encode(encoder, { geometry: mesh, frame: frame() });
  assert.deepEqual(f.passes[0].calls.find(c => c[0] === 'drawIndexed'), ['drawIndexed', 6]);
  owner.discard(encoder); await owner.dispose();
});

test('bounded multi-draw uses one map, one uniform write and all original buffers', async () => {
  const f = fixture(), owner = await createStaticSunShadowPass(f.device), meshes = Array.from({ length: 16 }, geometry);
  owner.beginFrame(); const encoder = f.encoder();
  owner.encode(encoder, { geometry: meshes, frame: frame() });
  assert.equal(f.passes.length, 1); assert.equal(f.writes.length, 1);
  assert.deepEqual(f.passes[0].calls.filter(c => c[0] === 'setVertexBuffer').map(c => c[2]), meshes.map(m => m.vertexBuffer));
  assert.equal(f.passes[0].calls.filter(c => c[0] === 'drawIndexed').length, 16);
  owner.discard(encoder); await owner.dispose();
});

test('resolution preflight rejects before shader or allocation, including device limits', async () => {
  for (const resolution of [0, -1, 1.5, NaN, Infinity, 4097, 2048]) {
    const f = fixture({ limit: 1024 });
    await assert.rejects(createStaticSunShadowPass(f.device, { resolution }), /resolution/);
    assert.equal(f.shaders.length, 0); assert.equal(f.buffers.length + f.textures.length, 0);
  }
  const f = fixture({ limit: 4096 }), owner = await createStaticSunShadowPass(f.device, { resolution: 4096 });
  await owner.dispose();
});

test('all draw/frame admission precedes GPU writes and leaves frame reusable', async () => {
  const f = fixture(), owner = await createStaticSunShadowPass(f.device);
  const cases = [
    { geometry: [] }, { geometry: Array(17).fill(geometry()) }, { geometry: [geometry(), null] },
    ...[0, -3, 4, 3.5, NaN, 0x100000002].map(indexCount => ({ geometry: { ...geometry(), indexCount } })),
    { geometry: { ...geometry(), vertexBuffer: borrowed(32, 95) } },
    { geometry: { ...geometry(), vertexBuffer: borrowed(16, 128) } },
    { geometry: { ...geometry(), indexBuffer: borrowed(16, 20) } },
    { geometry: { ...geometry(), indexBuffer: borrowed(32, 24) } },
    { geometry: { ...geometry(), indexBuffer: { ...borrowed(16, 24), mapState: 'mapped' } } },
    { frame: { ...frame(), enabled: 1 } }, { frame: { ...frame(), matrix: Array(16).fill(0) } },
    { frame: { ...frame(), matrix: new Float32Array(15) } },
    { frame: { ...frame(), matrix: new Float32Array(16).fill(Infinity) } },
    { frame: { ...frame(), matrix: new Float32Array(16).fill(NaN) } },
  ];
  owner.beginFrame();
  for (const patch of cases) {
    assert.throws(() => owner.encode(f.encoder(), { geometry: geometry(), frame: frame(), ...patch }));
    assert.equal(f.writes.length, 0); assert.equal(f.passes.length, 0);
  }
  assert.throws(() => owner.encode({}, { geometry: geometry(), frame: frame() }), /encoder/);
  const encoder = f.encoder(); owner.encode(encoder, { geometry: geometry(), frame: frame() });
  owner.discard(encoder); await owner.dispose();
});

test('disabled frames never draw, write or advertise the previous map as active', async () => {
  const f = fixture(), owner = await createStaticSunShadowPass(f.device), mesh = geometry();
  owner.beginFrame(); const first = f.encoder();
  const active = owner.encode(first, { geometry: mesh, frame: frame() });
  await owner.afterSubmit(first); owner.beginFrame(); const second = f.encoder();
  const disabled = owner.encode(second, { geometry: mesh, frame: frame(false) });
  assert.equal(disabled.enabled, false); assert.equal(disabled.view, active.view);
  assert.equal(f.writes.length, 1); assert.equal(f.passes.length, 1);
  assert.throws(() => owner.beginFrame(), /Submit or discard/);
  owner.discard(second); await owner.dispose();
});

test('pending encoder blocks overwrite, wrong submit/discard and premature disposal', async () => {
  const f = fixture(), owner = await createStaticSunShadowPass(f.device), a = f.encoder(), b = f.encoder();
  assert.throws(() => owner.encode(a, { geometry: geometry(), frame: frame() }), /beginFrame/);
  owner.beginFrame(); owner.encode(a, { geometry: geometry(), frame: frame() });
  assert.throws(() => owner.beginFrame());
  assert.throws(() => owner.encode(a, { geometry: geometry(), frame: frame() }));
  assert.throws(() => owner.encode(b, { geometry: geometry(), frame: frame() }));
  assert.throws(() => owner.afterSubmit(b), /mismatch/); assert.throws(() => owner.discard(b), /mismatch/);
  await assert.rejects(owner.dispose(), /Discard or submit/);
  assert.equal(f.writes.length, 1); assert.equal(f.textures[0].destroys, 0);
  owner.discard(a); owner.beginFrame(); owner.encode(b, { geometry: geometry(), frame: frame() });
  await owner.afterSubmit(b);
  assert.throws(() => owner.afterSubmit(b), /mismatch/);
  await owner.dispose(); assert.throws(() => owner.beginFrame(), /disposed/);
});

test('submission permits next frame writes without waiting for GPU completion; disposal fences both', async () => {
  const fence = deferred(), f = fixture({ fence }), owner = await createStaticSunShadowPass(f.device);
  owner.beginFrame(); const a = f.encoder(); owner.encode(a, { geometry: geometry(), frame: frame() });
  const completion = owner.afterSubmit(a);
  owner.beginFrame(); const b = f.encoder(); owner.encode(b, { geometry: geometry(), frame: frame() });
  owner.discard(b);
  const disposal = owner.dispose(); assert.equal(f.textures[0].destroys, 0); assert.equal(f.buffers[0].destroys, 0);
  fence.resolve(); await completion; await disposal; await owner.dispose();
  assert.equal(f.textures[0].destroys, 1); assert.equal(f.buffers[0].destroys, 1);
});

test('fence rejection quarantines resources until device loss and prevents more frames', async () => {
  const fence = deferred(), f = fixture({ fence }), owner = await createStaticSunShadowPass(f.device);
  owner.beginFrame(); const encoder = f.encoder(); owner.encode(encoder, { geometry: geometry(), frame: frame() });
  const completion = owner.afterSubmit(encoder); fence.reject(new Error('fence failed'));
  await assert.rejects(completion, /fence failed/); assert.throws(() => owner.beginFrame(), /fence failed/);
  await assert.rejects(owner.dispose(), /fence failed/);
  assert.equal(f.textures[0].destroys + f.buffers[0].destroys, 0);
  f.loss.resolve(); await Promise.resolve();
  assert.equal(f.textures[0].destroys, 1); assert.equal(f.buffers[0].destroys, 1);
});

test('partial encode requires explicit discard before reuse or disposal', async () => {
  const f = fixture({ writeFailure: true }), owner = await createStaticSunShadowPass(f.device);
  owner.beginFrame(); const encoder = f.encoder();
  assert.throws(() => owner.encode(encoder, { geometry: geometry(), frame: frame() }), /write failed/);
  assert.throws(() => owner.beginFrame()); await assert.rejects(owner.dispose());
  owner.discard(encoder); await owner.dispose();
});

test('abort without a successful snapshot is safe before encode and after partial writes', async () => {
  const f=fixture({writeFailure:true}),owner=await createStaticSunShadowPass(f.device),encoder=f.encoder();
  owner.discard(null);owner.beginFrame();owner.discard(encoder);
  assert.throws(()=>owner.encode(encoder,{geometry:geometry(),frame:frame()}),/write failed/);
  owner.discard(encoder);owner.discard(encoder);await owner.dispose();
});

test('compile failures allocate nothing and setup failures destroy only owned resources', async () => {
  for (const options of [{ compileFailure: true }, { shaderErrors: [{ type: 'error', message: 'bad WGSL' }] }]) {
    const f = fixture(options); await assert.rejects(createStaticSunShadowPass(f.device));
    assert.equal(f.textures.length + f.buffers.length, 0);
  }
  for (const options of [{ bufferFailure: true }, { groupFailure: true }]) {
    const f = fixture(options); await assert.rejects(createStaticSunShadowPass(f.device));
    assert.equal(f.textures[0].destroys, 1);
    for (const buffer of f.buffers) assert.equal(buffer.destroys, 1);
  }
});
