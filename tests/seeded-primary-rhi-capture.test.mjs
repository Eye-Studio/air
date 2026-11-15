import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeededPrimaryRhiCapture } from '../tools/helpers/seeded-primary-rhi-capture.mjs';

function fixture() {
  const calls = [], queue = {}, pipeline = {};
  let reject = null;
  const device = { queue,
    ping() { assert.equal(this, device); return queue; },
    createShaderModule(d) { assert.equal(this, device); calls.push(d); return {}; },
    createBindGroupLayout(d) { assert.equal(this, device); calls.push(d); return {}; },
    createPipelineLayout(d) { assert.equal(this, device); calls.push(d); return {}; },
    async createComputePipelineAsync(d) { assert.equal(this, device); calls.push(d); if (reject) throw reject; return pipeline; },
    createBindGroup(d) { assert.equal(this, device); calls.push(d); return {}; },
  };
  const capture = createSeededPrimaryRhiCapture(), wrapped = capture.wrap(device);
  const scene = {}, primary = {}, sampler = {}, view = {};
  const entries = [{ binding: 0, resource: { buffer: { size: 496 }, offset: 0 } },
    { binding: 2, resource: sampler }, { binding: 3, resource: view }];
  const material = { layout: scene, entries };
  function trace(code = 'actual WGSL', groups = [scene, primary]) {
    const module = wrapped.createShaderModule({ code });
    const layout = wrapped.createPipelineLayout({ bindGroupLayouts: groups });
    return { layout, compute: { module, entryPoint: 'traceMain' } };
  }
  return { capture, wrapped, device, calls, pipeline, scene, primary, sampler, view, material, trace,
    reject(error) { reject = error; } };
}

test('pass-through preserves receivers, queue, descriptors and results', async () => {
  const f = fixture();
  assert.equal(f.capture.wrap(f.device), f.wrapped);
  assert.equal(f.wrapped.queue, f.device.queue);
  assert.equal(f.wrapped.ping(), f.device.queue);
  assert.equal(f.wrapped.ping, f.wrapped.ping);
  const d = f.trace();
  assert.equal(await f.wrapped.createComputePipelineAsync(d), f.pipeline);
  assert.equal(f.calls.at(-1), d);
  f.wrapped.createBindGroup(f.material);
  assert.equal(f.calls.at(-1), f.material);
});

test('only successful asynchronous trace pipelines are captured', async () => {
  const f = fixture(), error = new Error('driver rejection');
  f.reject(error);
  await assert.rejects(f.wrapped.createComputePipelineAsync(f.trace()), e => e === error);
  assert.throws(() => f.capture.snapshot(), /Successful traceMain/);
  f.reject(null);
  await f.wrapped.createComputePipelineAsync(f.trace());
  f.wrapped.createBindGroup(f.material);
  assert.equal(f.capture.snapshot().source, 'actual WGSL');
});

test('pending pipeline is not published and layout arrays are detached', async () => {
  const f = fixture();
  f.wrapped.createBindGroup(f.material);
  const groups = [f.scene, f.primary];
  const d = f.trace('actual WGSL', groups);
  groups[0] = {};
  const pending = f.wrapped.createComputePipelineAsync(d);
  assert.throws(() => f.capture.snapshot(), /Successful traceMain/);
  await pending;
  assert.equal(f.capture.snapshot().sceneBindGroupLayout, f.scene);
});

test('snapshot matches actual source, explicit layout identities and material resources', async () => {
  const f = fixture();
  f.wrapped.createBindGroup(f.material);
  await f.wrapped.createComputePipelineAsync(f.trace());
  const result = f.capture.snapshot();
  assert.equal(result.source, 'actual WGSL');
  assert.equal(result.sceneBindGroupLayout, f.scene);
  assert.equal(result.primaryBindGroupLayout, f.primary);
  assert.equal(result.groundSampler, f.sampler);
  assert.equal(result.groundTextureView, f.view);
  f.material.entries[0].resource.offset = 256;
  f.material.entries.pop();
  assert.deepEqual(Object.keys(result).sort(), ['source', 'sceneBindGroupLayout', 'primaryBindGroupLayout',
    'groundSampler', 'groundTextureView'].sort());
  assert.equal(f.capture.snapshot().groundTextureView, f.view);
  assert.ok(Object.isFrozen(result));
  assert.equal(Object.isFrozen(f.sampler), false);
});

test('snapshot rejects absent prerequisites and ignores nontrace pipelines', async () => {
  const f = fixture();
  await f.wrapped.createComputePipelineAsync({ compute: { entryPoint: 'other' } });
  assert.throws(() => f.capture.snapshot(), /Successful traceMain/);
  await f.wrapped.createComputePipelineAsync(f.trace());
  assert.throws(() => f.capture.snapshot(), /scene material/);
});

test('missing observed source or explicit layouts fail closed at snapshot', async () => {
  for (const missing of ['source', 'layout', 'primary']) {
    const f = fixture(), d = f.trace();
    if (missing === 'source') d.compute.module = {};
    if (missing === 'layout') d.layout = 'auto';
    if (missing === 'primary') d.layout = f.wrapped.createPipelineLayout({ bindGroupLayouts: [f.scene] });
    await f.wrapped.createComputePipelineAsync(d);
    assert.throws(() => f.capture.snapshot(), /source|explicit/);
  }
});

test('equivalent traces accepted, incompatible second trace never overwrites', async () => {
  for (const changed of ['source', 'layout']) {
    const f = fixture();
    f.wrapped.createBindGroup(f.material);
    await f.wrapped.createComputePipelineAsync(f.trace());
    await f.wrapped.createComputePipelineAsync(f.trace());
    const before = f.capture.snapshot();
    await f.wrapped.createComputePipelineAsync(changed === 'source' ? f.trace('different') : f.trace('actual WGSL', [f.scene, {}]));
    assert.throws(() => f.capture.snapshot(), /incompatible second trace/);
    assert.equal(before.source, 'actual WGSL');
  }
});

test('pipeline cache duplicate compatible layouts match the original scene material',async()=>{
  const f=fixture(),descriptor={entries:[{binding:0,visibility:4,buffer:{type:'uniform'}},{binding:2,visibility:4,sampler:{}}]};
  const scene=f.wrapped.createBindGroupLayout({...descriptor,label:'scene'});
  const cached=f.wrapped.createBindGroupLayout({entries:[...descriptor.entries].reverse(),label:'cached'});
  f.wrapped.createBindGroup({...f.material,layout:scene});
  await f.wrapped.createComputePipelineAsync(f.trace('actual WGSL',[cached,f.primary]));
  assert.equal(f.capture.snapshot().groundTextureView,f.view);
  assert.equal(f.capture.snapshot().sceneBindGroupLayout,cached);
  const wrong=f.wrapped.createBindGroupLayout({entries:[{binding:0,visibility:2,buffer:{type:'uniform'}}]});
  await f.wrapped.createComputePipelineAsync(f.trace('actual WGSL',[wrong,f.primary]));
  assert.throws(()=>f.capture.snapshot(),/incompatible second trace/);
});

test('material matching requires scene layout, 496-byte uniform and sampler/texture entries', async () => {
  const f = fixture();
  await f.wrapped.createComputePipelineAsync(f.trace());
  for (const descriptor of [
    { ...f.material, layout: {} },
    { ...f.material, entries: f.material.entries.slice(0, 2) },
    { ...f.material, entries: [{ binding: 0, resource: { buffer: { size: 512 } } }, ...f.material.entries.slice(1)] },
    { ...f.material, entries: [f.material.entries[0], { binding: 2, resource: { buffer: {} } }, f.material.entries[2]] },
  ]) {
    f.wrapped.createBindGroup(descriptor);
    assert.throws(() => f.capture.snapshot(), /scene material/);
  }
  f.wrapped.createBindGroup(f.material);
  assert.equal(f.capture.snapshot().groundSampler, f.sampler);
});
