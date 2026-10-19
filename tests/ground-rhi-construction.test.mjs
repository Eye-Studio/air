import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
function host({ devicePromise, reflection = Promise.resolve(), failPost = false, realBitmaps=false } = {}) {
  const events = [],decoders=[],fetchSignals=[];
  const device = { createBuffer: () => ({ destroy() {} }), addEventListener() {},
    createSampler:()=>({}),createTexture(){throw Error('Cancelled bitmap batch must not allocate GPU textures');},
    destroy: () => events.push('destroy'), queue: {} };
  const canvas = { getContext: () => ({ configure: () => events.push('configure'), unconfigure: () => events.push('unconfigure') }) };
  const context = {
    URLSearchParams,AbortController,setTimeout,clearTimeout, location: { search: '' }, GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2 },
    fetch:async(_,options)=>{fetchSignals.push(options.signal);return {ok:true,blob:async()=>({})};},
    createImageBitmap:()=>new Promise(resolve=>{
      const bitmap={closed:0,close(){this.closed++;}};
      decoders.push({bitmap,release:()=>resolve(bitmap)});
    }),
    navigator: { gpu: { requestAdapter: async () => ({ limits: { maxStorageTexturesPerShaderStage: 8 },
      requestDevice: () => devicePromise ?? Promise.resolve(device) }), getPreferredCanvasFormat: () => 'bgra8unorm' } },
    window: {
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
    }, console: { error() {},warn(){},info(){} },
  };
  if(realBitmaps)vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-textures.js',import.meta.url),'utf8'),context);
  vm.runInNewContext(source, context);
  return { create: options => context.window.EngineWebGPURHI.createWebGPURHI(canvas, { maxSpheres: 1, ...options }), events, device,decoders,fetchSignals };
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

test('real bitmap decode cancellation closes late CPU images after RHI device cleanup without GPU upload',async()=>{
  const state=host({realBitmaps:true}),lifetime=new AbortController(),reason=Error('Scene closed during decode');
  const creation=state.create({signal:lifetime.signal,labTextureURLs:{floor:'floor.png'}});
  const rejected=assert.rejects(creation,error=>error===reason);
  await tick();assert.equal(state.decoders.length,5,'floor and all four character maps started');
  assert.deepEqual(state.events,['configure']);
  lifetime.abort(reason);await rejected;
  assert.ok(state.fetchSignals.every(signal=>signal.aborted&&signal.reason===reason));
  assert.deepEqual(state.events,['configure','buffers','unconfigure','destroy']);
  for(const decoder of state.decoders)decoder.release();
  await tick();assert.ok(state.decoders.every(({bitmap})=>bitmap.closed===1));
  assert.equal(state.events.filter(event=>event==='destroy').length,1);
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
  const start = code.indexOf("    await reportStage('Pro Render · core passes'");
  const end = code.indexOf('    async function compileReflectionPasses(', start);
  const slow = deferred();
  const context = { PRO_RENDER_CORE_ORDER: ['fail', 'slow'],
    reportStage: (_, work) => work(), compilePass: id => id === 'fail' ? Promise.reject(null) : slow.promise };
  const creation = vm.runInNewContext(`(async () => { ${code.slice(start, end)} })()`, context);
  let settled = false;
  const observed = creation.then(() => assert.fail('failure was lost'), error => { settled = true; assert.equal(error, null); });
  await tick();
  assert.equal(settled, false);
  slow.resolve();
  await observed;
});
