import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const rhiSource = read('rhi/webgpu.js');
const appSource = read('env/browser/app.js');

function rhiHost() {
  const calls = { adapters: 0, pipelines: [] };
  const stop = new Error('pipeline options captured');
  const device = {
    queue: {}, createBuffer: () => ({ destroy() {} }),
    addEventListener() {}, destroy() {},
  };
  const canvas = { getContext: () => ({ configure() {}, unconfigure() {} }) };
  const context = {
    URLSearchParams, location: { search: '' },
    GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2, STORAGE: 4 },
    navigator: { gpu: {
      requestAdapter: async () => {
        calls.adapters++;
        return { limits: { maxStorageTexturesPerShaderStage: 8 }, requestDevice: async () => device };
      },
      getPreferredCanvasFormat: () => 'bgra8unorm',
    } },
    window: {
      EngineRHIUtils: {}, EngineWebGPUUniforms: {},
      EngineWebGPUTextures: { createWebGPUSceneTextures: async () => ({ dispose() {} }) },
      EngineWebGPUSceneBuffers: { createWebGPUSceneBuffers: () => ({ dispose() {} }) },
      EngineWebGPUFrameTargets: {}, EngineWebGPUPipelines: {},
      EngineWebGPUProPipelines: { createWebGPUProRenderPipelines: async (_, options) => {
        calls.pipelines.push(options);
        // Stop at the real factory boundary, before unrelated rendering setup.
        throw stop;
      } },
    },
    console: { error() {} },
  };
  vm.runInNewContext(rhiSource, context, { filename: 'rhi/webgpu.js' });
  return {
    calls, stop,
    create: options => context.window.EngineWebGPURHI.createWebGPURHI(canvas, { maxSpheres: 1, ...options }),
  };
}

test('actual WebGPU RHI defaults verified launch off and forwards explicit booleans', async () => {
  for (const options of [{}, { verifiedWaterLaunch: undefined },
    { verifiedWaterLaunch: false }, { verifiedWaterLaunch: true }]) {
    const host = rhiHost();
    await assert.rejects(host.create(options), error => error === host.stop);
    assert.equal(host.calls.adapters, 1);
    assert.equal(host.calls.pipelines.length, 1);
    assert.equal(host.calls.pipelines[0].verifiedWaterLaunch, options.verifiedWaterLaunch ?? false);
  }
});

test('actual WebGPU RHI rejects nonboolean verified launch before GPU acquisition', async () => {
  for (const value of [null, 0, 1, '', '0', '1', 'false', [], {}, new Boolean(true), () => true]) {
    const host = rhiHost();
    await assert.rejects(host.create({ verifiedWaterLaunch: value }), {
      name: 'TypeError', message: 'verifiedWaterLaunch must be boolean',
    });
    assert.equal(host.calls.adapters, 0);
    assert.equal(host.calls.pipelines.length, 0);
  }
});

const qaStart = appSource.indexOf('const precisionQAView =');
const qaEnd = appSource.indexOf('const precisionQAFrameTimes =', qaStart);
const initStart = appSource.indexOf('async function initRHI()');
const initEnd = appSource.indexOf('  const createdRhi = await rhiCreationPromise;', initStart);
assert.ok(qaStart >= 0 && qaEnd > qaStart && initStart >= 0 && initEnd > initStart,
  'app QA and RHI creation boundaries must exist');
const appLaunch = new vm.Script(`${appSource.slice(qaStart, qaEnd)}
${appSource.slice(initStart, initEnd)}
  return rhiCreationPromise;
}
this.launch = initRHI;`, { filename: 'env/browser/app.js (QA + initRHI prefix)' });

async function appOptions(url) {
  const calls = [];
  const context = vm.createContext({
    URLSearchParams, location: new URL(url), sceneClosed: false,
    updateRHIStatus() {}, canvas: {}, MAX_SPHERES: 1, MAX_BOXES: 1, MAX_LINE_LIGHTS: 1,
    groundTextureURL: '', nightTextureURL: '', labTextureURLs: [],
    orbitalRing: null, waterBodies: [{}], sceneMode: 'lake',
    enableReflections: false, reflectionBlurMethod: 0, bootRunStep() {},
    sceneLifetime: { signal: new AbortController().signal }, rhiCreationPromise: null,
    window: { createRHI: async (_, options) => { calls.push(options); return {}; } },
  });
  appLaunch.runInContext(context);
  await context.launch();
  assert.equal(calls.length, 1);
  return calls[0];
}

test('app forwards verified launch only with exact opt-in and accepted loopback QA', async () => {
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    for (const view of ['lake-surface', 'lake-underwater']) {
      const url = `http://${hostname}:5173/?qa=${view}&verifiedWaterLaunch=1`;
      assert.equal((await appOptions(url)).verifiedWaterLaunch, true, url);
    }
  }
  for (const query of ['', '?qa=lake-surface', '?verifiedWaterLaunch=1',
    '?qa=unknown&verifiedWaterLaunch=1', '?qa=lake&verifiedWaterLaunch=1',
    '?qa=lake-surface&verifiedWaterLaunch=0', '?qa=lake-surface&verifiedWaterLaunch=true',
    '?qa=lake-surface&verifiedWaterLaunch=', '?qa=lake-surface&verifiedWaterLaunch=01']) {
    const url = `http://localhost:5173/${query}`;
    assert.equal((await appOptions(url)).verifiedWaterLaunch, false, url);
  }
  for (const hostname of ['air.example.com', 'localhost.example.com', '192.168.1.2']) {
    for (const query of ['', '?verifiedWaterLaunch=1',
      '?qa=lake-surface&verifiedWaterLaunch=1', '?qa=lake-underwater&verifiedWaterLaunch=1']) {
      const url = `https://${hostname}/${query}`;
      assert.equal((await appOptions(url)).verifiedWaterLaunch, false, url);
    }
  }
});
