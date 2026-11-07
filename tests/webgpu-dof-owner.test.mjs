import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebGPUDofOwner } from '../rhi/webgpu-dof-owner.mjs';

globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, STORAGE_BINDING: 2 };
globalThis.GPUBufferUsage = { UNIFORM: 4, COPY_DST: 8 };
globalThis.GPUShaderStage = { COMPUTE: 4 };
const tick = () => new Promise(resolve => setImmediate(resolve));
function fake() {
  const calls = [], resources = [], fences = [], writes = [];
  let serial = 0, failTexture = -1;
  const resource = descriptor => {
    const r = { ...descriptor, id: ++serial, destroyed: 0, destroy() { this.destroyed++; },
      createView(options) { return { resource: this, options }; } };
    resources.push(r); return r;
  };
  const device = {
    limits: { maxTextureDimension2D: 4096 },
    queue: {
      submit() { calls.push('submit'); },
      writeBuffer(buffer, offset, bytes) { const data = Uint8Array.from(bytes); writes.push({ buffer, offset, data }); },
      onSubmittedWorkDone() { calls.push('fence'); return new Promise(resolve => fences.push(resolve)); },
    },
    createShaderModule() { calls.push('module'); return { getCompilationInfo: async () => ({ messages: [] }) }; },
    createBindGroupLayout(d) { calls.push('layout'); return d; },
    createPipelineLayout(d) { return d; },
    async createComputePipelineAsync(d) { calls.push('pipeline'); return { descriptor: d, getBindGroupLayout: () => ({}) }; },
    createSampler(d) { calls.push('sampler'); return d; },
    createTexture(d) {
      calls.push('texture');
      if (calls.filter(c => c === 'texture').length === failTexture) throw Error('allocation failure');
      return resource({ ...d, width: d.size[0], height: d.size[1] });
    },
    createBuffer(d) { calls.push('buffer'); return resource(d); },
    createBindGroup(d) { calls.push('group'); return d; },
  };
  const encoder = () => {
    const passes = [];
    return { passes, beginComputePass(d) {
      const p = { label: d.label, setPipeline(v) { this.pipeline = v; }, setBindGroup(_, v) { this.group = v; },
        dispatchWorkgroups(x, y) { this.size = [x, y]; }, end() { this.ended = true; } };
      passes.push(p); return p;
    } };
  };
  const external = () => ({
    depth: resource({ width: 10, height: 3, format: 'rgba32float', usage: 3 }),
    color: resource({ width: 10, height: 3, format: 'rgba16float', usage: 1 }),
    target: resource({ width: 10, height: 3, format: 'rgba16float', usage: 2 }),
  });
  return { device, calls, resources, fences, writes, encoder, external, failAt: n => { failTexture = n; },
    resolve: async () => { fences.splice(0).forEach(f => f()); await tick(); } };
}
const factories = Object.fromEntries(['prefilter', 'reduce', 'gather', 'composite'].map(id => [id, () => id]));
const optics = { apertureDiameter: .4, focusDistance: 2, fovScale: 1, mode: 3 };
const reactiveFactories = { ...factories, ...Object.fromEntries(['reactiveSeed', 'reactiveHorizontal', 'reactiveVertical'].map(id => [id, () => id])) };

test('split owner uses dense quarter dispatch, isolated stages and complete texture budgets', async () => {
  const f = fake();
  assert.throws(() => createWebGPUDofOwner({ device: f.device, split: true }), /requires coherent/);
  const owner = createWebGPUDofOwner({ device: f.device, coherent: true, split: true,
    shaderFactories: { ...factories, coarseGather: () => 'coarse', reconstruct: () => 'reconstruct' } });
  assert.equal(await owner.prepare(), false); assert.deepEqual(f.calls, []);
  await owner.prepare({ enabled: true });
  assert.deepEqual(owner.getStatus().stages.map(s => s.id), ['prefilter', 'reduce', 'gather', 'coarseGather', 'reconstruct', 'composite']);
  const textures = f.external(), encoder = f.encoder(); owner.beginFrame();
  owner.encodeView({ enabled: true, key: 'odd-eye', encoder, ...textures, ...optics, inputRect: [5, 0, 5, 3] });
  const passes = encoder.passes, gather = passes.find(p => p.label === 'dof-gather'), coarse = passes.find(p => p.label === 'dof-coarseGather');
  const reconstruct = passes.find(p => p.label === 'dof-reconstruct');
  assert.equal(gather.group.entries.length, 7); assert.equal(coarse.group.entries.length, 7);
  assert.equal(reconstruct.group.entries.length, 8);
  const coarseTexture = coarse.group.entries[5].resource.resource;
  assert.deepEqual([coarseTexture.width, coarseTexture.height], [2, 1]);
  assert.equal(coarse.group.entries[0].resource.buffer.size, 48);
  assert.equal(reconstruct.group.entries[3].resource.resource, coarseTexture);
  assert.ok(passes.indexOf(coarse) > passes.indexOf(gather) && passes.indexOf(reconstruct) > passes.indexOf(coarse));
  const allocated = f.resources.filter(r => !Object.values(textures).includes(r));
  const expected = allocated.reduce((sum, r) => {
    if (!r.format) return sum + r.size;
    let area = 0; for (let l = 0; l < r.mipLevelCount; l++) area += Math.max(1, r.width >> l) * Math.max(1, r.height >> l);
    return sum + area * (r.format === 'rgba32float' ? 16 : 8);
  }, 0);
  assert.equal(owner.getStatus().retainedBytes, expected);
  owner.discardFrame(); const disposal = owner.dispose(); await f.resolve(); await disposal;
  assert.equal(owner.getStatus().retainedBytes, 0);
});

test('coherent owner borrows full HDR and Frame48, budgets float32 packed radii', async () => {
  const f = fake(), owner = createWebGPUDofOwner({ device: f.device, shaderFactories: factories, coherent: true });
  await owner.prepare({ enabled: true });
  const textures = f.external(), encoder = f.encoder(); owner.beginFrame();
  owner.encodeView({ enabled: true, key: 0, encoder, ...textures, ...optics, inputRect: [5, 0, 5, 3] });
  const gather = encoder.passes.find(p => p.label === 'dof-gather');
  assert.equal(gather.group.entries.length, 5);
  assert.equal(gather.group.entries[0].resource.buffer.size, 48);
  assert.equal(gather.group.entries[1].resource.resource, textures.color);
  assert.equal(gather.group.entries[2].resource.resource.format, 'rgba32float');
  const layouts = encoder.passes.filter(p => ['dof-prefilter', 'dof-reduce', 'dof-gather'].includes(p.label));
  assert.ok(layouts.every(p => p.pipeline.descriptor.layout !== 'auto'));
  const allocated = f.resources.filter(r => !Object.values(textures).includes(r));
  const expected = allocated.reduce((sum, r) => {
    if (r.format) { let n = 0; for (let i = 0; i < r.mipLevelCount; i++) n += Math.max(1, r.width >> i) * Math.max(1, r.height >> i); return sum + n * (r.format === 'rgba32float' ? 16 : 8); }
    return sum + r.size;
  }, 0);
  assert.equal(owner.getStatus().retainedBytes, expected);
  owner.discardFrame(); const disposing = owner.dispose(); await f.resolve(); await disposing;
  assert.equal(owner.getStatus().retainedBytes, 0);
});

test('reactive masks are per-view, budgeted, submitted before borrowing and retired with full-size changes', async () => {
  const f = fake(), owner = createWebGPUDofOwner({ device: f.device, shaderFactories: reactiveFactories, reactive: true });
  const textures = f.external();
  textures.material = { width: 10, height: 3, format: 'rgba16float', usage: 1, createView: () => ({}) };
  textures.motion = { ...textures.material };
  assert.equal(await owner.prepare(), false); assert.deepEqual(f.calls, []);
  await owner.prepare({ enabled: true }); assert.equal(f.calls.filter(c => c === 'pipeline').length, 7);
  owner.beginFrame(); assert.throws(() => owner.getReactiveMaskView('left'), /encoded current view/);
  const encoder = f.encoder();
  for (const [key, x] of [['left', 0], ['right', 5]]) {
    owner.encodeView({ enabled: true, key, encoder, ...textures, ...optics, inputRect: [x, 0, 5, 3] });
  }
  const left = owner.getReactiveMaskView('left'), right = owner.getReactiveMaskView('right');
  assert.notEqual(left, right); assert.equal(left.resource.format, 'rgba8unorm');
  assert.deepEqual([left.resource.width, left.resource.height], [5, 3]);
  assert.deepEqual(encoder.passes.slice(4, 7).map(p => p.size), [[1, 1], [1, 3], [5, 1]]);
  const packets = f.writes.filter(w => w.data.length === 32).map(w => [...new Uint32Array(w.data.buffer)]);
  assert.deepEqual(packets.map(p => p.slice(0, 4)), [[0, 0, 5, 3], [5, 0, 5, 3]]);
  f.device.queue.submit(); owner.afterSubmit(); assert.throws(() => owner.getReactiveMaskView('left'), /encoded current view/);
  owner.beginFrame(); owner.encodeView({ enabled: true, key: 'left', encoder: f.encoder(), ...textures, ...optics, inputRect: [0, 0, 6, 3] });
  assert.notEqual(owner.getReactiveMaskView('left'), left, '5->6 full pixels must replace masks although ceil-half width is unchanged');
  assert.equal(left.resource.destroyed, 0); owner.afterSubmit(); await f.resolve(); assert.equal(left.resource.destroyed, 1);
  const stop = owner.dispose(); await f.resolve(); await stop; assert.equal(owner.getStatus().retainedBytes, 0);
});

test('reactive inputs cannot alias output HDR and missing inputs allocate nothing', async () => {
  const f = fake(), owner = createWebGPUDofOwner({ device: f.device, shaderFactories: reactiveFactories, reactive: true }), textures = f.external();
  await owner.prepare({ enabled: true }); const before = f.resources.length; owner.beginFrame();
  assert.throws(() => owner.encodeView({ enabled: true, key: 0, encoder: f.encoder(), ...textures, ...optics, inputRect: [0, 0, 5, 3] }), /reactive input/);
  assert.throws(() => owner.encodeView({ enabled: true, key: 0, encoder: f.encoder(), ...textures, material: { ...textures.color }, motion: textures.color,
    ...optics, inputRect: [0, 0, 5, 3] }), /reactive input/);
  assert.equal(f.resources.length, before); owner.discardFrame(); await owner.dispose();
});

test('queued optional compilation checks Off again after admission without starting a GPU job', async () => {
  const f = fake(); let release;
  const owner = createWebGPUDofOwner({ device: f.device, shaderFactories: reactiveFactories, reactive: true,
    admitCompile: work => new Promise(resolve => { release = async () => resolve(await work()); }) });
  const preparation = owner.prepare({ enabled: true }); await tick(); await owner.prepare({ enabled: false });
  await release(); assert.equal(await preparation, false); assert.deepEqual(f.calls, []); await owner.dispose();
});

test('Off and unprepared frames allocate, compile, dispatch and fence nothing', async () => {
  const f = fake(), owner = createWebGPUDofOwner({ device: f.device });
  assert.equal(await owner.prepare(), false);
  owner.beginFrame(); assert.equal(owner.encodeView(), false); owner.afterSubmit();
  owner.beginFrame(); assert.equal(owner.encodeView({ enabled: true }), false); owner.discardFrame();
  await owner.dispose(); assert.deepEqual(f.calls, []);
  assert.equal(owner.getStatus().retainedBytes, 0); assert.equal(owner.getStatus().closed, true);
});

test('preparation coalesces, steady views reuse GPU objects, and odd eyes own distinct snapshots', async () => {
  const f = fake(), owner = createWebGPUDofOwner({ device: f.device, shaderFactories: factories }), textures = f.external();
  const external = [...f.resources];
  const a = owner.prepare({ enabled: true }), b = owner.prepare({ enabled: true });
  assert.equal(a, b); assert.equal(await a, true); assert.equal(f.resources.length, 3);
  for (let frame = 0; frame < 2; frame++) {
    const before = f.calls.length, encoder = f.encoder(); owner.beginFrame();
    for (const [key, x] of [['left', 0], ['right', 5]]) assert.equal(owner.encodeView({ enabled: true, key, encoder, ...textures, ...optics, inputRect: [x, 0, 5, 3] }), true);
    assert.equal(encoder.passes.length, 8); assert.ok(encoder.passes.every(p => p.ended));
    const left = encoder.passes[0].group.entries[0].resource.buffer, right = encoder.passes[4].group.entries[0].resource.buffer;
    assert.notEqual(left, right);
    const snapshots = f.writes.slice(-4).filter(w => w.data.length === 48).map(w => [...new Uint32Array(w.data.buffer, 0, 4)]);
    assert.deepEqual(snapshots, [[0, 0, 5, 3], [5, 0, 5, 3]]);
    f.device.queue.submit(); owner.afterSubmit();
    if (frame) assert.ok(!f.calls.slice(before).some(c => ['texture', 'buffer', 'group', 'module', 'pipeline'].includes(c)));
  }
  assert.equal(f.calls.filter(c => c === 'module').length, 4);
  assert.equal(f.calls.filter(c => c === 'fence').length, 0);
  const disposal = owner.dispose(); assert.ok(f.resources.slice(3).every(r => !r.destroyed));
  await f.resolve(); await disposal;
  assert.ok(f.resources.slice(3).every(r => r.destroyed === 1)); assert.ok(external.every(r => r.destroyed === 0));
});

test('resize and disappearing views retire only after the submitted-work fence', async () => {
  const f = fake(), owner = createWebGPUDofOwner({ device: f.device, shaderFactories: factories }), textures = f.external();
  await owner.prepare({ enabled: true });
  owner.beginFrame(); owner.encodeView({ enabled: true, key: 'eye', encoder: f.encoder(), ...textures, ...optics, inputRect: [0, 0, 5, 3] });
  f.device.queue.submit(); owner.afterSubmit();
  const old = f.resources.slice(3);
  owner.beginFrame(); owner.encodeView({ enabled: true, key: 'eye', encoder: f.encoder(), ...textures, ...optics, inputRect: [0, 0, 4, 3] });
  assert.ok(old.every(r => !r.destroyed)); assert.equal(f.fences.length, 0);
  f.device.queue.submit(); owner.afterSubmit(); assert.equal(f.fences.length, 1); assert.ok(old.every(r => !r.destroyed));
  await f.resolve(); assert.ok(old.every(r => r.destroyed === 1));
  owner.beginFrame(); owner.encodeView({ enabled: false }); owner.discardFrame();
  assert.equal(owner.getStatus().views, 0); assert.ok(owner.getStatus().retainedBytes > 0);
  await f.resolve(); assert.equal(owner.getStatus().retainedBytes, 0); await owner.dispose();
});

test('aliases, duplicate views, missing frame boundaries and budgets fail before unsafe work', async () => {
  const f = fake(), owner = createWebGPUDofOwner({ device: f.device, shaderFactories: factories }), textures = f.external();
  await owner.prepare({ enabled: true });
  assert.throws(() => owner.encodeView({ enabled: true }), /frame not open/);
  owner.beginFrame(); assert.throws(() => owner.beginFrame(), /already open/);
  const args = { enabled: true, key: 'eye', encoder: f.encoder(), ...textures, ...optics, inputRect: [0, 0, 5, 3] };
  assert.throws(() => owner.encodeView({ ...args, target: textures.color }), /aliased/);
  owner.encodeView(args); const writes = f.writes.length;
  assert.throws(() => owner.encodeView(args), /twice/); assert.equal(f.writes.length, writes);
  assert.throws(() => owner.dispose(), /Submit or discard/);
  owner.discardFrame(); const disposal = owner.dispose(); await f.resolve(); await disposal;
  const tiny = createWebGPUDofOwner({ device: f.device, shaderFactories: factories, maxTotalBytes: 1 });
  await tiny.prepare({ enabled: true }); tiny.beginFrame(); const count = f.resources.length;
  assert.throws(() => tiny.encodeView(args), /budget/); assert.equal(f.resources.length, count);
  tiny.discardFrame(); await tiny.dispose();
});

test('partial allocations clean up and cancelled preparation never publishes late pipelines', async () => {
  const f = fake(), owner = createWebGPUDofOwner({ device: f.device, shaderFactories: factories }), textures = f.external();
  await owner.prepare({ enabled: true }); f.failAt(4); owner.beginFrame();
  assert.throws(() => owner.encodeView({ enabled: true, key: 0, encoder: f.encoder(), ...textures, ...optics, inputRect: [0, 0, 5, 3] }), /allocation failure/);
  assert.ok(f.resources.slice(3).every(r => r.destroyed === 1)); owner.discardFrame(); await owner.dispose();
  const g = fake(); let resolve;
  g.device.createShaderModule = () => ({ getCompilationInfo: () => new Promise(r => { resolve = r; }) });
  const cancelled = createWebGPUDofOwner({ device: g.device, shaderFactories: factories });
  const compile = cancelled.prepare({ enabled: true }), cleanup = cancelled.dispose();
  resolve({ messages: [] }); assert.equal(await compile, false); await cleanup;
  assert.equal(cancelled.getStatus().ready, false); assert.equal(cancelled.getStatus().stages[0].state, 'cancelled');
  assert.ok(!g.calls.includes('pipeline')); assert.equal(g.resources.length, 0);
});

test('failed fences quarantine resources until device loss, while cleanup errors remain observable', async () => {
  for (const throws of [false, true]) {
    const f = fake(); let lose;
    f.device.lost = new Promise(resolve => { lose = resolve; });
    f.device.queue.onSubmittedWorkDone = () => { if (throws) throw Error('fence failure'); return Promise.reject(Error('fence failure')); };
    const owner = createWebGPUDofOwner({ device: f.device, shaderFactories: factories }), textures = f.external();
    await owner.prepare({ enabled: true }); owner.beginFrame();
    owner.encodeView({ enabled: true, key: 0, encoder: f.encoder(), ...textures, ...optics, inputRect: [0, 0, 5, 3] });
    f.device.queue.submit(); owner.afterSubmit();
    await assert.rejects(owner.dispose(), /fence failure/);
    assert.ok(f.resources.slice(3).every(r => !r.destroyed)); assert.ok(owner.getStatus().retainedBytes > 0);
    lose({ reason: 'destroyed' }); await tick();
    assert.ok(f.resources.slice(3).every(r => r.destroyed === 1)); assert.equal(owner.getStatus().retainedBytes, 0);
  }
});

test('mid-encode failure can be discarded and recovered; submitted uniforms reflect new optics', async () => {
  const f = fake(), owner = createWebGPUDofOwner({ device: f.device, shaderFactories: factories }), textures = f.external();
  await owner.prepare({ enabled: true });
  const bad = f.encoder(), begin = bad.beginComputePass;
  bad.beginComputePass = d => { const pass = begin(d); if (d.label === 'dof-gather') pass.dispatchWorkgroups = () => { throw Error('dispatch failure'); }; return pass; };
  owner.beginFrame();
  assert.throws(() => owner.encodeView({ enabled: true, key: 0, encoder: bad, ...textures, ...optics, inputRect: [0, 0, 5, 3] }), /dispatch failure/);
  assert.ok(bad.passes.every(p => p.ended)); owner.discardFrame();
  owner.beginFrame();
  assert.equal(owner.encodeView({ enabled: true, key: 0, encoder: f.encoder(), ...textures, ...optics,
    seed: 77, focusDistance: 4, inputRect: [0, 0, 5, 3] }), true);
  const packet = f.writes.at(-2).data, gather = f.writes.at(-1).data;
  assert.equal(new Float32Array(packet.buffer, 32, 4)[1], 4);
  assert.equal(new Uint32Array(gather.buffer)[3], 77);
  f.device.queue.submit(); owner.afterSubmit(); const disposal = owner.dispose(); await f.resolve(); await disposal;
});

test('device loss still permits discarding an open frame and disposing its resources', async () => {
  const f = fake(); let lose;
  f.device.lost = new Promise(resolve => { lose = resolve; });
  const owner = createWebGPUDofOwner({ device: f.device, shaderFactories: factories }), textures = f.external();
  await owner.prepare({ enabled: true }); owner.beginFrame();
  owner.encodeView({ enabled: true, key: 0, encoder: f.encoder(), ...textures, ...optics, inputRect: [0, 0, 5, 3] });
  lose({ reason: 'destroyed' }); await tick();
  assert.equal(owner.getStatus().deviceLost, true); assert.equal(owner.getStatus().ready, false);
  owner.discardFrame(); await owner.dispose();
  assert.ok(f.resources.slice(3).every(r => r.destroyed === 1)); assert.equal(owner.getStatus().retainedBytes, 0);
});

test('turning Off during compilation stops later stages and reuses completed work on re-entry', async () => {
  const f = fake(); let complete;
  const original = f.device.createComputePipelineAsync;
  f.device.createComputePipelineAsync = d => new Promise(resolve => { complete = () => resolve({ descriptor: d, getBindGroupLayout: () => ({}) }); });
  const owner = createWebGPUDofOwner({ device: f.device, shaderFactories: factories });
  const compile = owner.prepare({ enabled: true }); await tick();
  assert.equal(await owner.prepare({ enabled: false }), false); complete();
  assert.equal(await compile, false); assert.equal(owner.getStatus().ready, false);
  assert.equal(f.calls.filter(c => c === 'module').length, 1); assert.equal(f.resources.length, 0);
  f.device.createComputePipelineAsync = original;
  assert.equal(await owner.prepare({ enabled: true }), true);
  assert.equal(f.calls.filter(c => c === 'module').length, 4); // Completed first stage was not recompiled.
  assert.ok(owner.getStatus().stages.every(s => s.state === 'ready' && s.milliseconds >= 0));
  await owner.dispose();
});
