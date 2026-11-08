import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createOpticalReactiveSupport } from '../shaders/webgpu/optical-reactive-support.mjs';
import { createOpticalReactiveStepSupport } from '../shaders/webgpu/optical-reactive-steps.mjs';
import { prepareOpticalReactivePipelines, encodeOpticalReactiveSupport } from '../rhi/webgpu-optical-reactive.mjs';
import { planOpticalDilation } from '../engine/render/optical-dilation-plan.mjs';

globalThis.GPUShaderStage = { COMPUTE: 4 };
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, STORAGE_BINDING: 2 };
globalThis.GPUBufferUsage = { UNIFORM: 1, STORAGE: 2 };
const h = await loadRayTransport('glass');
function fake() {
  const calls = [], passes = [];
  const device = {
    createShaderModule(d) { calls.push('module'); return { ...d, getCompilationInfo: async () => ({ messages: [] }) }; },
    createBindGroupLayout(d) { return d; }, createPipelineLayout(d) { return d; },
    async createComputePipelineAsync(d) { calls.push('pipeline'); return d; },
    createBindGroup(d) { calls.push('group'); return d; },
    createBuffer() { throw Error('No RHI buffer allocation'); }, createTexture() { throw Error('No RHI texture allocation'); },
    queue: { writeBuffer() { throw Error('No RHI upload'); }, writeTexture() { throw Error('No RHI upload'); } },
  };
  const encoder = { beginComputePass() {
    const p = { setPipeline(v) { this.pipeline = v; }, setBindGroup(i, v) { assert.equal(i, 0); this.group = v; },
      dispatchWorkgroups(...v) { this.dispatch = v; }, end() { this.ended = true; } }; passes.push(p); return p;
  } };
  return { device, encoder, calls, passes };
}
const texture = (format, width, height) => ({ format, width, height, usage: 3, createView() { return { texture: this }; } });
const buffer = (size = 32, usage = 1) => ({ size, usage });
function args(f, bank, { width = 17, height = 9, rx = 5, ry = 4, flags = 16 } = {}) {
  const steps = flags & 1 ? [] : planOpticalDilation({ width, height, radiusX: rx, radiusY: ry });
  const words = Math.ceil(width / 8) * Math.ceil(height / 8);
  return { ...f, bank, plan: { frameBytes: new Uint8Array(new Uint32Array([0, 0, width, height, rx, ry, flags, words]).buffer) },
    inputs: Object.fromEntries([['guide', 'rgba32float'], ['material', 'rgba16float'], ['motion', 'rgba16float'],
      ['normal', 'rgba16float'], ['previousGuide', 'rgba32float'], ['previousNormal', 'rgba16float']]
      .map(([key, format]) => [key, texture(format, width, height)])),
    masks: [0, 1, 2].map(() => texture('rgba8unorm', width, height)), frameBuffer: buffer(), tileBuffer: buffer(words * 4, 2),
    stepBuffers: steps.map(([dx, dy]) => ({ ...buffer(), packet: new Uint32Array([0, 0, width, height, dx, dy, flags, words]) })) };
}
const binding = (p, n) => p.group.entries.find(e => e.binding === n)?.resource;
const ready = f => prepareOpticalReactivePipelines({ device: f.device, h, dilation: 'steps' });

test('canonical seed is byte-identical; step has exactly three taps and no 384 physical-range clamp', () => {
  const source = createOpticalReactiveStepSupport({ h });
  assert.equal(source.seed, createOpticalReactiveSupport({ h }).seed);
  assert.deepEqual(source.entries, { seed: 'opticalReactiveSeedMain', step: 'opticalReactiveStepMain', finish: 'opticalReactiveFinishMain' });
  assert.equal((source.step.match(/textureLoad\(maskIn/g) ?? []).length, 3);
  assert.match(source.step, /clamp\(p-offset,vec2i\(0\),hi\)/); assert.match(source.step, /clamp\(p\+offset,vec2i\(0\),hi\)/);
  assert.match(source.step, /textureLoad\(maskIn,p,0\)/); assert.match(source.step, /delta=frame.params.xy/);
  assert.match(source.step, /delta<vec2u\(16384u\)/);
  assert.doesNotMatch(source.step, /\b384u?\b|workgroupBarrier|for\(|opticalTransportTiles/);
  assert.equal((source.finish.match(/opticalTransportTiles\[/g) ?? []).length, 1);
  assert.equal((source.finish.match(/textureLoad\(maskIn/g) ?? []).length, 1);
  assert.match(source.finish, /frame.params.w==words&&arrayLength\(&opticalTransportTiles\)>=words/);
  assert.doesNotMatch(source.finish, /for\(|clamp\(|offset/);
});

test('steps layouts keep six seed inputs and only finish binds the transport tile union', async () => {
  const f = fake(), bank = await ready(f);
  assert.equal(bank.dilation, 'steps'); assert.deepEqual(Object.keys(bank), ['dilation', 'seed', 'step', 'finish']); assert.ok(Object.isFrozen(bank));
  assert.deepEqual(bank.seed.layout.entries.map(e => e.binding), [0, 1, 2, 3, 4, 5, 6, 7]);
  for (const e of bank.seed.layout.entries.slice(1, 7)) assert.equal(e.texture.sampleType, 'unfilterable-float');
  assert.equal(bank.seed.layout.entries[7].storageTexture.format, 'rgba8unorm');
  assert.deepEqual(bank.step.layout.entries.map(e => e.binding), [0, 1, 2]);
  assert.deepEqual(bank.finish.layout.entries.map(e => e.binding), [0, 1, 2, 3]);
  assert.equal(bank.finish.layout.entries[3].buffer.type, 'read-only-storage');
});

test('exact planned steps select distinct immutable packets and ping-pong masks before one final OR', async () => {
  for (const shape of [{}, { width: 960, height: 544, rx: 532, ry: 532 }, { width: 1, height: 9, rx: 0, ry: 8 }]) {
    const f = fake(), bank = await ready(f), o = args(f, bank, shape), words = new Uint32Array(o.plan.frameBytes.buffer);
    const [w, ht, rx, ry] = [words[2], words[3], words[4], words[5]];
    const steps = planOpticalDilation({ width: w, height: ht, radiusX: rx, radiusY: ry });
    const original = o.stepBuffers.map(b => b.packet.slice()), frame = o.plan.frameBytes.slice();
    const result = encodeOpticalReactiveSupport(o);
    assert.equal(f.passes.length, steps.length + 2); assert.equal(f.passes[0].pipeline, bank.seed.pipeline);
    assert.equal(binding(f.passes[0], 7).texture, o.masks[0]);
    let current = o.masks[0];
    for (let i = 0; i < steps.length; i++) {
      const pass = f.passes[i + 1], next = o.masks[1 + i % 2];
      assert.equal(pass.pipeline, bank.step.pipeline); assert.equal(binding(pass, 0).buffer, o.stepBuffers[i]);
      assert.equal(binding(pass, 1).texture, current); assert.equal(binding(pass, 2).texture, next);
      assert.notEqual(current, next); assert.equal(binding(pass, 3), undefined);
      assert.deepEqual([...o.stepBuffers[i].packet].slice(4, 6), steps[i]); current = next;
    }
    const final = f.passes.at(-1); assert.equal(final.pipeline, bank.finish.pipeline);
    assert.equal(binding(final, 1).texture, current); assert.equal(binding(final, 2).texture, result);
    assert.notEqual(current, result); assert.equal(binding(final, 3).buffer, o.tileBuffer);
    assert.equal(binding(final, 0).buffer, o.frameBuffer);
    assert.ok(f.passes.every(p => p.ended));
    for (const pass of f.passes) assert.deepEqual(pass.dispatch, [Math.ceil(w / 8), Math.ceil(ht / 8)]);
    assert.deepEqual(o.plan.frameBytes, frame); o.stepBuffers.forEach((b, i) => assert.deepEqual(b.packet, original[i]));
  }
});

test('FULL uses seed only; zero-radius uses seed then finish without an in-place mask write', async () => {
  for (const shape of [{ flags: 17 }, { rx: 0, ry: 0 }, { width: 1, height: 1, rx: 0, ry: 0 }]) {
    const f = fake(), bank = await ready(f), o = args(f, bank, shape), output = encodeOpticalReactiveSupport(o);
    if (shape.flags === 17) { assert.equal(f.passes.length, 1); assert.equal(output, o.masks[0]); }
    else { assert.equal(f.passes.length, 2); assert.equal(f.passes[1].pipeline, bank.finish.pipeline); assert.equal(output, o.masks[1]); }
    assert.equal(o.stepBuffers.length, 0);
  }
});

test('packets, aliases, formats, capacity and sparse arrays reject before group or pass creation', async () => {
  const f = fake(), bank = await ready(f);
  const mutations = [o => { delete o.stepBuffers; }, o => { o.stepBuffers.pop(); }, o => { o.stepBuffers = Array(8).fill(buffer()); },
    o => { delete o.stepBuffers[1]; }, o => { o.stepBuffers[1] = o.stepBuffers[0]; }, o => { o.stepBuffers[0] = o.frameBuffer; },
    o => { o.tileBuffer.usage = 3; o.stepBuffers[0] = o.tileBuffer; }, o => { o.stepBuffers[0].size = 31; },
    o => { o.stepBuffers[0].usage = 2; }, o => { o.inputs.previousNormal = o.inputs.normal; },
    o => { o.inputs.previousGuide.format = 'rgba16float'; }, o => { o.inputs.normal.width++; },
    o => { o.masks[1] = o.masks[2]; }, o => { o.masks[0].format = 'r8unorm'; },
    o => { o.masks[0].sampleCount = 4; }, o => { o.inputs.motion.dimension = '3d'; },
    o => { new Uint32Array(o.plan.frameBytes.buffer)[4] = 17; }, o => { new Uint32Array(o.plan.frameBytes.buffer)[7] = 1; },
    o => { o.frameBuffer = o.tileBuffer; }, o => { o.bank = { ...o.bank, dilation: 'unknown' }; }];
  for (const mutate of mutations) {
    const o = args(f, bank); mutate(o); const before = f.calls.length;
    assert.throws(() => encodeOpticalReactiveSupport(o)); assert.equal(f.calls.length, before); assert.equal(f.passes.length, 0);
  }
  const oversized = args(f, bank, { rx: 0, ry: 0 }); oversized.stepBuffers = Array.from({ length: 10 }, () => buffer());
  assert.throws(() => encodeOpticalReactiveSupport(oversized), /step packets/);
});

test('cancellation before/inside/after admission and during compile never publishes a partial step bank', async () => {
  for (const stage of ['before', 'inside', 'after', 'pipeline']) {
    const f = fake(); let active = stage !== 'before', n = 0;
    const pipeline = f.device.createComputePipelineAsync;
    if (stage === 'pipeline') f.device.createComputePipelineAsync = async d => { const p = await pipeline(d); active = false; return p; };
    const result = await prepareOpticalReactivePipelines({ device: f.device, h, dilation: 'steps', shouldContinue: () => active,
      admitCompile: async work => { if (stage === 'inside') active = false; await work(); if (stage === 'after' && ++n === 3) active = false; } });
    assert.equal(result, null); if (stage === 'before' || stage === 'inside') assert.equal(f.calls.length, 0);
  }
});

test('bad policies, compile errors and dispatch exceptions propagate; begun passes always end', async () => {
  for (const dilation of [null, 0, false, 'unknown']) await assert.rejects(prepareOpticalReactivePipelines({ device: fake().device, h, dilation }), /policy/);
  const bad = fake(); bad.device.createShaderModule = () => ({ getCompilationInfo: async () => ({ messages: [{ type: 'error', message: 'compile rejected' }] }) });
  await assert.rejects(ready(bad), /compile rejected/);
  const f = fake(), bank = await ready(f), begin = f.encoder.beginComputePass.bind(f.encoder);
  f.encoder.beginComputePass = () => { const p = begin(); p.dispatchWorkgroups = () => { throw Error('dispatch rejected'); }; return p; };
  assert.throws(() => encodeOpticalReactiveSupport(args(f, bank)), /dispatch rejected/);
  assert.equal(f.passes.length, 1); assert.equal(f.passes[0].ended, true);
});
