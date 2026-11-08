import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createWebGPUOpticalView } from '../rhi/webgpu-optical-view.mjs';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

globalThis.GPUBufferUsage = { UNIFORM: 1, STORAGE: 2, COPY_DST: 4 };
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, STORAGE_BINDING: 2, COPY_SRC: 4, COPY_DST: 8 };
globalThis.GPUShaderStage = { COMPUTE: 4 };
const root = (await loadRayTransport('glass')).window;
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
  cloudTransport: false, primarySkyDeferred: false, lineLighting: true };
function fake() {
  const calls = [], resources = [], passes = [];
  const own = d => { const r = { ...d, destroy() { this.destroyed = true; },
    createView() { return { texture: this }; } }; resources.push(r); return r; };
  const device = { limits: { maxTextureDimension2D: 16384, minStorageBufferOffsetAlignment: 256,
    maxStorageBufferBindingSize: 128 * 1024 ** 2, maxBufferSize: 2 ** 30 },
    queue: { writeBuffer() { calls.push('write'); }, writeTexture() { calls.push('write'); },
      onSubmittedWorkDone: async () => {} },
    createBuffer: d => own(d), createTexture: d => own({ ...d, width: d.size[0], height: d.size[1] }),
    createBindGroupLayout: d => d, createPipelineLayout: d => d, createBindGroup: d => d,
    createShaderModule(d) { calls.push('module'); return { ...d, getCompilationInfo: async () => ({ messages: [] }) }; },
    createComputePipelineAsync: async d => d,
  };
  const encoder = { beginComputePass() { const pass = { setPipeline(p) { this.pipeline = p; }, setBindGroup() {},
    dispatchWorkgroups() {}, end() { this.ended = true; } }; passes.push(pass); return pass; } };
  const target = () => ({ width: 17, height: 9, format: 'rgba16float', usage: 3, createView() { return {}; } });
  const input = () => ({ encoder, sceneGroup: {}, scene: target(), focus: target(), eyeOffsetX: 0,
    postDof: false, postTemporal: false, lateRaster: false,
    frame: { generation: 1, viewId: 'mono', sceneEpoch: 1, opticsEpoch: 1, transportEpoch: 1, originEpoch: 1 },
    sequence: { sampleIndex: 0, count: 4, seed: 1 },
    previousGeometryBuffer: { size: 64, usage: 2 }, guidePolicyBuffer: { size: 16, usage: 1 },
    reactivePlan: { frameBytes: new Uint8Array(new Uint32Array([0, 0, 17, 9, 0, 0, 1, 6]).buffer),
      tileBytes: new Uint32Array(6) } });
  return { device, calls, resources, passes, input };
}
const make = (f, extra = {}) => createWebGPUOpticalView({ root, device: f.device, sceneLayout: {}, params,
  features: { reflections: false, glossy: false }, width: 17, height: 9, capacity: [16, 8], ...extra });

test('production registry adapter stays lazy, scopes factories and presents in the same graph encoder', async () => {
  const f = fake(), view = make(f), factory = root.EngineShaderChunks.webgpuRay.createRayCharacterWGSL;
  assert.equal(await view.prepare(), false); assert.deepEqual(f.calls, []); assert.equal(f.resources.length, 0);
  assert.equal(await view.prepare({ enabled: true }), true);
  const input = f.input(), ticket = view.encode(input);
  assert.equal(f.passes.at(-1).pipeline.compute.module.label, 'optical-presentation');
  assert.ok(f.passes.every(p => p.ended));
  assert.equal(root.EngineShaderChunks.webgpuRay.createRayCharacterWGSL, factory);
  await ticket.afterSubmit(Promise.resolve(null)); await view.dispose();
  assert.ok(f.resources.every(r => r.destroyed));
});

test('unsupported composition rejects before graph mutation; target failures abandon graph ticket', async () => {
  const f = fake(), view = make(f); await view.prepare({ enabled: true });
  const input = f.input(); input.postDof = true; const before = f.calls.length;
  assert.throws(() => view.encode(input), /ownership/); assert.equal(f.calls.length, before); assert.equal(f.passes.length, 0);
  input.postDof = false; input.scene = input.focus;
  assert.throws(() => view.encode(input), /alias/);
  assert.equal(view.getStatus().graph.encoded, false); assert.equal(view.getStatus().ready, false);
  await view.dispose(); assert.ok(f.resources.every(r => r.destroyed));
});

test('dispose before preparation runs cannot publish or allocate', async () => {
  const f = fake(), view = make(f), pending = view.prepare({ enabled: true });
  await view.dispose(); assert.equal(await pending, false); assert.deepEqual(f.calls, []);
  assert.equal(f.resources.length, 0); assert.throws(() => view.prepare({ enabled: true }), /unavailable/);
});

const bankSource = await readFile(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
const bankMethod = bankSource.slice(bankSource.indexOf('createOpticalViewResources(options) {'), bankSource.indexOf('admitDofCompile(work) {'));
function bankFactory(extra = {}) {
  let captured, admissions = 0;
  const context = { worldGeometry: false, primaryWater: false, primaryTransmission: false,
    cloudTransport: false, proPrimarySkyMiss: false, compilationStopped: false, signal: null,
    lineLighting: true, maxSpheres: 32, device: {}, sceneBindGroupLayout: {},
    foregroundScope: work => work(), compilerAdmission: { enqueue(work, policy) {
      assert.equal(policy.isBackground(), false); admissions++; return work();
    } }, window: { EngineOpticalView: { create(value) { captured = value; return value; } } }, ...extra };
  const bank = vm.runInNewContext(`({${bankMethod}})`, context);
  return { bank, context, captured: () => captured, admissions: () => admissions };
}
test('production bank adapter borrows actual scene layout and foreground compiler without default activation', async () => {
  const f = bankFactory(), features = { reflections: true, glossy: true };
  const value = f.bank.createOpticalViewResources({ width: 32, height: 16, maxBytes: 1024, features });
  assert.equal(value.sceneLayout, f.context.sceneBindGroupLayout); assert.equal(value.device, f.context.device);
  assert.equal(value.root, f.context.window); assert.equal(value.features, features);
  assert.equal(value.params.lineLighting, true); assert.equal(value.params.worldGeometry, false);
  assert.equal(f.admissions(), 0); assert.equal(await value.admitCompile(() => 7), 7); assert.equal(f.admissions(), 1);
});
test('production bank refuses unsupported scenes and stopped compiler before constructing an optical view', () => {
  for (const key of ['worldGeometry', 'primaryWater', 'primaryTransmission', 'cloudTransport', 'proPrimarySkyMiss', 'compilationStopped']) {
    const f = bankFactory({ [key]: true }); assert.throws(() => f.bank.createOpticalViewResources({}), /dry Lab|disposed/);
    assert.equal(f.captured(), undefined);
  }
});
