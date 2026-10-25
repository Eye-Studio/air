import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('character exterior winding and direct vertex streams preserve changing poses without staging', async () => {
  const pipelines = [], writes = [], uniformWrites = [];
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
    createBuffer: descriptor => ({ ...descriptor, destroy() {} }),
    createTexture: () => ({ createView: () => ({}) }),
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipelineAsync: async descriptor => { pipelines.push(descriptor); return descriptor; },
    queue: { writeBuffer(buffer, offset, data) {
      if (buffer.usage === 5) writes.push({ staging: data, snapshot: Array.from(data) });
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
    setVertexBuffer() {}, setIndexBuffer() {}, drawIndexed() {}, end() {},
  }) };
  const draw = (viewport = {x:0,y:0,width:32,height:24}) => pass.draw(encoder, {}, {}, state, viewport,
    {sunDir:{x:0,y:1,z:0}}, null, null, {});
  pass.beginFrame(); draw();
  state.positions[0] = 12; state.prevPositions[0] = 11;
  pass.beginFrame(); draw();
  assert.equal(vertexAllocations, 0);
  assert.equal(writes[0].staging, state.positions);
  assert.equal(writes[4].staging, state.positions);
  assert.equal(writes[0].snapshot[0], 1);
  assert.equal(writes[4].snapshot[0], 12);
  assert.equal(writes[3].snapshot[0], 10);
  assert.equal(writes[7].snapshot[0], 11);
  assert.deepEqual(writes.slice(0,4).map(write => write.snapshot.length), [9,9,6,9]);
  await pass.uploadMesh(mesh(4));
  state.positions = new Float32Array(12); state.normals = new Float32Array(12);
  state.uvs = new Float32Array(8); state.prevPositions = state.positions;
  pass.beginFrame(); draw();
  assert.equal(vertexAllocations, 0);
  assert.equal(writes.at(-1).staging.length, 12);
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
});
