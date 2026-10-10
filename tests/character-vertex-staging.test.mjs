import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('character exterior winding and reusable vertex staging preserve changing poses', async () => {
  const pipelines = [], writes = [], uniformWrites = [], boundVertices = [], buffers = [];
  let vertexAllocations = 0;
  class TrackedArray extends Float32Array {
    constructor(value) {
      super(value);
      if (value === 36 || value === 48) vertexAllocations++;
    }
  }
  const device = {
    createSampler: () => ({}), createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}), createBindGroup: () => ({}),
    createBuffer: descriptor => {
      const buffer = { ...descriptor, destroyed: false, destroy() { this.destroyed = true; } };
      buffers.push(buffer);
      return buffer;
    },
    createTexture: () => ({ createView: () => ({}) }),
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipelineAsync: async descriptor => { pipelines.push(descriptor); return descriptor; },
    queue: { writeBuffer(buffer, offset, data) {
      if (buffer.usage === 5) writes.push({ buffer, staging: data, snapshot: Array.from(data) });
      if (buffer.usage === 12) uniformWrites.push(Array.from(data));
    } },
  };
  const window = { EngineCharacterShaders: { surface: '', shadow: '' } };
  vm.runInNewContext(readFileSync(new URL('../rhi/character-pass.js', import.meta.url), 'utf8'), {
    window, Float32Array: TrackedArray, GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    GPUBufferUsage: { VERTEX: 1, INDEX: 2, COPY_DST: 4, UNIFORM: 8 },
    GPUTextureUsage: { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2 },
  });
  const pass = await window.EngineCharacterPass.createWebGPUPass(device, 'rgba8unorm');
  pass.setTextureViews({ color: {}, normal: {}, metallic: {}, roughness: {} });
  const mesh = count => ({ vertexCount: count, indexCount: 3, indices: new Uint16Array([0,1,2]) });
  await pass.uploadMesh(mesh(3));
  const identity = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  const state = { viewProjMatrix: identity, modelMatrix: identity,
    positions: new Float32Array([1,2,3, 4,5,6, 7,8,9]),
    normals: new Float32Array(9), uvs: new Float32Array(6),
    prevPositions: new Float32Array([10,20,30, 40,50,60, 70,80,90]) };
  const encoder = { beginRenderPass: () => ({
    setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {},
    setVertexBuffer(slot, buffer) { boundVertices.push(buffer); }, setIndexBuffer() {}, drawIndexed() {}, end() {},
  }) };
  const draw = (viewport = {x:0,y:0,width:32,height:24}) => pass.draw(encoder, {}, {}, state, viewport,
    {sunDir:{x:0,y:1,z:0}}, null, null, {});
  pass.beginFrame(); draw();
  state.positions[0] = 12; state.prevPositions[0] = 11;
  pass.beginFrame(); draw();
  assert.equal(vertexAllocations, 1);
  assert.equal(writes[0].staging, writes[1].staging);
  assert.equal(writes[0].snapshot[0], 1);
  assert.equal(writes[1].snapshot[0], 12);
  assert.equal(writes[0].snapshot[8], 10);
  assert.equal(writes[1].snapshot[8], 11);
  assert.equal(writes[1].snapshot[11], 0);
  await pass.uploadMesh(mesh(4));
  state.positions = new Float32Array(12); state.normals = new Float32Array(12);
  state.uvs = new Float32Array(8); state.prevPositions = state.positions;
  pass.beginFrame(); draw();
  assert.equal(vertexAllocations, 2);
  assert.equal(writes.at(-1).staging.length, 48);
  for (const p of pipelines.filter(p => p.primitive.cullMode === 'back')) {
    assert.equal(p.primitive.frontFace, 'cw');
    assert.equal(p.depthStencil.depthCompare, 'less');
  }
  pass.beginFrame();
  draw({x:32,y:4,width:32,height:20});
  assert.deepEqual(uniformWrites.at(-1).slice(112,114), [32,20]);
  assert.deepEqual(uniformWrites.at(-1).slice(117,120), [32,4,0]);
  draw();
  assert.deepEqual(uniformWrites.at(-1).slice(117,120), [0,0,0], 'mono resets the previous eye origin');

  pass.beginFrame();
  state.vertexUploadToken = {};
  state.positions[0] = -0;
  const beforeStereo = writes.length;
  draw({x:0,y:0,width:16,height:24});
  draw({x:16,y:0,width:16,height:24});
  assert.equal(writes.length, beforeStereo + 1, 'one vertex upload for two eyes');
  assert.equal(boundVertices.at(-1), boundVertices.at(-2));
  assert.ok(Object.is(writes.at(-1).snapshot[0], -0));
  assert.deepEqual(uniformWrites.at(-2).slice(117,120), [0,0,0]);
  assert.deepEqual(uniformWrites.at(-1).slice(117,120), [16,0,0]);
  state.positions[0] = 42;
  state.vertexUploadToken = {};
  draw();
  assert.notEqual(boundVertices.at(-1), boundVertices.at(-2), 'new pose cannot overwrite encoded eye');
  assert.ok(Object.is(writes.at(-2).snapshot[0], -0));
  assert.equal(writes.at(-1).snapshot[0], 42);
  const beforeFrame = writes.length;
  pass.beginFrame(); draw();
  assert.equal(writes.length, beforeFrame + 1, 'new encoder always uploads fresh data');
  delete state.vertexUploadToken;
  draw(); draw();
  assert.notEqual(boundVertices.at(-1), boundVertices.at(-2), 'unstamped callers never share mutable data');
  const oldVertices = buffers.filter(b => b.usage === 5);
  await pass.uploadMesh(mesh(4));
  assert.ok(oldVertices.every(b => b.destroyed), 'mesh replacement retires entire vertex pool');
  pass.beginFrame(); draw();
  assert.ok(!boundVertices.at(-1).destroyed);
  state.vertexUploadToken = {};
  state.gpuRemap = new Uint16Array([2,0]);
  state.gpuVertexCount = 2;
  state.positions.set([1,2,3, 4,5,6, 7,8,9, 10,11,12]);
  state.uvs.set([0.1,0.2, 0.3,0.4, 0.5,0.6, 0.7,0.8]);
  delete state.prevPositions;
  draw(); draw();
  assert.equal(boundVertices.at(-1), boundVertices.at(-2));
  assert.deepEqual(writes.at(-1).snapshot.slice(0,3), [7,8,9]);
  assert.deepEqual(writes.at(-1).snapshot.slice(6,8), Array.from(state.uvs.slice(4,6)));
  assert.deepEqual(writes.at(-1).snapshot.slice(8,11), [7,8,9]);
  state.gpuRemap = new Uint16Array([0,2]);
  draw();
  assert.notEqual(boundVertices.at(-1), boundVertices.at(-2), 'changed remap cannot reuse a stamped upload');
  assert.deepEqual(writes.at(-1).snapshot.slice(0,3), [1,2,3]);
  pass.dispose();
  assert.ok(buffers.every(b => b.destroyed), 'dispose retires all pooled vertex and uniform resources');
});

test('producer changes vertex snapshot identity for pose and presented-history mutations', () => {
  const source = readFileSync(new URL('../engine/character/index.js', import.meta.url), 'utf8');
  assert.match(source, /bakeSkinnedFrame\(skinnedMesh, skinData, positions, normals\);\s*vertexUploadToken = \{\};/);
  assert.match(source, /commitPresentedPose\(\) \{\s*prevPositions\.set\(positions\);\s*vertexUploadToken = \{\};/);
  assert.match(source, /resetMotionCorrespondence\(\) \{\s*viewMotionApi\.resetMotionCorrespondence\(\);\s*prevPositions\.set\(positions\);\s*vertexUploadToken = \{\};/);
  assert.match(source, /state\.vertexUploadToken = vertexUploadToken;/);
});
