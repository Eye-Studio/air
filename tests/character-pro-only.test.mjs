import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../rhi/character-pass.js', import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const identity = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const mesh = { vertexCount: 3, indexCount: 3, indices: new Uint16Array([0,1,2]) };
const state = { viewProjMatrix: identity, modelMatrix: identity,
  positions: new Float32Array(9), normals: new Float32Array(9), uvs: new Float32Array(6) };
const targets = { fxColorView: {}, gbufHit0View: {}, gbufHit2View: {}, characterDepthView: {} };

test('ordinary RHI factory opts into Pro-only and pending raster output includes preview', async () => {
  const host = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const presenter = readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8');
  const calls = [...host.matchAll(/window\.EngineCharacterPass\.createWebGPUPass\(device,\s*sceneFormat,\s*\{[^}]*\}\)/g)];
  assert.equal(calls.length, 1, 'one ordinary character factory call');
  for (const mapped of [false, true]) for (const skinning of [false, true]) {
    const device = {}, sceneFormat = 'rgba16float';
    let captured;
    const result = await vm.runInNewContext(`(async () => ${calls[0][0]})()`, {
      device, sceneFormat, characterMappedUploads: mapped, characterGpuSkinning: skinning,
      window: { EngineCharacterPass: { createWebGPUPass(...args) { captured = args; return 'pass'; } } },
    });
    assert.equal(result, 'pass');
    assert.equal(captured[0], device);
    assert.equal(captured[1], sceneFormat);
    assert.deepEqual(plain(captured[2]), { mappedUploads:mapped, proOnly:true });
  }
  assert.match(presenter, /const rasterCharacter = !!characterDraw && !packet\.render\.characterInRayScene;/);
  assert.match(presenter, /baseFrame\.rasterCharacterPending = rasterCharacter;/);
  assert.match(host, /const outputRecord = \{ viewSlot, outputPassId, viewWidth, viewHeight, viewOffsetX: proDispatch\.viewOffsetX,/);
  assert.match(host, /frame\.proCharacterOutput = frame\.rasterCharacterPending \|\| frame\.rasterRigidPending\s*\? outputRecord : null;/);
  assert.match(host, /const proMode = !!frame\.proCharacterOutput;/);
  assert.match(host, /proMode \? targets\.state : null,\s*targets\.state\.characterDepthView,/);
});

function fixture() {
  const modules = [], pipelines = [], writes = [], renders = [], buffers = [];
  let failEntry = null;
  const device = {
    createSampler: () => ({}), createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}), createBindGroup: () => ({}),
    createBuffer(descriptor) {
      const buffer = { ...descriptor, destroy() {} }; buffers.push(buffer); return buffer;
    },
    createTexture: () => ({ createView: () => ({}) }),
    createShaderModule(descriptor) {
      const module = { ...descriptor, getCompilationInfo: async () => ({ messages: [] }) };
      modules.push(module); return module;
    },
    async createRenderPipelineAsync(descriptor) {
      pipelines.push(descriptor);
      if (failEntry === descriptor.fragment.entryPoint) {
        failEntry = null; throw Error('injected compilation failure');
      }
      return descriptor;
    },
    queue: { writeBuffer(...args) { writes.push(args); } },
  };
  const window = { EngineCharacterShaders: { surface: 'unchanged-surface', shadow: 'unchanged-shadow' } };
  vm.runInNewContext(source, { window, Float32Array, Uint32Array,
    GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    GPUBufferUsage: { VERTEX: 1, INDEX: 2, COPY_DST: 4, UNIFORM: 8 },
    GPUTextureUsage: { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2 },
  });
  const encoder = { beginRenderPass(descriptor) {
    const render = { descriptor, vertices: [], draws: [] }; renders.push(render);
    return { setPipeline(value) { render.pipeline = value; }, setBindGroup() {},
      setViewport(...args) { render.viewport = args; }, setScissorRect() {},
      setVertexBuffer(slot, buffer) { render.vertices.push([slot, buffer]); },
      setIndexBuffer(buffer, format) { render.indices = [buffer, format]; },
      drawIndexed(count) { render.draws.push(count); }, end() {} };
  } };
  return { modules, pipelines, writes, renders, buffers,
    failNext(entry) { failEntry = entry; },
    async create(options) {
      const pass = await window.EngineCharacterPass.createWebGPUPass(device, 'rgba8unorm', options);
      pass.setTextureViews({ color: {}, normal: {}, metallic: {}, roughness: {} });
      return pass;
    },
    draw(pass, proTargets = targets, lighting = { sunDir: { x:0, y:1, z:0 } }, depth = proTargets?.characterDepthView) {
      pass.draw(encoder, {}, {}, state, { x:2, y:3, width:32, height:24 }, lighting,
        [{ opacity: 0.5 }], proTargets, depth);
    },
  };
}

test('default and explicit legacy mode compile three pipelines; Pro-only compiles one surface module/pipeline', async () => {
  for (const options of [undefined, { proOnly: false }, { proOnly: true }]) {
    const f = fixture(), pass = await f.create(options);
    await pass.uploadMesh(mesh);
    assert.deepEqual(f.modules.map(module => module.code), options?.proOnly
      ? ['unchanged-surface'] : ['unchanged-surface', 'unchanged-shadow']);
    assert.deepEqual(f.pipelines.map(pipeline => pipeline.fragment.entryPoint), options?.proOnly
      ? ['fsPro'] : ['fsMain', 'fsPro', 'fsMain']);
    const count = f.pipelines.length, moduleCount = f.modules.length;
    await pass.uploadMesh(mesh);
    assert.equal(f.pipelines.length, count);
    assert.equal(f.modules.length, moduleCount);
  }
});

test('proOnly rejects non-booleans before allocating resources', async () => {
  for (const proOnly of [null, 0, 1, '', 'true', {}, []]) {
    const f = fixture();
    await assert.rejects(f.create({ proOnly }), /proOnly must be boolean/);
    assert.equal(f.modules.length + f.buffers.length + f.pipelines.length, 0);
  }
});

test('Pro-only draw preserves three MRTs, depth, winding, four streams and indexed draw', async () => {
  const f = fixture(), pass = await f.create({ proOnly: true });
  await pass.uploadMesh(mesh);
  const pipeline = f.pipelines[0];
  assert.deepEqual(plain(pipeline.fragment.targets), [
    { format:'rgba16float' }, { format:'rgba32float' }, { format:'rgba16float' },
  ]);
  assert.deepEqual(plain(pipeline.primitive), { topology:'triangle-list', cullMode:'back', frontFace:'cw' });
  assert.deepEqual(plain(pipeline.depthStencil),
    { format:'depth32float', depthWriteEnabled:true, depthCompare:'less' });
  assert.deepEqual(plain(pipeline.vertex.buffers), [3,3,2,3].map((n, shaderLocation) => ({
    arrayStride:n*4, attributes:[{ shaderLocation, offset:0, format:`float32x${n}` }],
  })));
  assert.equal(pipeline.vertex.entryPoint, 'vsMain');
  assert.equal(pipeline.vertex.module, pipeline.fragment.module);
  const before = f.writes.length;
  f.draw(pass);
  assert.equal(f.renders.length, 1, 'no projected-shadow fallback');
  const render = f.renders[0];
  assert.equal(render.pipeline, pipeline);
  assert.deepEqual(Array.from(render.descriptor.colorAttachments, a => a.view),
    [targets.fxColorView, targets.gbufHit0View, targets.gbufHit2View]);
  assert.deepEqual(plain(render.descriptor.colorAttachments.map(({ loadOp, storeOp }) => ({ loadOp, storeOp }))),
    Array(3).fill({ loadOp:'load', storeOp:'store' }));
  assert.equal(render.descriptor.depthStencilAttachment.view, targets.characterDepthView);
  assert.deepEqual(plain(render.descriptor.depthStencilAttachment),
    { view:{}, depthClearValue:1, depthLoadOp:'clear', depthStoreOp:'discard' });
  assert.deepEqual(render.vertices.map(([slot]) => slot), [0,1,2,3]);
  assert.equal(render.indices[1], 'uint16');
  assert.deepEqual(render.draws, [3]);
  assert.equal(f.writes.length - before, 5, 'one uniform plus four unchanged vertex uploads');
});

test('selected Pro descriptor is identical with and without unused pipeline preparation',async()=>{
  const before=fixture(),after=fixture();
  const original=await before.create(),selected=await after.create({proOnly:true});
  await original.uploadMesh(mesh);await selected.uploadMesh(mesh);
  const pro=before.pipelines.find(p=>p.fragment.entryPoint==='fsPro');
  assert.deepEqual(plain(after.pipelines[0]),plain(pro));
  before.draw(original);after.draw(selected);
  assert.deepEqual(plain(after.renders[0].descriptor),plain(before.renders[0].descriptor));
});

test('Pro-only missing targets rejects drawable state before uploads, without legacy fallback', async () => {
  const f = fixture(), pass = await f.create({ proOnly:true });
  assert.doesNotThrow(() => f.draw(pass, null));
  await pass.uploadMesh(mesh);
  assert.doesNotThrow(() => f.draw(pass, null, null));
  const writes = f.writes.length, buffers = f.buffers.length;
  assert.throws(() => f.draw(pass, null, undefined, {}), /requires proTargets/);
  assert.equal(f.writes.length, writes);
  assert.equal(f.buffers.length, buffers);
  assert.equal(f.renders.length, 0);
  assert.throws(() => f.draw(pass, { ...targets, characterDepthView:null }), /own depth attachment/);
  assert.equal(f.writes.length, writes);
});

test('default legacy draw retains projected shadow and two-MRT surface', async () => {
  const f = fixture(), pass = await f.create();
  await pass.uploadMesh(mesh);
  const depth = {};
  f.draw(pass, null, undefined, depth);
  assert.equal(f.renders.length, 2);
  assert.equal(f.renders[0].pipeline, f.pipelines[2]);
  assert.equal(f.renders[0].descriptor.colorAttachments.length, 1);
  assert.equal(f.renders[1].pipeline, f.pipelines[0]);
  assert.equal(f.renders[1].descriptor.colorAttachments.length, 2);
  assert.equal(f.renders[1].descriptor.depthStencilAttachment.view, depth);
});

test('failed Pro compilation retries in both modes without recompiling ready legacy or Pro pipelines', async () => {
  for (const proOnly of [true, false]) {
    const f = fixture(), pass = await f.create({ proOnly });
    f.failNext('fsPro');
    await assert.rejects(pass.uploadMesh(mesh), /injected compilation failure/);
    assert.equal(f.writes.length, 0);
    await pass.uploadMesh(mesh);
    assert.deepEqual(f.pipelines.map(p => p.fragment.entryPoint), proOnly
      ? ['fsPro', 'fsPro'] : ['fsMain', 'fsPro', 'fsPro', 'fsMain']);
    const count = f.pipelines.length;
    await pass.uploadMesh(mesh);
    assert.equal(f.pipelines.length, count);
    f.draw(pass);
    assert.equal(f.renders[0].pipeline.fragment.entryPoint, 'fsPro');
  }
});


