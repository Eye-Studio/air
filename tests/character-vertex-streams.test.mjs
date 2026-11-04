import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createCharacterSkinPoseOwner, readCharacterSkinPose } from '../rhi/character-skin-pose.mjs';

const components = [3, 3, 2, 3];
const fields = ['positions', 'normals', 'uvs', 'prevPositions'];
const identity = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const bits = view => Array.from(new Uint32Array(view.buffer, view.byteOffset, view.length));

// Guard words and nonzero byte offsets expose accidental whole-buffer uploads.
function attribute(vertexCount, width, seed) {
  const words = new Uint32Array(vertexCount * width + 5).fill(0x7f7fffff);
  const view = new Float32Array(words.buffer, 8, vertexCount * width);
  const payload = new Uint32Array(view.buffer, view.byteOffset, view.length);
  for (let i = 0; i < payload.length; i++) payload[i] = 0x3f000000 + seed * 0x10000 + i;
  payload[0] = 0x80000000;
  payload[1] = 0;
  payload[2] = 1;
  return view;
}

function pose(count) {
  return Object.assign({ viewProjMatrix: identity, modelMatrix: identity },
    Object.fromEntries(fields.map((field, slot) => [field, attribute(count, components[slot], slot + 1)])));
}

function mesh(count, extra = {}) {
  return { vertexCount: count, indexCount: 3, indices: new Uint16Array([0, 1, 2]), ...extra };
}

async function fixture(pool = null, gpuSkinning = false) {
  const pipelines = [], buffers = [], writes = [], renders = [], allocations = [];
  let clock = 0;
  class TrackedFloat32Array extends Float32Array {
    constructor(...args) {
      super(...args);
      allocations.push(this);
    }
  }
  const device = {
    limits: { maxComputeWorkgroupSizeX:64, maxComputeInvocationsPerWorkgroup:64,
      maxStorageBuffersPerShaderStage:8, maxUniformBuffersPerShaderStage:12,
      maxBindingsPerBindGroup:16, maxBindGroups:4, maxUniformBufferBindingSize:65536,
      maxBufferSize:268435456, maxStorageBufferBindingSize:134217728,
      maxComputeWorkgroupsPerDimension:65535 },
    pushErrorScope() {}, async popErrorScope() { return null; },
    async createComputePipelineAsync(value) { return value; },
    createSampler: () => ({}), createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}), createBindGroup: () => ({}),
    createBuffer(descriptor) {
      const buffer = { ...descriptor, destroyed: 0, destroy() { this.destroyed++; } };
      buffers.push(buffer);
      return buffer;
    },
    createTexture: () => ({ createView: () => ({}) }),
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipelineAsync: async descriptor => { pipelines.push(descriptor); return descriptor; },
    queue: { async onSubmittedWorkDone() {}, writeBuffer(buffer, offset, data, dataOffset = 0, size) {
      assert.equal(buffer.destroyed, 0, 'never write a retired buffer');
      const typed = ArrayBuffer.isView(data);
      const unit = typed ? (data.BYTES_PER_ELEMENT || 1) : 1;
      const start = (typed ? data.byteOffset : 0) + dataOffset * unit;
      const length = size === undefined ? data.byteLength - dataOffset * unit : size * unit;
      assert.ok(offset + length <= buffer.size, 'write fits the allocated GPU buffer');
      const bytes = Uint8Array.from(new Uint8Array(typed ? data.buffer : data, start, length));
      writes.push({ buffer, offset, data, dataOffset, size, bytes });
      if (buffer.usage === 5) clock += 2;
    } },
  };
  const window = { EngineCharacterShaders: { surface: 'surface-fixture', shadow: 'shadow-fixture' } };
  window.EngineCharacterSkinPose = { read: readCharacterSkinPose };
  if (pool) window.EngineMappedUploadPool = {createMappedUploadPool:()=>pool};
  vm.runInNewContext(readFileSync(new URL('../rhi/character-pass.js', import.meta.url), 'utf8'), {
    window, Float32Array: TrackedFloat32Array, Uint16Array, Uint32Array, performance: {now: () => clock},
    GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    GPUBufferUsage: { VERTEX: 1, INDEX: 2, COPY_DST: 4, UNIFORM: 8 },
    GPUTextureUsage: { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2 },
  });
  const pass = await window.EngineCharacterPass.createWebGPUPass(device, 'rgba8unorm', {mappedUploads:!!pool,gpuSkinning});
  pass.setTextureViews({ color: {}, normal: {}, metallic: {}, roughness: {} });
  const encoder = { beginComputePass() {
    return { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} };
  }, beginRenderPass(descriptor) {
    const render = { descriptor, vertices: [], indices: null, draws: [] };
    renders.push(render);
    return {
      setPipeline(pipeline) { render.pipeline = pipeline; },
      setBindGroup() {}, setViewport() {}, setScissorRect() {},
      setVertexBuffer(slot, buffer) {
        assert.equal(buffer.destroyed, 0, 'never bind a retired vertex buffer');
        render.vertices.push([slot, buffer]);
      },
      setIndexBuffer(buffer, format) { render.indices = [buffer, format]; },
      drawIndexed(count) { render.draws.push(count); }, end() {},
    };
  } };
  return { pass, pipelines, buffers, writes, renders, allocations, encoder, device,
    vertexWrites: () => writes.filter(write => write.buffer.usage === 5),
    draw(state, { pro = false, shadow = null, timings = null, mappedUploadAllowed = false, resetFrame = true } = {}) {
      if(resetFrame) pass.beginFrame({mappedUploadAllowed});
      pass.draw(encoder, {}, {}, state, { x: 0, y: 0, width: 32, height: 24 },
        { sunDir: { x: 0, y: 1, z: 0 } }, shadow,
        pro ? { fxColorView: {}, gbufHit0View: {}, gbufHit2View: {} } : null, {}, timings);
    },
  };
}

function skinInput(state) {
  const n = state.positions.length / 3;
  return {
    source: { boneCount:1, uvs:state.uvs,
      skinData: { vertexCount:n, bindPositions:state.positions, bindNormals:state.normals,
        skinIndices:new Uint16Array(n * 4), skinWeights:Float32Array.from({length:n * 4}, (_, i) => i % 4 === 0 ? 1 : 0) } },
    pose: { vertexCount:n, boneMatrices:identity, bindMatrixInverse:identity, matrixWorld:identity },
    previousPositions:state.prevPositions,
  };
}

test('GPU pose binds the same streams for both eyes and shadow, skips current CPU uploads, and preserves CPU fallback', async () => {
  const f = await fixture(null, true), state = pose(3);
  const owner = await createCharacterSkinPoseOwner(f.device);
  await f.pass.uploadMesh(mesh(3, {staticUvs:true,uvs:state.uvs}));
  const token = owner.encode(f.encoder, skinInput(state));
  const streams = readCharacterSkinPose(token, {device:f.device,encoder:f.encoder});
  const baseline = f.vertexWrites().length;
  f.draw({...state,gpuSkinPublication:token},{shadow:{opacity:.5}});
  f.draw({...state,gpuSkinPublication:token},{pro:true,resetFrame:false});
  assert.equal(f.vertexWrites().length, baseline, 'no CPU current/normal/previous pose writes per eye');
  for (const render of f.renders) {
    assert.equal(render.vertices[0][1], streams.positions);
    if (render.vertices.length > 1) {
      assert.equal(render.vertices[1][1], streams.normals);
      assert.equal(render.vertices[3][1], streams.previousPositions);
    }
  }
  owner.afterSubmit(f.encoder);
  const writes = f.writes.length;
  assert.throws(() => f.draw({...state,gpuSkinPublication:token}), /stale or foreign/);
  assert.equal(f.writes.length, writes, 'invalid publication rejected before uniforms');
  f.draw(state);
  assert.equal(f.vertexWrites().length, baseline + 3, 'fallback restores all CPU dynamic streams');
  f.pass.dispose();
  assert.equal(streams.positions.destroyed, 0, 'raster does not own borrowed pose');
  await owner.dispose();
  assert.equal(streams.positions.destroyed, 1);
});

test('GPU topology expands compact indices to original source vertices for GPU and CPU fallback', async () => {
  const f = await fixture(null, true), state = pose(4);
  await f.pass.uploadMesh(mesh(3, {sourceVertexCount:4,gpuRemap:new Uint32Array([3,1,2]),staticUvs:true,uvs:state.uvs}));
  const indexWrite = f.writes.find(write => write.buffer.usage === 6);
  assert.deepEqual(Array.from(new Uint32Array(indexWrite.bytes.buffer)), [3,1,2]);
  f.draw(state);
  assert.equal(f.renders[0].vertices[0][1].size, 4 * 12);
  assertPayload(f.vertexWrites().at(-3), bits(state.positions));
  f.pass.dispose();
});

test('mapped upload experiment preserves snapshots, fallback and submission ownership; multiview stays direct', async()=>{
  const staged=[],submitted=[],aborted=[];let accept=true,disposed=0,admission='ready';
  const pool={upload(encoder,buffer,offset,data){if(!accept)return false;
    staged.push({encoder,buffer,offset,bits:bits(data)});return true;},
    probeBatch(sizes){assert.deepEqual(Array.from(sizes),[36,36,36]);return admission;},
    afterSubmit:e=>submitted.push(e),abort:e=>aborted.push(e),dispose(){disposed++;}};
  const f=await fixture(pool),state=pose(3);
  await f.pass.uploadMesh(mesh(3,{staticUvs:true,uvs:state.uvs}));
  assert.equal(f.pass.canStageFrame(),true);admission='busy';assert.equal(f.pass.canStageFrame(),false);
  admission='bypass';assert.equal(f.pass.canStageFrame(),true);admission='ready';
  f.draw(state,{mappedUploadAllowed:true});
  assert.equal(staged.length,3);
  assert.deepEqual(staged.map(x=>x.bits),[bits(state.positions),bits(state.normals),bits(state.prevPositions)]);
  assert.equal(f.vertexWrites().length,1,'static UV upload is direct, dynamic streams are staged');
  assert.throws(()=>f.draw(state,{resetFrame:false}),/single view/);
  f.pass.afterSubmit(f.encoder);f.pass.abort(f.encoder);
  assert.deepEqual(submitted,[f.encoder]);assert.deepEqual(aborted,[f.encoder]);
  state.positions[0]=17;
  f.draw(state,{mappedUploadAllowed:true});
  assert.equal(staged[3].bits[0],new Uint32Array(state.positions.buffer,state.positions.byteOffset,1)[0]);
  accept=false;f.draw(state,{mappedUploadAllowed:true});
  assert.equal(f.vertexWrites().length,4,'busy pool falls back without losing any stream');
  accept=true;f.draw(state,{mappedUploadAllowed:false});f.draw(state,{mappedUploadAllowed:false,resetFrame:false});
  assert.equal(staged.length,6,'unadmitted multiview frames never mix upload modes');
  assert.equal(f.vertexWrites().length,10);
  assert.throws(()=>f.draw({...state,positions:new Float32Array(2)},{mappedUploadAllowed:true}),/truncated/);
  f.pass.dispose();assert.equal(disposed,1);
});

function assertPayload(write, expected) {
  assert.equal(write.offset, 0);
  assert.deepEqual(Array.from(new Uint32Array(write.bytes.buffer)), expected);
}

test('declared static UVs upload once, dynamic overrides restore the canonical stream afterward', async () => {
  const f = await fixture(), state = pose(3);
  await f.pass.uploadMesh(mesh(3, { uvs: state.uvs, staticUvs: true }));
  const uvBuffer = f.buffers.filter(buffer => buffer.usage === 5)[2];
  const uvWrites = () => f.vertexWrites().filter(write => write.buffer === uvBuffer);
  assert.equal(uvWrites().length, 1);
  f.draw(state); f.draw(state);
  assert.equal(uvWrites().length, 1);
  assertPayload(uvWrites()[0], bits(state.uvs));
  const canonical = state.uvs;
  state.uvs = attribute(3, 2, 7);
  f.draw(state);
  assert.equal(uvWrites().length, 2);
  assertPayload(uvWrites().at(-1), bits(state.uvs));
  state.uvs = canonical;
  f.draw(state); f.draw(state);
  assert.equal(uvWrites().length, 3);
  assertPayload(uvWrites().at(-1), bits(canonical));
  f.pass.dispose();
});

test('upload diagnostic separates queue time and preserves ordinary direct-upload behavior', async () => {
  const f = await fixture();
  const state = pose(3);
  await f.pass.uploadMesh(mesh(3));
  const timings = {};
  f.draw(state, {timings});
  assert.equal(timings['upload-write'], 8);
  assert.equal(timings['upload-pack'], undefined);
  assert.equal(timings.upload, 8);
  assert.equal(timings['uniform-write'], 0);
  assert.equal(timings['bind-group'], 0);
  assert.equal(f.vertexWrites()[0].data, state.positions);
  f.pass.dispose();
});

test('actual surface, Pro and shadow pipelines consume separate tightly packed streams', async () => {
  const f = await fixture();
  const input = mesh(3, { indices: new Uint32Array([2, 0, 1]) });
  await f.pass.uploadMesh(input);
  assert.equal(f.pipelines.length, 3);
  const layouts = components.map((width, shaderLocation) => ({
    arrayStride: width * 4,
    attributes: [{ shaderLocation, offset: 0, format: `float32x${width}` }],
  }));
  for (const pipeline of f.pipelines) {
    const shadow = pipeline.primitive.cullMode === 'none';
    assert.deepEqual(JSON.parse(JSON.stringify(pipeline.vertex.buffers)), shadow ? layouts.slice(0, 1) : layouts);
    assert.equal(pipeline.vertex.entryPoint, 'vsMain');
    if (!shadow) {
      assert.equal(pipeline.primitive.frontFace, 'cw');
      assert.equal(pipeline.depthStencil.depthCompare, 'less');
    }
  }
  const indexWrite = f.writes.find(write => write.buffer.usage === 6);
  assert.equal(indexWrite.data, input.indices);
  assert.deepEqual(Array.from(new Uint32Array(indexWrite.bytes.buffer)), [2, 0, 1]);
  const state = pose(3);
  f.draw(state, { shadow: { opacity: 0.5 } });
  f.draw(state, { pro: true });
  assert.equal(f.renders.length, 3);
  const vertexBuffers = f.buffers.filter(buffer => buffer.usage === 5);
  assert.deepEqual(vertexBuffers.map(buffer => buffer.size), [36, 36, 24, 36]);
  for (const [i, render] of f.renders.entries()) {
    assert.deepEqual(render.vertices, (i === 0 ? vertexBuffers.slice(0, 1) : vertexBuffers).map((buffer, slot) => [slot, buffer]));
    assert.deepEqual(render.indices, [indexWrite.buffer, 'uint32']);
    assert.deepEqual(render.draws, [3]);
  }
  assert.equal(f.renders[1].pipeline.fragment.entryPoint, 'fsMain');
  assert.equal(f.renders[2].pipeline.fragment.entryPoint, 'fsPro');
  f.pass.dispose();
});

test('unmapped uploads preserve original subarray identity, offsets, signed zero and previous fallback', async () => {
  const f = await fixture();
  await f.pass.uploadMesh(mesh(3));
  const state = pose(4);
  // Views may include spare vertices; upload only the mesh source count.
  f.draw(state);
  for (const [slot, write] of f.vertexWrites().entries()) {
    assert.equal(write.data, state[fields[slot]], 'direct upload must use the caller view');
    assert.ok(write.data.byteOffset > 0);
    assertPayload(write, bits(state[fields[slot]]).slice(0, 3 * components[slot]));
  }
  const allocations = f.allocations.length;
  state.positions[3] = -0;
  delete state.prevPositions;
  f.draw(state);
  const writes = f.vertexWrites().slice(-4);
  for (let slot = 0; slot < 4; slot++) {
    const original = state[fields[slot]] || state.positions;
    assert.equal(writes[slot].data, original);
    assertPayload(writes[slot], bits(original).slice(0, 3 * components[slot]));
  }
  assert.equal(f.allocations.length, allocations, 'no per-frame Float32Array staging allocations');
  assert.deepEqual(f.renders.at(-1).indices.slice(1), ['uint16']);
  f.pass.dispose();
});

test('Float64Array views use retained numeric-conversion scratch rather than raw F64 bytes', async () => {
  const f = await fixture();
  await f.pass.uploadMesh(mesh(3));
  const state = pose(3);
  for (const [slot, field] of fields.entries()) {
    const backing = new Float64Array(3 * components[slot] + 4).fill(123456789);
    state[field] = backing.subarray(2, backing.length - 2);
    state[field].set([-0, Math.PI, 16777217, 1e-46, -1 / 3, slot + 0.25]);
  }
  const check = () => {
    const writes = f.vertexWrites().slice(-4);
    writes.forEach((write, slot) => {
      assert.notEqual(write.data, state[fields[slot]]);
      assert.equal(Object.prototype.toString.call(write.data), '[object Float32Array]');
      assert.equal(write.bytes.byteLength, 3 * components[slot] * 4);
      assertPayload(write, bits(Float32Array.from(state[fields[slot]])));
    });
    return writes.map(write => write.data);
  };
  f.draw(state);
  const scratch = check();
  const allocations = f.allocations.length;
  for (const field of fields) state[field][1] = -Math.PI;
  f.draw(state);
  check().forEach((view, slot) => assert.equal(view, scratch[slot]));
  assert.equal(f.allocations.length, allocations, 'conversion scratch is retained across frames');
  f.pass.dispose();
});

test('remap gathers all attribute bits and retains scratch until stream shape changes', async () => {
  const f = await fixture();
  const remap = new Uint32Array([3, 0, 3]);
  await f.pass.uploadMesh(mesh(3, { sourceVertexCount: 5, gpuRemap: remap }));
  const state = pose(5);
  const expected = (source, width, mapping) => Array.from(mapping).flatMap(index => bits(source).slice(index * width, (index + 1) * width));
  const check = (mapping, sources = fields.map(field => state[field])) => {
    const writes = f.vertexWrites().slice(-4);
    writes.forEach((write, slot) => {
      assert.notEqual(write.data, sources[slot], 'remapped data uses independent scratch');
      assertPayload(write, expected(sources[slot], components[slot], mapping));
    });
    return writes.map(write => write.data);
  };
  f.draw(state);
  const scratch = check(remap);
  assert.equal(new Set(scratch).size, 4, 'streams own disjoint scratch arrays');
  const allocations = f.allocations.length;
  state.positions[9] = -0;
  state.normals[1] = -0;
  state.uvs[6] = -0;
  state.prevPositions[10] = -0;
  state.gpuRemap = new Uint32Array([1, 4, 0]);
  f.draw(state);
  assert.deepEqual(check(state.gpuRemap), scratch);
  check(state.gpuRemap).forEach((view, slot) => assert.equal(view, scratch[slot]));
  assert.equal(f.allocations.length, allocations, 'same-shape changing remap/pose reuses all scratch');
  delete state.prevPositions;
  f.draw(state);
  check(state.gpuRemap, [state.positions, state.normals, state.uvs, state.positions]);
  assert.equal(f.allocations.length, allocations, 'fallback also reuses scratch');
  await f.pass.uploadMesh(mesh(4, { sourceVertexCount: 5, gpuRemap: new Uint32Array([4, 2, 0, 1]) }));
  delete state.gpuRemap;
  f.draw(state);
  const resized = check([4, 2, 0, 1], [state.positions, state.normals, state.uvs, state.positions]);
  resized.forEach((view, slot) => {
    assert.notEqual(view, scratch[slot]);
    assert.equal(view.length, 4 * components[slot]);
  });
  assert.equal(f.allocations.length, allocations + 4, 'exactly four scratch allocations on shape change');
  f.draw(state);
  check([4, 2, 0, 1], [state.positions, state.normals, state.uvs, state.positions])
    .forEach((view, slot) => assert.equal(view, resized[slot]));
  assert.equal(f.allocations.length, allocations + 4);
  f.pass.dispose();
});

test('mesh replacement retires every old stream/index and final disposal destroys each owned buffer once', async () => {
  const f = await fixture();
  await f.pass.uploadMesh(mesh(3));
  f.draw(pose(3));
  const retired = f.buffers.filter(buffer => buffer.usage === 5 || buffer.usage === 6);
  assert.equal(retired.length, 5);
  await f.pass.uploadMesh(mesh(4));
  retired.forEach(buffer => assert.equal(buffer.destroyed, 1));
  const active = f.buffers.filter(buffer => !retired.includes(buffer));
  active.forEach(buffer => assert.equal(buffer.destroyed, 0));
  assert.deepEqual(active.filter(buffer => buffer.usage === 5).map(buffer => buffer.size), [48, 48, 32, 48]);
  f.draw(pose(4));
  f.vertexWrites().slice(-4).forEach(write => assert.ok(!retired.includes(write.buffer)));
  f.renders.at(-1).vertices.forEach(([, buffer]) => assert.ok(!retired.includes(buffer)));
  f.pass.dispose();
  f.buffers.forEach(buffer => assert.equal(buffer.destroyed, 1, 'each mesh or uniform buffer is destroyed exactly once'));
});
