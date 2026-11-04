import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';
import {createAdaptiveAerial} from '../rhi/adaptive-aerial.mjs';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
function host({ devicePromise, reflection = Promise.resolve(), failPost = false } = {}) {
  const events = [];
  const bufferDescriptors = [], captureOptions = [];
  const device = { createBuffer: descriptor => { bufferDescriptors.push(descriptor); return { destroy() {} }; }, addEventListener() {},
    destroy: () => events.push('destroy'), queue: {} };
  const canvas = { getContext: () => ({ configure: () => events.push('configure'), unconfigure: () => events.push('unconfigure') }) };
  const context = {
    AbortController,
    URLSearchParams, location: { search: '' }, GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2, COPY_SRC: 4 },
    navigator: { gpu: { requestAdapter: async () => ({ limits: { maxStorageTexturesPerShaderStage: 8 },
      requestDevice: () => devicePromise ?? Promise.resolve(device) }), getPreferredCanvasFormat: () => 'bgra8unorm' } },
    window: {
      EngineAdaptiveAerial: {create:createAdaptiveAerial},
      EngineRHIUtils: {}, EngineWebGPUUniforms: {},
      EngineWebGPUTextures: { createWebGPUSceneTextures: async (_, options) => { captureOptions.push(['textures', options.captureReadback]); return { dispose: () => events.push('textures') }; } },
      EngineWebGPUSceneBuffers: { createWebGPUSceneBuffers: (_, options) => { captureOptions.push(['buffers', options.captureReadback]); return { dispose: () => events.push('buffers') }; } },
      EngineWebGPUFrameTargets: { createWebGPUFrameTargets: () => ({ dispose: () => events.push('targets') }) },
      EngineWebGPUPipelines: { createWebGPUPostPipelines: async () => {
        if (failPost) throw new Error('post failed');
        return {};
      } },
      EngineWebGPUProPipelines: { createWebGPUProRenderPipelines: async () => ({
        createSceneBindGroup() {}, hasReflectionPasses: () => false,
        compileReflectionPasses: () => reflection,
        stopCompilation: () => { events.push('stop'); return Promise.allSettled([reflection]); },
      }) },
    }, console: { error() {} },
  };
  vm.runInNewContext(source, context);
  return { create: options => context.window.EngineWebGPURHI.createWebGPURHI(canvas, { maxSpheres: 1, ...options }), events, device, bufferDescriptors, captureOptions };
}

test('abort before construction does not request a GPU device', async () => {
  const state = host(), lifetime = new AbortController();
  lifetime.abort();
  await assert.rejects(state.create({ signal: lifetime.signal }), { name: 'AbortError' });
  assert.deepEqual(state.events, []);
});

test('invalid capture capability rejects before device acquisition', async () => {
  const state = host();
  await assert.rejects(state.create({ captureReadback: 'yes' }), /captureReadback must be boolean/);
  assert.deepEqual(state.events, []);
});

test('RHI propagates capture permission and only changes view uniform usages on opt-in', async () => {
  for (const enabled of [false, true]) {
    const state = host({ failPost: true });
    await assert.rejects(state.create({ captureReadback: enabled }), /post failed/);
    assert.deepEqual(state.captureOptions, [['buffers', enabled], ['textures', enabled]]);
    assert.equal(state.bufferDescriptors.length, 6);
    assert.deepEqual(state.bufferDescriptors.slice(0, 3).map(d => d.usage), [1,1,1].map(() => enabled ? 7 : 3));
  }
});

test('capture bindings preserve selected uniform slot and reject disabled, disposed or invalid slots', () => {
  const start = source.indexOf('    function captureBindings(viewSlot) {');
  const end = source.indexOf('    return {', start);
  assert.ok(start >= 0 && end > start);
  const uniforms = [{ slot: 0 }, { slot: 1 }, { slot: 2 }];
  const resource = id => ({ id, kind: 'buffer', buffer: {} });
  const sampler = { id: 'group0:2', descriptor: Object.freeze({ minFilter: 'linear' }) };
  const state = { captureReadback: true, disposed: false, uniformBufferSize: 496, uniformBuffers: uniforms,
    sceneBuffers: { getCaptureResources: () => [resource('group0:1')] },
    sceneTextures: { getCaptureResources: () => [resource('group0:3')], getCaptureSampler: () => sampler },
    targets: { state: { generation: 9 }, getCaptureResources: () => [resource('group1:0')] } };
  const get = vm.runInNewContext(source.slice(start, end) + '\ncaptureBindings', state);
  for (const slot of [0,1,2]) {
    const bindings = get(slot);
    assert.ok(Object.isFrozen(bindings) && Object.isFrozen(bindings.resources));
    assert.equal(bindings.viewSlot, slot);
    assert.equal(bindings.targetGeneration, 9);
    assert.equal(bindings.resources[0].buffer, uniforms[slot]);
    assert.equal(bindings.resources[0].size, 496);
    assert.equal(bindings.sampler, sampler);
    assert.deepEqual(Array.from(bindings.resources, r => r.id), ['group0:0','group0:1','group0:3','group1:0']);
  }
  for (const slot of [-1,3,0.5,NaN,'0']) assert.throws(() => get(slot), /view slot/);
  state.captureReadback = false; assert.throws(() => get(0), /unavailable/);
  state.captureReadback = true; state.disposed = true; assert.throws(() => get(0), /unavailable/);
});

test('abort during device acquisition destroys the late device without starting resources', async () => {
  const pending = deferred();
  const state = host({ devicePromise: pending.promise }), lifetime = new AbortController();
  const creation = state.create({ signal: lifetime.signal });
  await tick();
  lifetime.abort();
  pending.resolve(state.device);
  await assert.rejects(creation, { name: 'AbortError' });
  assert.deepEqual(state.events, ['destroy']);
});

test('constructor failure drains background compiler before destroying its device', async () => {
  const pending = deferred();
  const state = host({ reflection: pending.promise, failPost: true });
  const creation = state.create();
  const rejected = assert.rejects(creation, /post failed/);
  await tick();
  assert.deepEqual(state.events, ['configure', 'stop']);
  pending.resolve();
  await rejected;
  assert.deepEqual(state.events, ['configure', 'stop', 'buffers', 'textures', 'unconfigure', 'destroy']);
});

test('core compiler rejection waits for siblings, including falsey failures', async () => {
  const code = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
  const start = code.indexOf('    const prepareCanonicalCore =');
  const end = code.indexOf('    const corePreparation =', start);
  assert.ok(start > 0 && end > start);
  const slow = deferred();
  const context = { corePassOrder: ['fail', 'slow'],
    reportStage: (_, work) => work(), compilePass: id => id === 'fail' ? Promise.reject(null) : slow.promise };
  const creation = vm.runInNewContext(`(async () => { ${code.slice(start, end)} await prepareCanonicalCore(); })()`, context);
  let settled = false;
  const observed = creation.then(() => assert.fail('failure was lost'), error => { settled = true; assert.equal(error, null); });
  await tick();
  assert.equal(settled, false);
  slow.resolve();
  await observed;
});
