import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';
import {createAdaptiveAerial} from '../rhi/adaptive-aerial.mjs';
import {createDofHistoryGuard} from '../engine/render/dof-history.mjs';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
function host({ devicePromise, reflection = Promise.resolve(), failPost = false } = {}) {
  const events = [];
  const device = { createBuffer: () => ({ destroy() {} }), addEventListener() {},
    destroy: () => events.push('destroy'), queue: {} };
  const canvas = { getContext: () => ({ configure: () => events.push('configure'), unconfigure: () => events.push('unconfigure') }) };
  const context = {
    AbortController,
    URLSearchParams, location: { search: '' }, GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2 },
    navigator: { gpu: { requestAdapter: async () => ({ limits: { maxStorageTexturesPerShaderStage: 8 },
      requestDevice: () => devicePromise ?? Promise.resolve(device) }), getPreferredCanvasFormat: () => 'bgra8unorm' } },
    window: {
      EngineAdaptiveAerial: {create:createAdaptiveAerial},
      EngineDofHistory: {create:createDofHistoryGuard},
      EngineRHIUtils: {}, EngineWebGPUUniforms: {},
      EngineWebGPUTextures: { createWebGPUSceneTextures: async () => ({ dispose: () => events.push('textures') }) },
      EngineWebGPUSceneBuffers: { createWebGPUSceneBuffers: () => ({ dispose: () => events.push('buffers') }) },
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
  return { create: options => context.window.EngineWebGPURHI.createWebGPURHI(canvas, { maxSpheres: 1, ...options }), events, device };
}

test('abort before construction does not request a GPU device', async () => {
  const state = host(), lifetime = new AbortController();
  lifetime.abort();
  await assert.rejects(state.create({ signal: lifetime.signal }), { name: 'AbortError' });
  assert.deepEqual(state.events, []);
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
