/**
 * CPU mock admission for opt-in specialized-first ordinary-browser dry Rocket
 * Direct LOCAL method3. Exercises real mocked pipeline compile calls.
 * Not GPU, Naga, visual, or FPS acceptance.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {
  METHOD3_VARIANT,
  ORDINARY_DRY_ROCKET_DIRECT,
  specializeDirectLocalMethod3,
} from '../tools/rocket-direct-method3-source-witness.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const appSource = readFileSync(resolve(root, 'env/browser/app.js'), 'utf8');
const method3Source = readFileSync(resolve(root, 'shaders/webgpu/direct-local-shadow-method3.js'), 'utf8');

function loadMethod3Api() {
  const context = { window: {}, Math };
  vm.createContext(context);
  vm.runInContext(method3Source, context);
  return context.window.EngineDirectLocalShadowMethod3;
}

function eligibleProfile(overrides = {}) {
  return {
    optedIn: true,
    primaryWater: false,
    lineLighting: true,
    cloudTransport: false,
    reliefSourceCapability: 'single-point-v3',
    cooperativeAtmosphere: false,
    glassSkyStage: false,
    worldGeometry: true,
    orbitalGeometry: true,
    globalRelief: true,
    ...overrides,
  };
}

const startupPolicy = appSource.slice(
  appSource.indexOf('function shouldUseProgressiveCore('),
  appSource.indexOf('\nfunction createSceneScope()'),
);
assert.match(startupPolicy, /function shouldUseRocketDirectMethod3\(/);

function createMockDeviceOwner(api, {
  optedIn = true,
  profile = eligibleProfile(),
  specializeImpl = null,
} = {}) {
  const pipelineCalls = [];
  const owner = api.createSpecializedFirstOwner({
    optedIn,
    getProfile: () => profile,
    async specializeSource(canonical) {
      if (specializeImpl) return specializeImpl(canonical);
      return {
        status: 'specialized',
        source: `${canonical}\n// specialized-method3`,
      };
    },
    async compilePipeline({ code, kind }) {
      const id = `${kind}:${pipelineCalls.length}`;
      pipelineCalls.push({ kind, code, id });
      return { id, kind, code };
    },
    isOpen: () => true,
  });
  return { owner, pipelineCalls };
}

test('default browser admission is no-op without URL opt-in', () => {
  const context = { URLSearchParams };
  vm.createContext(context);
  vm.runInContext(`${startupPolicy}\nthis.result = shouldUseRocketDirectMethod3({
    rocketMission: true, water: false, forcePrimaryTransmission: false, search: '',
  });`, context);
  assert.equal(context.result, false);
});

test('opt-in requires dry Rocket and exact URL flag', () => {
  const context = { URLSearchParams };
  vm.createContext(context);
  vm.runInContext(startupPolicy, context);
  const run = (args) => vm.runInContext(
    `shouldUseRocketDirectMethod3(${JSON.stringify(args)})`,
    context,
  );
  assert.equal(run({
    rocketMission: true, water: false, forcePrimaryTransmission: false,
    search: '?rocketDirectMethod3=1',
  }), true);
  assert.equal(run({
    rocketMission: false, water: false, forcePrimaryTransmission: false,
    search: '?rocketDirectMethod3=1',
  }), false);
  assert.equal(run({
    rocketMission: true, water: true, forcePrimaryTransmission: false,
    search: '?rocketDirectMethod3=1',
  }), false);
  assert.equal(run({
    rocketMission: true, water: false, forcePrimaryTransmission: true,
    search: '?rocketDirectMethod3=1',
  }), false);
  assert.equal(run({
    rocketMission: true, water: false, forcePrimaryTransmission: false,
    search: '?rocketDirectMethod3=true',
  }), false);
});

test('initRHI forwards rocketDirectMethod3 and authored method when admission allows', async () => {
  const init = appSource.match(/async function initRHI\(\) \{[\s\S]*?\n\}/)?.[0];
  const update = appSource.match(/function updateCharacterShadowBackendStatus\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(init && update);
  assert.match(init, /rocketDirectMethod3/);
  assert.match(init, /rocketDirectMethod3InitialMethod/);
  const requests = [];
  const context = {
    URLSearchParams,
    location: { search: '?rocketDirectMethod3=1', hostname: 'localhost' },
    sceneClosed: false,
    rhiCreationPromise: null,
    rhi: null,
    primaryHitDiagnostics: false,
    precisionQA: false,
    framePerfEnabled: false,
    ACTIVE_SCENE: 'earth',
    updateCorePreparation: null,
    enableStereo: false,
    graphicsCompare: { state: { enabled: false } },
    adaptiveAtmosphereCheckbox: { checked: false },
    globalReliefPayload: null,
    document: { getElementById: () => ({}), documentElement: { lang: 'en' } },
    MAX_SPHERES: 32,
    MAX_BOXES: 32,
    MAX_LINE_LIGHTS: 8,
    groundTextureURL: null,
    nightTextureURL: null,
    labTextureURLs: [],
    orbitalRing: {},
    waterBodies: [],
    sceneObjects: [],
    forcePrimaryTransmission: false,
    sceneMode: 'earth',
    cloudLayer: { enabled: false },
    planetReliefPolicy: { global: true },
    forceWorldGeometry: false,
    forceGlossyPass: false,
    enableReflections: true,
    reflectionBlurMethod: 0,
    forceIndirectPass: false,
    sceneLifetime: new AbortController(),
    characterShadowBackendSelect: { value: 'cpu' },
    characterShadowBackendStatus: { textContent: '' },
    rocketMission: true,
    shadowMethod: 3,
    bootRunStep() {},
    updateRHIStatus() {},
    resize() {},
    syncCharacterMeshToRHI() {},
    framePerf: null,
    forceResetAccumulation: false,
    lastRhiTerrainTileKey: '',
    console: { info() {} },
    window: {
      EngineCharacterShadowBackend: {
        resolve: () => false,
      },
      EngineAtmosphereQueryBudget: { DEFAULT_ERROR: 1e-4 },
      EngineReliefSourcePolicy: {
        choose: () => ({ mode: 'adaptive', capability: 'single-point-v3' }),
      },
      EngineProgressiveCoreStatus: { attach: () => () => {} },
      EngineTransmissionStatus: { attach: () => () => {} },
      EngineSettingsLocale: { translate: (key) => key, getLanguage: () => 'en' },
      async createRHI(_canvas, options) {
        requests.push(options);
        return {
          backend: 'webgpu',
          getDirectLocalMethod3Status: () => ({ optedIn: options.rocketDirectMethod3 }),
          setInitialAuthoredDirectLocalMethod: (method) => ({ authoredMethod: method }),
        };
      },
    },
    canvas: {},
  };
  vm.createContext(context);
  vm.runInContext(`${startupPolicy}\n${init}\n${update}`, context);
  await context.initRHI();
  assert.equal(requests[0].rocketDirectMethod3, true);
  assert.equal(requests[0].rocketDirectMethod3InitialMethod, 3);
  assert.equal(typeof context.window.__glRocketDirectMethod3Status, 'function');

  context.location.search = '';
  requests.length = 0;
  context.rhi = null;
  await context.initRHI();
  assert.equal(requests[0].rocketDirectMethod3, false);
});

test('index.html registers classic direct-local-shadow-method3 module', () => {
  const html = readFileSync(resolve(root, 'index.html'), 'utf8');
  assert.match(html, /shaders\/webgpu\/direct-local-shadow-method3\.js/);
  assert.match(html, /ray-atmosphere-query-budget\.js/);
});

test('eligibility rejects type/selector profile drift', () => {
  const api = loadMethod3Api();
  assert.equal(api.isEligibleOrdinaryDryRocketDirect(eligibleProfile()), true);
  assert.equal(api.isEligibleOrdinaryDryRocketDirect(eligibleProfile({ optedIn: false })), false);
  assert.equal(api.isEligibleOrdinaryDryRocketDirect(eligibleProfile({
    reliefSourceCapability: 'point-pair-v3-v4',
  })), false);
  assert.equal(api.isEligibleOrdinaryDryRocketDirect(eligibleProfile({ lineLighting: false })), false);
  assert.equal(api.isEligibleOrdinaryDryRocketDirect(eligibleProfile({ primaryWater: true })), false);
});

test('specialized-first: eligible method3 compiles specialized Direct first with zero generic', async () => {
  const api = loadMethod3Api();
  const { owner, pipelineCalls } = createMockDeviceOwner(api);
  owner.setInitialAuthoredMethod(3);
  assert.equal(owner.shouldSpecializeBootstrap(), true);
  const prepared = await owner.prepareInitialDirect('fn directMain() { /* canonical */ }');
  assert.equal(prepared.key, 'method3');
  assert.equal(prepared.specializedFirst, true);
  assert.deepEqual(pipelineCalls.map((c) => c.kind), ['specialized']);
  assert.equal(pipelineCalls[0].code.includes('specialized-method3'), true);
  const status = owner.publishAtDraw(3);
  assert.equal(status.drawAllowed, true);
  assert.equal(status.key, 'method3');
  assert.equal(status.genericCompileCount, 0);
  assert.equal(status.specializedCompileCount, 1);
  assert.deepEqual([...status.compileOrder], ['specialized']);
});

test('opt-out or non-3 authored method starts generic unchanged', async () => {
  const api = loadMethod3Api();
  const off = createMockDeviceOwner(api, { optedIn: false });
  off.owner.setInitialAuthoredMethod(3);
  assert.equal(off.owner.shouldSpecializeBootstrap(), false);
  const offPrep = await off.owner.prepareInitialDirect('fn directMain() { /* canonical */ }');
  assert.equal(offPrep.key, 'generic');
  assert.deepEqual(off.pipelineCalls.map((c) => c.kind), ['generic']);

  const hard = createMockDeviceOwner(api);
  hard.owner.setInitialAuthoredMethod(0);
  assert.equal(hard.owner.shouldSpecializeBootstrap(), false);
  const hardPrep = await hard.owner.prepareInitialDirect('fn directMain() { /* canonical */ }');
  assert.equal(hardPrep.key, 'generic');
  assert.deepEqual(hard.pipelineCalls.map((c) => c.kind), ['generic']);
});

test('owner still reports hold for incompatible method; RHI keep-playing overlays it', async () => {
  const api = loadMethod3Api();
  const { owner, pipelineCalls } = createMockDeviceOwner(api);
  owner.setInitialAuthoredMethod(3);
  await owner.prepareInitialDirect('fn directMain() { /* canonical */ }');
  assert.deepEqual(pipelineCalls.map((c) => c.kind), ['specialized']);

  const held = owner.publishAtDraw(0, { canonicalSource: 'fn directMain() { /* canonical */ }' });
  assert.equal(held.drawAllowed, false);
  assert.equal(held.holdLastFrame, true);
  assert.equal(held.pending, 'generic');
  assert.equal(held.published, 'method3');

  // Switch back to method3 while generic pending: prior specialized draw resumes.
  const back = owner.publishAtDraw(3);
  assert.equal(back.drawAllowed, true);
  assert.equal(back.key, 'method3');
  assert.equal(back.holdLastFrame, false);

  // Lazy generic completes once; then non-3 draws generic.
  await owner.ensureGeneric('fn directMain() { /* canonical */ }');
  assert.deepEqual(pipelineCalls.map((c) => c.kind), ['specialized', 'generic']);
  assert.equal(owner.getStatus().genericCompileCount, 1);
  const switched = owner.publishAtDraw(0);
  assert.equal(switched.drawAllowed, true);
  assert.equal(switched.key, 'generic');
  assert.equal(switched.pipeline.kind, 'generic');
});

function loadKeepPlayingResolver() {
  const source = readFileSync(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8');
  const start = source.indexOf('function resolveRocketDirectMethod3FramePublication(');
  const end = source.indexOf('window.EngineWebGPUProPipelines =', start);
  assert.ok(start > 0 && end > start);
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(`${source.slice(start, end)}\nthis.resolve = resolveRocketDirectMethod3FramePublication;`, context);
  return context.resolve;
}

test('keep-playing: prior specialized stays effective while generic pending; switch-back and ready', () => {
  const resolve = loadKeepPlayingResolver();
  const specialized = { id: 'method3' };
  const generic = { id: 'generic' };
  const keep = resolve({
    optedIn: true,
    requestedMethod: 0,
    ownerStatus: {
      drawAllowed: false,
      holdLastFrame: true,
      pending: 'generic',
      pipeline: null,
      key: 'method3',
    },
    specializedPipeline: specialized,
  });
  assert.equal(keep.mode, 'keep-playing');
  assert.equal(keep.drawAllowed, true);
  assert.equal(keep.holdLastFrame, false);
  assert.equal(keep.keepPlaying, true);
  assert.equal(keep.requestedMethod, 0);
  assert.equal(keep.effectiveMethod, 3);
  assert.equal(keep.pipeline, specialized);
  assert.equal(keep.transition, 'pending');

  const back = resolve({
    optedIn: true,
    requestedMethod: 3,
    ownerStatus: {
      drawAllowed: true,
      holdLastFrame: false,
      pending: null,
      pipeline: specialized,
      key: 'method3',
    },
    specializedPipeline: specialized,
  });
  assert.equal(back.mode, 'ready');
  assert.equal(back.effectiveMethod, 3);
  assert.equal(back.keepPlaying, false);

  const readyHard = resolve({
    optedIn: true,
    requestedMethod: 0,
    ownerStatus: {
      drawAllowed: true,
      holdLastFrame: false,
      pending: null,
      pipeline: generic,
      key: 'generic',
    },
    specializedPipeline: specialized,
  });
  assert.equal(readyHard.mode, 'ready');
  assert.equal(readyHard.effectiveMethod, 0);
  assert.equal(readyHard.pipeline, generic);
  assert.equal(readyHard.transition, 'ready');
});

test('keep-playing holds on failure and when no prior compatible pipeline', () => {
  const resolve = loadKeepPlayingResolver();
  const failed = resolve({
    optedIn: true,
    requestedMethod: 0,
    ownerStatus: {
      drawAllowed: false,
      holdLastFrame: true,
      pending: 'failed',
      pipeline: null,
      key: null,
    },
    specializedPipeline: { id: 'method3' },
  });
  assert.equal(failed.mode, 'hold');
  assert.equal(failed.drawAllowed, false);
  assert.equal(failed.transition, 'failure');

  const noPrior = resolve({
    optedIn: true,
    requestedMethod: 0,
    ownerStatus: {
      drawAllowed: false,
      holdLastFrame: true,
      pending: 'generic',
      pipeline: null,
      key: null,
    },
    specializedPipeline: null,
  });
  assert.equal(noPrior.mode, 'hold');
  assert.equal(noPrior.drawAllowed, false);
  assert.match(noPrior.reason, /no prior compatible pipeline/);

  const off = resolve({
    optedIn: false,
    requestedMethod: 0,
    ownerStatus: { drawAllowed: true, holdLastFrame: false, pending: null, pipeline: { id: 'g' }, key: 'generic' },
    specializedPipeline: null,
  });
  assert.equal(off.mode, 'passthrough');
  assert.equal(off.keepPlaying, false);
});

test('frame-boundary keep-playing pins effective method; hold retained when unsafe', () => {
  const rhiSource = readFileSync(resolve(root, 'rhi/webgpu.js'), 'utf8');
  const pipelinesSource = readFileSync(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8');
  const presenterSource = readFileSync(resolve(root, 'env/browser/presenter.js'), 'utf8');
  const appSourceLocal = readFileSync(resolve(root, 'env/browser/app.js'), 'utf8');
  const beginIdx = rhiSource.indexOf('beginFrame(nextFrame)');
  const drawIdx = rhiSource.indexOf('drawView(view)');
  assert.ok(beginIdx > 0 && drawIdx > beginIdx);
  const beginBody = rhiSource.slice(beginIdx, drawIdx);
  const drawBody = rhiSource.slice(drawIdx, rhiSource.indexOf('finishView()', drawIdx));
  assert.match(beginBody, /publishDirectLocalShadowMethod/);
  assert.match(beginBody, /requestedShadowMethod/);
  assert.match(beginBody, /effectiveMethod/);
  assert.match(beginBody, /frame\.shadowMethod = method3Status\.effectiveMethod/);
  assert.match(beginBody, /holdLastFrame/);
  assert.match(beginBody, /frame\.skipSceneRender = true/);
  assert.match(beginBody, /frame\.primaryViewCount = 0/);
  // Publication must run before aerial/core so effective skip gates those publishes.
  assert.ok(
    beginBody.indexOf('publishDirectLocalShadowMethod')
      < beginBody.indexOf('adaptiveAerialOwner.beginFrame'),
  );
  assert.doesNotMatch(drawBody, /publishDirectLocalShadowMethod/);
  assert.match(drawBody, /getDirectLocalMethod3EffectiveUploadMethod/);
  assert.match(drawBody, /frame\.shadowMethod = pinned/);
  assert.match(pipelinesSource, /resolveRocketDirectMethod3FramePublication/);
  assert.match(pipelinesSource, /keep-playing/);
  assert.match(pipelinesSource, /consumeDirectLocalMethod3TransitionLog/);
  assert.match(appSourceLocal, /RocketDirectMethod3:transition/);
  assert.match(appSourceLocal, /requestedMethod/);
  assert.match(appSourceLocal, /effectiveMethod/);
  assert.match(presenterSource, /baseFrame\.skipSceneRender = skipSceneRender/);
  assert.match(presenterSource, /rhi\.beginFrame\(baseFrame\)/);
  assert.match(
    presenterSource,
    /skipSceneRender = !!baseFrame\.skipSceneRender/,
  );
  assert.match(presenterSource, /packet\.render\.skipSceneRender = true/);
});

test('failed and disposed owners cannot publish', async () => {
  const api = loadMethod3Api();
  const failing = createMockDeviceOwner(api, {
    specializeImpl: async () => ({ status: 'no-op', reason: 'forced fail' }),
  });
  failing.owner.setInitialAuthoredMethod(3);
  // prepareInitialDirect falls back to generic on specialize failure
  const fallback = await failing.owner.prepareInitialDirect('fn directMain() { /* canonical */ }');
  assert.equal(fallback.key, 'generic');

  const { owner } = createMockDeviceOwner(api);
  owner.setInitialAuthoredMethod(3);
  await owner.prepareInitialDirect('fn directMain() { /* canonical */ }');
  owner.dispose();
  const closed = owner.publishAtDraw(3);
  assert.equal(closed.drawAllowed, false);
  assert.equal(closed.pending, 'disposed');
  assert.equal(closed.holdLastFrame, true);
});

test('choosePublishedDirectLighting specialized-first hold semantics', () => {
  const api = loadMethod3Api();
  const specialized = { id: 'method3' };
  const pending = api.choosePublishedDirectLighting({
    optedIn: true,
    profile: eligibleProfile(),
    method: 0,
    genericPipeline: null,
    specializedPipeline: specialized,
    specializedReady: true,
    genericReady: false,
    published: 'method3',
  });
  assert.equal(pending.drawAllowed, false);
  assert.equal(pending.holdLastFrame, true);
  assert.equal(pending.wantGeneric, true);
  assert.equal(pending.pending, 'generic');

  const ready = api.choosePublishedDirectLighting({
    optedIn: true,
    profile: eligibleProfile(),
    method: 3,
    genericPipeline: null,
    specializedPipeline: specialized,
    specializedReady: true,
    genericReady: false,
    published: 'method3',
  });
  assert.equal(ready.drawAllowed, true);
  assert.equal(ready.key, 'method3');
});

test('shared transform matches reviewed QA specialize on live dry Rocket Direct', async () => {
  const api = loadMethod3Api();
  const assembled = await loadRayTransport('direct');
  const demand = { ...ORDINARY_DRY_ROCKET_DIRECT };
  const graph = assembled.manifest.buildDirectTransportWGSL(assembled.ray, demand);
  const source = graph.files['direct-lighting.wgsl'];
  const shared = api.specialize(source, {
    method: 3,
    variant: METHOD3_VARIANT,
    admitted: true,
    selector: assembled.window.EngineWgslModuleSelector,
    ray: assembled.ray,
  });
  const reviewed = specializeDirectLocalMethod3(source, {
    method: 3,
    variant: METHOD3_VARIANT,
    admitted: true,
    selector: assembled.window.EngineWgslModuleSelector,
    ray: assembled.ray,
  });
  assert.equal(shared.status, 'specialized');
  assert.equal(reviewed.status, 'specialized');
  assert.equal(shared.source, reviewed.source);
});

test('source drift fails closed rather than guessing', async () => {
  const api = loadMethod3Api();
  const assembled = await loadRayTransport('direct');
  const graph = assembled.manifest.buildDirectTransportWGSL(assembled.ray, ORDINARY_DRY_ROCKET_DIRECT);
  const poisoned = graph.files['direct-lighting.wgsl'].replace(
    'if (u.flags0.z < 0.5) {',
    'if (u.flags0.z < 0.5001) {',
  );
  assert.throws(() => api.specialize(poisoned, {
    method: 3,
    variant: METHOD3_VARIANT,
    admitted: true,
    selector: assembled.window.EngineWgslModuleSelector,
    ray: assembled.ray,
  }), /drift|guard/);
});
