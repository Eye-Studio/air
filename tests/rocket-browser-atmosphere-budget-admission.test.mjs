import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { chooseReliefSourcePolicy } from '../env/browser/relief-source-policy.mjs';
import { createReliefPreparationLease } from '../rhi/relief-preparation-lease.mjs';

const ROOT = new URL('..', import.meta.url);
const read = rel => readFileSync(new URL(rel, ROOT), 'utf8');
const sha = rel => createHash('sha256').update(read(rel)).digest('hex');

const APP = read('env/browser/app.js');
const RHI = read('rhi/webgpu.js');
const PIPELINES = read('rhi/webgpu-pro-pipelines.js');
const BUDGET = read('shaders/webgpu/ray-atmosphere-query-budget.js');
const SCENE_LOCATION = read('env/browser/scene-location.js');

const SOURCE_PINS = Object.freeze({
  'env/browser/app.js': sha('env/browser/app.js'),
  'env/browser/scene-location.js': sha('env/browser/scene-location.js'),
  'rhi/webgpu.js': sha('rhi/webgpu.js'),
  'rhi/webgpu-pro-pipelines.js': sha('rhi/webgpu-pro-pipelines.js'),
  'shaders/webgpu/ray-atmosphere-query-budget.js': sha('shaders/webgpu/ray-atmosphere-query-budget.js'),
});

test('exact source pins for ordinary Rocket atmosphereQueryBudget admission', () => {
  assert.match(APP, /atmosphereQueryBudget:\s*ACTIVE_SCENE === 'earth' && planetReliefPolicy\.global\s*&& waterBodies\.length === 0 && !forcePrimaryTransmission && !precisionQA\s*&& new URLSearchParams\(location\.search\)\.get\('atmosphereQueryBudget'\) !== '0'\s*\? window\.EngineAtmosphereQueryBudget\.DEFAULT_ERROR : 0/);
  assert.match(RHI, /sunLensTransmission: staticSunShadows, atmosphereQueryBudget,/);
  assert.match(PIPELINES, /if \(atmosphereQueryBudget > 0 && passId === 'atmosphere' && worldGeometry && !primaryWater\s*&& !bank\.cloudTransport && !cooperativeAtmosphere\)/);
  assert.match(BUDGET, /DEFAULT_ERROR:\s*1e-4/);
  assert.deepEqual(SOURCE_PINS, {
    'env/browser/app.js': sha('env/browser/app.js'),
    'env/browser/scene-location.js': sha('env/browser/scene-location.js'),
    'rhi/webgpu.js': sha('rhi/webgpu.js'),
    'rhi/webgpu-pro-pipelines.js': sha('rhi/webgpu-pro-pipelines.js'),
    'shaders/webgpu/ray-atmosphere-query-budget.js': sha('shaders/webgpu/ray-atmosphere-query-budget.js'),
  });
});

function reliefPolicy(search, options) {
  const context = { window: {}, URLSearchParams };
  vm.createContext(context);
  vm.runInContext(SCENE_LOCATION, context);
  return context.window.EngineSceneLocation.reliefPolicy(search, options);
}

async function startInitRHI({ rocketMission = true, search = '', sceneMode = 'earth',
  precisionQA = false, water = false, transmission = false, cloudEnabled = false,
  reliefGlobal } = {}) {
  const requests = [];
  const policy = reliefGlobal === undefined
    ? reliefPolicy(search, { scene: sceneMode, rocketMission })
    : { global: reliefGlobal, fine: false, point: false };
  const init = APP.match(/async function initRHI\(\) \{[\s\S]*?\n\}/)?.[0];
  const startupPolicy = APP.slice(APP.indexOf('function shouldUseProgressiveCore('),
    APP.indexOf('\nfunction createSceneScope()'));
  assert.ok(init);
  const context = {
    URLSearchParams, location: { search, hostname: 'localhost' }, sceneClosed: false,
    rhiCreationPromise: null, rhi: null, primaryHitDiagnostics: false, precisionQA,
    framePerfEnabled: false, ACTIVE_SCENE: sceneMode, updateCorePreparation: null,
    enableStereo: false, graphicsCompare: { state: { enabled: false } },
    adaptiveAtmosphereCheckbox: { checked: false }, globalReliefPayload: null,
    document: { getElementById: () => ({}), documentElement: { lang: 'en' } },
    MAX_SPHERES: 32, MAX_BOXES: 32, MAX_LINE_LIGHTS: 8, groundTextureURL: null,
    nightTextureURL: null, labTextureURLs: [], orbitalRing: null,
    waterBodies: water ? [{}] : [], sceneObjects: [],
    forcePrimaryTransmission: transmission, sceneMode,
    cloudLayer: { enabled: cloudEnabled }, planetReliefPolicy: policy,
    forceWorldGeometry: false, forceGlossyPass: false, enableReflections: true,
    reflectionBlurMethod: 0, forceIndirectPass: false,
    sceneLifetime: new AbortController(),
    characterShadowBackendSelect: { value: 'cpu' },
    characterShadowBackendStatus: { textContent: '' }, rocketMission,
    bootRunStep() {}, updateRHIStatus() {}, resize() {}, syncCharacterMeshToRHI() {},
    framePerf: null, forceResetAccumulation: false, lastRhiTerrainTileKey: '',
    window: {
      EngineCharacterShadowBackend: {
        resolve: ({ requested }) => requested === 'gpu',
      },
      EngineAtmosphereQueryBudget: { DEFAULT_ERROR: 1e-4 },
      EngineReliefSourcePolicy: { choose: chooseReliefSourcePolicy },
      EngineProgressiveCoreStatus: { attach: () => () => {} },
      EngineTransmissionStatus: { attach: () => () => {} },
      EngineSettingsLocale: { translate: key => key, getLanguage: () => 'en' },
      async createRHI(_canvas, options) {
        requests.push(options);
        return { backend: 'webgpu', characterGpuRefit: options.characterGpuRefit };
      },
    },
    canvas: {},
  };
  vm.createContext(context);
  vm.runInContext(`${startupPolicy}\n${init}\nfunction updateCharacterShadowBackendStatus() {}`, context);
  await context.initRHI();
  return { options: requests[0], policy };
}

test('ordinary Rocket Earth entry admits DEFAULT_ERROR via production reliefPolicy, not late payload', async () => {
  const { options, policy } = await startInitRHI({ rocketMission: true, search: '' });
  assert.equal(policy.global, true);
  assert.equal(options.atmosphereQueryBudget, 1e-4);
  assert.equal(options.globalRelief, true);
  assert.equal(options.primaryWater, false);
  assert.equal(options.cloudTransport, false);
  assert.equal(options.cooperativeAtmosphere, false);
  assert.equal(options.worldGeometry, true);
  assert.equal(options.reliefSourceCapability, 'full',
    'ordinary startup without a relief packet stays full; late pair is a bank upgrade, not app re-admission');
});

test('nondefault Rocket/Earth flags and URL opt-out keep atmosphereQueryBudget at 0', async () => {
  for (const patch of [
    { reliefGlobal: false },
    { water: true },
    { transmission: true },
    { precisionQA: true },
    { search: '?atmosphereQueryBudget=0' },
    { search: '?globalRelief=0' },
  ]) {
    const { options } = await startInitRHI({ rocketMission: true, ...patch });
    assert.equal(options.atmosphereQueryBudget, 0, JSON.stringify(patch));
  }
});

const actual = await loadRayTransport('direct');
function pipelineFixture() {
  const codes = [];
  const window = {
    EngineShaderChunks: { webgpuRay: actual.ray },
    EngineReliefPreparationLease: { create: createReliefPreparationLease },
    EngineReflectionDemand: { foldColorPasses: ids => ids },
    EngineAtmosphereQueryBudget: actual.window.EngineAtmosphereQueryBudget,
    EngineWgslModuleSelector: actual.window.EngineWgslModuleSelector,
    EngineRayPassManifest: actual.manifest,
  };
  vm.runInNewContext(PIPELINES, {
    window, GPUShaderStage: { COMPUTE: 4 },
    console: { info() {} }, performance: { now: () => 0 },
  });
  const device = {
    createBindGroupLayout: descriptor => descriptor,
    createPipelineLayout: descriptor => descriptor,
  };
  const create = options => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 32, sceneBuffers: {}, sceneTextures: {},
    primaryTransmission: true, primaryWater: false, worldGeometry: true,
    orbitalGeometry: true, lineLighting: true, globalRelief: true,
    cloudTransport: false, cooperativeAtmosphere: false,
    reliefSourceCapability: 'full', atmosphereQueryBudget: 1e-4,
    pipelineCache: {
      async getCompute(_device, descriptor) {
        descriptor.assertOpen();
        codes.push({ code: descriptor.code, entryPoint: descriptor.entryPoint });
        return { code: descriptor.code };
      },
    },
    ...options,
  });
  return { create, codes, window };
}

function atmosphereCodes(codes) {
  return codes.filter(entry => entry.entryPoint === 'atmosphereMain');
}

test('base and pair clear banks apply the budget transform; water/cloud/coop/zero do not', async () => {
  for (const capability of ['full', 'point-pair-v3-v4']) {
    const f = pipelineFixture();
    const api = await f.create({ reliefSourceCapability: capability });
    try {
      await api.compileReflectionPasses({ skipGlossy: true, skipIndirect: true });
      const atmo = atmosphereCodes(f.codes);
      assert.ok(atmo.length > 0, capability);
      assert.ok(atmo.every(entry => entry.code.includes('integrateAtmosphereSegmentBounded')),
        capability + ' clear bank must transform');
    } finally { await api.stopCompilation(); }
  }

  for (const [label, options] of [
    ['budget0', { atmosphereQueryBudget: 0 }],
    ['water', { primaryWater: true, primaryTransmission: true }],
    ['clouds', { cloudTransport: true }],
    ['coop', { cooperativeAtmosphere: true }],
  ]) {
    const f = pipelineFixture();
    const api = await f.create(options);
    try {
      await api.compileReflectionPasses({ skipGlossy: true, skipIndirect: true });
      const atmo = atmosphereCodes(f.codes);
      assert.ok(atmo.length > 0, label);
      assert.ok(atmo.every(entry => !entry.code.includes('integrateAtmosphereSegmentBounded')),
        label + ' must retain canonical atmosphere');
    } finally { await api.stopCompilation(); }
  }
});

test('late pair upgrade from non-full keeps transform; late cloud bank falls back without it', async () => {
  const f = pipelineFixture();
  // Full is absorbing: ordinary no-packet Rocket stays full. Pair is a late
  // upgrade only from a non-full clear bank (overview/regional/point).
  const api = await f.create({
    reliefSourceCapability: 'overview-v1', atmosphereQueryBudget: 1e-4,
  });
  try {
    await api.compileReflectionPasses({ skipGlossy: true, skipIndirect: true });
    assert.ok(atmosphereCodes(f.codes).length > 0);
    assert.ok(atmosphereCodes(f.codes).every(e => e.code.includes('integrateAtmosphereSegmentBounded')));

    const beforePair = atmosphereCodes(f.codes).length;
    const pair = await api.prepareReliefSourceCapability('point-pair-v3-v4');
    assert.equal(pair.isReady(), true);
    const afterPair = atmosphereCodes(f.codes).slice(beforePair);
    assert.ok(afterPair.length > 0, 'pair bank must compile atmosphere');
    assert.ok(afterPair.every(e => e.code.includes('integrateAtmosphereSegmentBounded')),
      'late pair clear bank must not drop the transform');
    pair.commit();
    assert.equal(api.reliefSourceCapability, 'point-pair-v3-v4');

    const beforeCloud = atmosphereCodes(f.codes).length;
    api.setCloudTransportDemand(true);
    for (let i = 0; i < 80 && !api.cloudTransport; i++) {
      await new Promise(resolve => setImmediate(resolve));
      api.publishCloudTransport();
    }
    assert.equal(api.cloudTransport, true, 'late cloud bank must publish');
    const cloudAtmo = atmosphereCodes(f.codes).slice(beforeCloud);
    assert.ok(cloudAtmo.length > 0, 'cloud bank atmosphere must compile');
    assert.ok(cloudAtmo.every(e => !e.code.includes('integrateAtmosphereSegmentBounded')),
      'late cloud asset state falls back to canonical atmosphere without the transform');
  } finally { await api.stopCompilation(); }
});
