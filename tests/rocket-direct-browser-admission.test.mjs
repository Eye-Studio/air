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
import { realSourceSession } from './helpers/pro-real-source-session.mjs';
import {
  METHOD3_VARIANT,
  ORDINARY_DRY_ROCKET_DIRECT,
  specializeDirectLocalMethod3,
} from '../tools/rocket-direct-method3-source-witness.mjs';

const flush = () => new Promise((resolve) => setImmediate(resolve));
async function eventually(predicate, label = 'condition') {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) return;
    await flush();
  }
  assert.fail(`Timed out waiting for ${label}`);
}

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

function loadMethod3BankOwnershipHelpers() {
  const source = readFileSync(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8');
  const start = source.indexOf('function rocketReliefAdmittedDemandPasses(');
  const end = source.indexOf('window.EngineWebGPUProPipelines =', start);
  assert.ok(start > 0 && end > start);
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(`${source.slice(start, end)}
    this.admittedDemand = rocketReliefAdmittedDemandPasses;
    this.bankReady = rocketReliefBankIsReady;
    this.owns = rocketDirectMethod3OwnerOwnsBank;
    this.shouldInstall = rocketDirectMethod3ShouldInstallPipeline;
    this.stillOwns = rocketDirectMethod3CompletionStillOwnsBank;
    this.shouldReadmit = rocketDirectMethod3ShouldReadmitAfterReliefCommit;
    this.readmitOwns = rocketDirectMethod3ReadmitCompletionStillOwnsBank;
    this.mayPublishAfterAwait = rocketDirectMethod3ReadmitMayPublishAfterAwait;
    this.resolve = resolveRocketDirectMethod3FramePublication;`, context);
  return context;
}

function ordinaryDryRocketFactoryOptions(overrides = {}) {
  return {
    worldGeometry: true,
    orbitalGeometry: true,
    globalRelief: true,
    primaryWater: false,
    lineLighting: true,
    cloudTransport: false,
    primaryTransmission: false,
    rocketDirectMethod3: true,
    rocketDirectMethod3InitialMethod: 3,
    // Full absorbs detailed capabilities; start ineligible then commit into single-point.
    reliefSourceCapability: 'point-pair-v3-v4',
    ...overrides,
  };
}

/** Dry Rocket with ring topology + lazy glass (production launchpad candidate). */
function ordinaryDryRocketLazyGlassOptions(overrides = {}) {
  return ordinaryDryRocketFactoryOptions({
    primaryTransmission: true,
    lazyPrimaryTransmission: true,
    ...overrides,
  });
}

test('Direct method3 receipts stay bank-scoped across inactive compile, commit, stale completion and rollback', () => {
  const helpers = loadMethod3BankOwnershipHelpers();
  const singleKey = 'single-point-v3/clear';
  const pairKey = 'point-pair-v3-v4/clear';
  const specialized = { id: 'fake-specialized-single-point-v3' };
  const singleGeneric = { id: 'fake-generic-single-point-v3' };
  const pairGeneric = { id: 'fake-generic-point-pair-v3-v4' };
  const cloudGeneric = { id: 'fake-generic-single-point-v3-clouds' };

  // Active single-point owns receipts; inactive pair/cloud compile must not install old handles.
  assert.equal(helpers.owns({ canonicalBankKey: singleKey, activeBankKey: singleKey }), true);
  assert.equal(helpers.owns({ canonicalBankKey: singleKey, activeBankKey: pairKey }), false);
  assert.equal(helpers.shouldInstall({
    canonicalBankKey: singleKey, activeBankKey: pairKey,
    drawAllowed: true, pipeline: specialized,
  }), false, 'incompatible pair bank keeps its own Direct authoritative');
  assert.equal(helpers.shouldInstall({
    canonicalBankKey: singleKey, activeBankKey: singleKey,
    drawAllowed: true, pipeline: specialized,
  }), true);

  // After relief commit clears canonical, keep-playing must not publish prior specialized.
  assert.equal(helpers.shouldInstall({
    canonicalBankKey: null, activeBankKey: pairKey,
    drawAllowed: true, pipeline: specialized,
  }), false);
  assert.equal(pairGeneric.id, 'fake-generic-point-pair-v3-v4');

  // Stale lazy-generic completion after commit/rollback epoch bump never adopts.
  assert.equal(helpers.stillOwns({
    generationKey: singleKey, canonicalBankKey: singleKey, activeBankKey: singleKey,
    epoch: 1, completionEpoch: 1,
  }), true);
  assert.equal(helpers.stillOwns({
    generationKey: singleKey, canonicalBankKey: null, activeBankKey: pairKey,
    epoch: 1, completionEpoch: 2,
  }), false, 'stale completion after clear/commit must not publish');
  assert.equal(helpers.stillOwns({
    generationKey: singleKey, canonicalBankKey: singleKey, activeBankKey: singleKey,
    epoch: 1, completionEpoch: 2,
  }), false, 'rollback/restoration epoch invalidates in-flight cleanup');

  // Distinctive fake handles remain distinguishable across banks.
  assert.notEqual(specialized.id, pairGeneric.id);
  assert.notEqual(singleGeneric.id, cloudGeneric.id);
  assert.notEqual(singleGeneric.id, pairGeneric.id);

  // Production pins: inactive Direct skips owner mutation; relief commit clears like cloud.
  const pipelinesSource = readFileSync(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8');
  assert.match(pipelinesSource, /passId === 'directLighting' && method3Owner && bank === activeBank/);
  assert.match(pipelinesSource, /method3ReliefSnapshot = method3Owner \? snapshotMethod3PublicationState\(\) : null/);
  assert.match(pipelinesSource, /if \(method3Owner\) clearMethod3PublicationState\(\)/);
  assert.match(pipelinesSource, /if \(method3Owner\) ensureMethod3ReadmitForActiveBank\(\)/);
  assert.match(pipelinesSource, /restoreMethod3PublicationState\(method3ReliefSnapshot\)/);
  assert.match(pipelinesSource, /rocketDirectMethod3ReadmitMayPublishAfterAwait/);
  assert.match(pipelinesSource, /const reliefRequiredPasses = \(\) => rocketDirectMethod3/);
  assert.match(pipelinesSource, /for \(const id of reliefRequiredPasses\(\)\) await compilePass/);
  assert.match(pipelinesSource, /Object\.keys\(activeBank\.compilePromises\)/);
});

test('dry Rocket lazy glass: launchpad off until view demand; bank/phase swaps do not invent glass', async () => {
  const helpers = loadMethod3BankOwnershipHelpers();
  const core = ['trace', 'direct', 'atmosphere', 'output'];
  const aerial = { aerialFieldProduce: true, aerialFieldResolve: true };
  const launchpadPipelines = { trace: {}, direct: {}, atmosphere: {}, output: {}, specular: {} };

  const dryPad = helpers.admittedDemand({
    corePassOrder: core,
    activePipelines: launchpadPipelines,
    aerialFieldEntries: aerial,
  });
  assert.equal(dryPad.includes('glass'), false, 'dry launchpad relief demand keeps glass off');

  const inView = helpers.admittedDemand({
    corePassOrder: core,
    transmissionRequestedBy: 'primary-view-demand',
    activePipelines: launchpadPipelines,
    aerialFieldEntries: aerial,
  });
  assert.ok(inView.includes('glass'), 'primary-view-demand requests glass');

  const session = await realSourceSession();
  const api = await session.create(ordinaryDryRocketLazyGlassOptions());
  assert.equal(api.getTransmissionStatus().state, 'unrequested');
  assert.equal(api.getTransmissionStatus().requestedBy, null);
  assert.equal(api.pipelines.glass, undefined, 'lazy create does not compile glass');
  await api.compileReflectionPasses({ skipGlossy: true, skipIndirect: true });
  assert.equal(api.pipelines.glass, undefined, 'reflection warmup skips glass under lazy');
  assert.ok(api.pipelines.specular, 'sibling specular still prepares');

  // Negative launchpad observation unblocks relief work without requesting glass.
  assert.equal(api.observeTransmission(false), undefined);
  assert.equal(api.getTransmissionStatus().requestedBy, null);

  const tx = await api.prepareReliefSourceCapability('single-point-v3');
  assert.equal(tx.isReady(), true);
  assert.equal(tx.commit(), true);
  assert.equal(api.getTransmissionStatus().requestedBy, null);
  assert.equal(api.pipelines.glass, undefined);

  const afterBank = helpers.admittedDemand({
    corePassOrder: core,
    transmissionRequestedBy: api.getTransmissionStatus().requestedBy,
    activePipelines: launchpadPipelines,
    aerialFieldEntries: aerial,
  });
  assert.equal(afterBank.includes('glass'), false, 'bank swap without request keeps glass off demand');

  await api.requestTransmission('primary-view-demand');
  assert.equal(api.getTransmissionStatus().requestedBy, 'primary-view-demand');
  assert.ok(api.pipelines.glass, 'view demand compiles glass family');
  // Compiled glass ≠ published transmission readiness (CPU contract; not physical view demand).
  assert.equal(api.getTransmissionStatus().state, 'prepared');
  assert.equal(api.needsTransmissionRealFrame(), true);
  assert.equal(api.isTransmissionReady(), false, 'pre-publication compiled glass is not ready');
  assert.equal(api.getTransmissionStatus().ready, false);
  assert.equal(api.getTransmissionStatus().fallbackRequired, true);
  assert.equal(api.publishTransmission(false), false, 'skipped frame does not publish');
  assert.equal(api.isTransmissionReady(), false);
  assert.equal(api.getTransmissionStatus().state, 'prepared');
  assert.equal(api.publishTransmission(true), true, 'real-frame publication publishes');
  assert.equal(api.isTransmissionReady(), true);
  assert.equal(api.getTransmissionStatus().state, 'ready');
  assert.equal(api.getTransmissionStatus().ready, true);
  assert.equal(api.publishTransmission(true), false, 'second real frame is a no-op once ready');
  assert.ok(helpers.admittedDemand({
    corePassOrder: core,
    transmissionRequestedBy: api.getTransmissionStatus().requestedBy,
    activePipelines: { ...launchpadPipelines, glass: {} },
    aerialFieldEntries: aerial,
  }).includes('glass'));

  // Phase/bank swap after publish: latch + ownership helpers keep glass on relief demand.
  // New-bank glass leaf readiness is a separate compile wait; do not treat commit as FPS/view proof.
  const pair = await api.prepareReliefSourceCapability('point-pair-v3-v4');
  assert.equal(pair.commit(), true);
  assert.equal(api.getTransmissionStatus().requestedBy, 'primary-view-demand');
  assert.equal(api.getTransmissionStatus().state, 'ready',
    'owner publication latch survives bank object swap');
  assert.ok(helpers.admittedDemand({
    corePassOrder: core,
    transmissionRequestedBy: 'primary-view-demand',
    activePipelines: { ...launchpadPipelines, glass: {} },
    aerialFieldEntries: aerial,
  }).includes('glass'), 'phase/bank swap retains requested glass');
  assert.ok(helpers.admittedDemand({
    corePassOrder: core,
    transmissionRequestedBy: api.getTransmissionStatus().requestedBy,
    activePipelines: api.pipelines.glass
      ? { ...launchpadPipelines, glass: api.pipelines.glass }
      : launchpadPipelines,
    aerialFieldEntries: aerial,
  }).includes('glass'), 'live bank lifecycle still admits glass via request latch');
  await api.stopCompilation();
});

test('opt-in Rocket relief demand ignores pending irrelevant compilePromises and keeps glass/ready passes', async () => {
  const helpers = loadMethod3BankOwnershipHelpers();
  const core = ['trace', 'direct', 'atmosphere', 'output'];
  const aerial = { aerialFieldProduce: true, aerialFieldResolve: true };
  const activePipelines = { trace: {}, direct: {}, atmosphere: {}, output: {} };
  const pendingIrrelevant = { glossy: Promise.resolve('pending-irrelevant') };
  const legacyUnion = [...new Set([
    ...core, ...Object.keys(activePipelines), ...Object.keys(pendingIrrelevant),
  ])];
  assert.ok(legacyUnion.includes('glossy'), 'historical blind union would wait on glossy');

  const demand = helpers.admittedDemand({
    corePassOrder: core,
    activePipelines,
    aerialFieldEntries: aerial,
  });
  // VM realm arrays are not deepStrictEqual to host arrays; compare membership.
  assert.equal(demand.length, core.length);
  for (const id of core) assert.ok(demand.includes(id));
  assert.equal(demand.includes('glossy'), false, 'pending irrelevant must not enter Rocket relief demand');

  const targetReady = { pipelines: { ...activePipelines } };
  const targetMissingCore = { pipelines: { trace: {}, direct: {} } };
  assert.equal(helpers.bankReady(targetReady, demand), true);
  assert.equal(helpers.bankReady(targetMissingCore, demand), false, 'required core cannot falsely publish');

  // Simultaneous demand growth: glass + cooperative atmosphere while pending glossy exists.
  const simultaneous = helpers.admittedDemand({
    corePassOrder: core,
    cooperativeAtmosphere: true,
    transmissionRequestedBy: 'primary-view-demand',
    activePipelines: { ...activePipelines, glossy: {} },
    aerialFieldEntries: aerial,
  });
  assert.ok(simultaneous.includes('glass'));
  assert.ok(simultaneous.includes('atmosphereClouds'));
  assert.ok(simultaneous.includes('glossy'), 'already-ready optional pass must not disappear');
  assert.equal(helpers.bankReady(targetReady, simultaneous), false, 'missing glass/clouds must not publish');

  const targetWithSimultaneous = {
    pipelines: { ...activePipelines, glass: {}, atmosphereClouds: {}, glossy: {} },
  };
  assert.equal(helpers.bankReady(targetWithSimultaneous, simultaneous), true);

  // Late completion of irrelevant pending must not widen demand until published on active.
  const stillPending = helpers.admittedDemand({
    corePassOrder: core,
    activePipelines,
    aerialFieldEntries: aerial,
  });
  assert.equal(stillPending.includes('glossy'), false);
  pendingIrrelevant.glossy = Promise.resolve('late-complete');
  await pendingIrrelevant.glossy;
  assert.equal(helpers.admittedDemand({
    corePassOrder: core,
    activePipelines,
    aerialFieldEntries: aerial,
  }).includes('glossy'), false);
  activePipelines.glossy = {};
  assert.ok(helpers.admittedDemand({
    corePassOrder: core,
    activePipelines,
    aerialFieldEntries: aerial,
  }).includes('glossy'), 'ready pass becomes admitted demand only after publish');
});

test('post-commit readmit: real factory publishes specialized when method/bank stay valid', async () => {
  const session = await realSourceSession();
  const api = await session.create(ordinaryDryRocketFactoryOptions());
  const genericDirect = api.pipelines.directLighting;
  assert.ok(genericDirect, 'ineligible pair bank starts with generic Direct');
  assert.notEqual(api.getDirectLocalMethod3Status().published, 'method3');

  const tx = await api.prepareReliefSourceCapability('single-point-v3');
  assert.equal(tx.isReady(), true);
  const release = session.holdPipelineCompiles();
  assert.equal(tx.commit(), true);
  assert.equal(api.reliefSourceCapability, 'single-point-v3');
  const heldGeneric = api.pipelines.directLighting;
  assert.ok(heldGeneric, 'inactive prep left coherent generic Direct');
  assert.notEqual(api.getDirectLocalMethod3EffectiveUploadMethod(), 3);

  await flush();
  release();
  await eventually(
    () => api.getDirectLocalMethod3EffectiveUploadMethod() === 3,
    'method3 readmit effective upload',
  );
  const status = api.publishDirectLocalShadowMethod(3);
  assert.equal(status.effectiveMethod, 3);
  assert.equal(status.key, 'method3');
  assert.equal(api.pipelines.directLighting, status.pipeline);
  assert.notEqual(api.pipelines.directLighting, heldGeneric);
  assert.notEqual(api.pipelines.directLighting, genericDirect);
  await api.stopCompilation();
});

test('post-commit readmit: after-await invalidation rejects hard switch and bank/epoch drift', async () => {
  const helpers = loadMethod3BankOwnershipHelpers();
  // Mutation: ownership alone still passes during a hard switch; after-await must reject.
  assert.equal(helpers.readmitOwns({
    generationKey: 'single-point-v3/clear',
    activeBankKey: 'single-point-v3/clear',
    epoch: 1,
    completionEpoch: 1,
    cancelled: false,
  }), true, 'unsafe ownership-only guard would still allow hard-switch publish');
  assert.equal(helpers.mayPublishAfterAwait({
    optedIn: true,
    eligible: true,
    exactMethod3: false,
    generationKey: 'single-point-v3/clear',
    activeBankKey: 'single-point-v3/clear',
    epoch: 1,
    completionEpoch: 1,
    cancelled: false,
    activeBankIsOwningBank: true,
  }), false, 'hardened after-await rejects hard switch');
  assert.equal(helpers.mayPublishAfterAwait({
    optedIn: true,
    eligible: true,
    exactMethod3: true,
    generationKey: 'single-point-v3/clear',
    activeBankKey: 'point-pair-v3-v4/clear',
    epoch: 1,
    completionEpoch: 1,
    cancelled: false,
    activeBankIsOwningBank: false,
  }), false, 'after-await invalidation rejects bank object drift');
  assert.equal(helpers.mayPublishAfterAwait({
    optedIn: true,
    eligible: true,
    exactMethod3: true,
    generationKey: 'single-point-v3/clear',
    activeBankKey: 'single-point-v3/clear',
    epoch: 1,
    completionEpoch: 2,
    cancelled: false,
    activeBankIsOwningBank: true,
  }), false, 'after-await invalidation rejects superseded epoch');

  const session = await realSourceSession();
  const api = await session.create(ordinaryDryRocketFactoryOptions());
  const tx = await api.prepareReliefSourceCapability('single-point-v3');
  assert.equal(tx.isReady(), true);
  const release = session.holdPipelineCompiles();
  assert.equal(tx.commit(), true);
  const heldGeneric = api.pipelines.directLighting;
  assert.ok(heldGeneric);

  await flush();
  const hard = api.publishDirectLocalShadowMethod(0);
  assert.equal(hard.requestedMethod, 0);
  assert.notEqual(hard.effectiveMethod, 3);
  assert.equal(api.pipelines.directLighting, heldGeneric);

  release();
  await eventually(async () => {
    await flush();
    return api.getDirectLocalMethod3EffectiveUploadMethod() !== 3
      && api.pipelines.directLighting === heldGeneric;
  }, 'hard-switch readmit self-reject settle');

  const after = api.publishDirectLocalShadowMethod(0);
  assert.equal(api.pipelines.directLighting, heldGeneric);
  assert.notEqual(after.key, 'method3');
  assert.notEqual(after.effectiveMethod, 3);
  assert.notEqual(api.getDirectLocalMethod3EffectiveUploadMethod(), 3);
  await api.stopCompilation();
});

test('deferred contention: hard lazy generic stays queued behind running pair glass then commits safely', async () => {
  const helpers = loadMethod3BankOwnershipHelpers();
  const singleKey = 'single-point-v3/clear';
  const pairKey = 'point-pair-v3-v4/clear';
  const specialized = { id: 'fake-specialized-hold' };
  const pairGeneric = { id: 'fake-pair-bank-generic-direct' };

  // While single-point still owns receipts, keep-playing may use specialized.
  assert.equal(helpers.shouldInstall({
    canonicalBankKey: singleKey, activeBankKey: singleKey,
    drawAllowed: true, pipeline: specialized,
  }), true);

  // Simulate relief commit to pair: clear ownership; pair generic stays authoritative.
  let canonicalBankKey = null;
  let epoch = 2;
  assert.equal(helpers.shouldInstall({
    canonicalBankKey, activeBankKey: pairKey,
    drawAllowed: true, pipeline: specialized,
  }), false);
  assert.equal(pairGeneric.id, 'fake-pair-bank-generic-direct');

  // In-flight lazy generic started under single-point must not publish after commit.
  assert.equal(helpers.stillOwns({
    generationKey: singleKey, canonicalBankKey, activeBankKey: pairKey,
    epoch: 1, completionEpoch: epoch,
  }), false);

  // Rollback restores single-point ownership for a fresh epoch only.
  canonicalBankKey = singleKey;
  epoch = 3;
  assert.equal(helpers.stillOwns({
    generationKey: singleKey, canonicalBankKey, activeBankKey: singleKey,
    epoch: 1, completionEpoch: epoch,
  }), false, 'pre-rollback completion remains stale');
  assert.equal(helpers.stillOwns({
    generationKey: singleKey, canonicalBankKey, activeBankKey: singleKey,
    epoch, completionEpoch: epoch,
  }), true);
});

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
  assert.match(beginBody, /isCoreReady\(\)/);
  assert.match(beginBody, /method3BlocksCanonical/);
  assert.match(beginBody, /frame\.skipSceneRender = true/);
  assert.match(beginBody, /frame\.primaryViewCount = 0/);
  assert.match(beginBody, /consumeReliefPublication\?\.\(true\)/);
  assert.match(beginBody, /lazyPrimaryTransmission && proPipelines\.publishTransmission\(!frame\.skipSceneRender\)/);
  assert.match(pipelinesSource, /function publishTransmission\(realFrame\)/);
  assert.match(pipelinesSource, /transmissionPreparation\.publish\(realFrame\)/);
  assert.match(pipelinesSource, /if \(!transmissionPreparation \|\| !pipelines\.glass\) return false/);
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

test('resolver: specialized bootstrap pending does not invent hold-last-frame', () => {
  const resolve = loadKeepPlayingResolver();
  const pending = resolve({
    optedIn: true,
    requestedMethod: 3,
    ownerStatus: {
      drawAllowed: false,
      holdLastFrame: false,
      pending: 'specialized',
      pipeline: null,
      key: null,
      reason: 'specialized pending',
    },
    specializedPipeline: null,
  });
  assert.equal(pending.mode, 'pending');
  assert.equal(pending.drawAllowed, false);
  assert.equal(pending.holdLastFrame, false);
  assert.equal(pending.keepPlaying, false);
  assert.equal(pending.pending, 'specialized');
  assert.equal(pending.transition, 'pending');
});

function loadBeginFrameHost({
  rocketDirectMethod3 = true,
  coreReady = false,
  method3Publish = null,
  reliefPending = false,
  lazyPrimaryTransmission = false,
  transmissionPrepared = false,
} = {}) {
  const rhiSource = readFileSync(resolve(root, 'rhi/webgpu.js'), 'utf8');
  const method = rhiSource.slice(
    rhiSource.indexOf('      beginFrame(nextFrame)'),
    rhiSource.indexOf('      drawView(view)'),
  );
  const events = [];
  let reliefMarked = reliefPending;
  let ready = coreReady;
  let transmissionReady = false;
  let transmissionNeedsReal = transmissionPrepared;
  const context = {
    disposed: false,
    encoder: null,
    frame: null,
    // a377 receipt arm lives outside the extracted beginFrame slice; stub default-off.
    qaRocketFrameReceiptArmed: false,
    rocketDirectMethod3,
    primaryHitDiagnostics: false,
    stochasticSampleTick: 0,
    nextStochasticSampleTick: (tick) => (tick < 0xffffff ? tick + 1 : 1),
    adaptiveAerialOwner: {
      beginFrame(real) {
        events.push(['aerial', real]);
        return false;
      },
    },
    lazyPrimaryTransmission,
    transmissionObserver: null,
    transmissionObserverJob: null,
    transmissionSampleEncoder: null,
    needsTransmissionObservation: () => false,
    exposureMeter: { invalidate() { events.push('exposure'); } },
    abortTransmissionSample() {},
    primaryWater: false,
    primaryTransmission: true,
    worldGeometry: true,
    orbitalGeometry: true,
    cloudTransport: false,
    lazyCloudTransport: false,
    proPipelines: {
      publishDirectLocalShadowMethod(methodValue) {
        events.push(['method3', methodValue]);
        return method3Publish?.(methodValue) ?? {
          drawAllowed: false,
          holdLastFrame: false,
          keepPlaying: false,
          pending: 'specialized',
          effectiveMethod: null,
        };
      },
      consumeReliefPublication(realFrame) {
        events.push(['relief', realFrame]);
        if (typeof realFrame !== 'boolean') throw TypeError('Relief publication requires real-frame status');
        if (!reliefMarked) return false;
        if (!realFrame) throw Error('Relief publication requires a real scene packet');
        reliefMarked = false;
        return true;
      },
      publishCore() {
        events.push('publishCore');
        if (!ready) {
          ready = true;
          return true;
        }
        return false;
      },
      isCoreReady() { return ready; },
      publishTransmission(realFrame) {
        events.push(['transmission', realFrame]);
        if (typeof realFrame !== 'boolean') throw TypeError('Transmission publication requires real-frame status');
        if (!transmissionNeedsReal || transmissionReady) return false;
        if (!realFrame) return false;
        transmissionReady = true;
        transmissionNeedsReal = false;
        return true;
      },
      isTransmissionReady() { return transmissionReady; },
      needsTransmissionRealFrame() { return transmissionNeedsReal; },
      publishCloudTransport() { return false; },
      setCloudTransportDemand() {},
    },
    device: { createCommandEncoder() { events.push('encoder'); return {}; } },
    targets: { beginFrame() { events.push('targets'); } },
    gpuTimer: null,
    characterPass: null,
    rigidPass: null,
    rocketPlumePass: null,
    localFogPass: null,
    staticSunPass: null,
    staticSunPreparation: null,
    staticSunSnapshot: null,
    grassPass: null,
    grassCover: null,
    refitPublication: null,
    overlayViews: [],
    ensureCloudAtmosphere() {},
  };
  vm.runInNewContext(`this.begin = ({${method}}).beginFrame;`, context);
  return {
    begin: (frame) => context.begin(frame),
    events,
    context,
    markRelief() { reliefMarked = true; },
    setCoreReady(value) { ready = value; },
  };
}

test('sequence: pending Direct + pending relief stays real preview', () => {
  const host = loadBeginFrameHost({
    coreReady: false,
    reliefPending: true,
    method3Publish: () => ({
      drawAllowed: false,
      holdLastFrame: false,
      keepPlaying: false,
      pending: 'specialized',
      effectiveMethod: null,
    }),
  });
  const frame = {
    skipSceneRender: false,
    shadowMethod: 3,
    primaryViewCount: 1,
    gravityBodyRadius: 6371000,
    frameAlpha: 0.2,
    resetMotionBlur: false,
  };
  assert.doesNotThrow(() => host.begin(frame));
  assert.equal(frame.skipSceneRender, false);
  assert.equal(frame.primaryViewCount, 1);
  assert.equal(frame.frameAlpha, 1);
  assert.equal(frame.resetMotionBlur, true);
  assert.ok(host.events.some((e) => e[0] === 'relief' && e[1] === true));
  assert.equal(host.events.includes('publishCore'), false);
  assert.ok(host.events.includes('encoder'));
});

test('sequence: first canonical frame waits for Direct then publishes coherent method', () => {
  let publish = () => ({
    drawAllowed: false,
    holdLastFrame: false,
    keepPlaying: false,
    pending: 'specialized',
    effectiveMethod: null,
  });
  const host = loadBeginFrameHost({
    coreReady: false,
    method3Publish: (method) => publish(method),
  });
  const preview = {
    skipSceneRender: false,
    shadowMethod: 3,
    primaryViewCount: 1,
    gravityBodyRadius: 6371000,
  };
  host.begin(preview);
  assert.equal(preview.skipSceneRender, false);
  assert.equal(host.events.includes('publishCore'), false);
  host.context.encoder = null;
  host.events.length = 0;
  publish = () => ({
    drawAllowed: true,
    holdLastFrame: false,
    keepPlaying: false,
    pending: null,
    effectiveMethod: 3,
    key: 'method3',
  });
  const canonical = {
    skipSceneRender: false,
    shadowMethod: 3,
    primaryViewCount: 1,
    gravityBodyRadius: 6371000,
    frameAlpha: 0.2,
    resetMotionBlur: false,
  };
  host.begin(canonical);
  assert.equal(canonical.skipSceneRender, false);
  assert.equal(canonical.shadowMethod, 3);
  assert.equal(canonical.requestedShadowMethod, 3);
  assert.ok(host.events.includes('publishCore'));
  assert.equal(host.context.proPipelines.isCoreReady(), true);
});

test('sequence: existing framegen skip never publishes Method3 or core', () => {
  const host = loadBeginFrameHost({
    coreReady: false,
    reliefPending: true,
    method3Publish: () => {
      throw new Error('must not publish Method3 on requested framegen skip');
    },
  });
  const frame = {
    skipSceneRender: true,
    shadowMethod: 3,
    primaryViewCount: 0,
    gravityBodyRadius: 6371000,
  };
  assert.throws(() => host.begin(frame), /Progressive core requires a real scene packet/);
  assert.equal(host.events.some((e) => e[0] === 'method3'), false);
  assert.equal(host.events.includes('publishCore'), false);
  assert.equal(host.events.some((e) => e[0] === 'relief'), false);
});

test('sequence: canonical Method3 hold defers relief and keeps diagnostics path', () => {
  const host = loadBeginFrameHost({
    coreReady: true,
    reliefPending: true,
    method3Publish: () => ({
      drawAllowed: false,
      holdLastFrame: true,
      keepPlaying: false,
      pending: 'generic',
      effectiveMethod: null,
    }),
  });
  const frame = {
    skipSceneRender: false,
    shadowMethod: 0,
    primaryViewCount: 2,
    gravityBodyRadius: 6371000,
  };
  assert.doesNotThrow(() => host.begin(frame));
  assert.equal(frame.skipSceneRender, true);
  assert.equal(frame.primaryViewCount, 0);
  assert.equal(host.events.some((e) => e[0] === 'relief'), false);
  assert.equal(host.events.includes('publishCore'), false);
  assert.ok(host.events.includes('encoder'));
});

test('sequence: Method3 hold skip publishes transmission false; next real frame publishes true', () => {
  const host = loadBeginFrameHost({
    coreReady: true,
    lazyPrimaryTransmission: true,
    transmissionPrepared: true,
    method3Publish: () => ({
      drawAllowed: false,
      holdLastFrame: true,
      keepPlaying: false,
      pending: 'generic',
      effectiveMethod: null,
    }),
  });
  const held = {
    skipSceneRender: false,
    shadowMethod: 0,
    primaryViewCount: 1,
    gravityBodyRadius: 6371000,
  };
  host.begin(held);
  assert.equal(held.skipSceneRender, true);
  assert.deepEqual(
    host.events.filter((e) => Array.isArray(e) && e[0] === 'transmission'),
    [['transmission', false]],
    'skipped/hold frame must not publish prepared transmission',
  );
  assert.equal(host.context.proPipelines.isTransmissionReady(), false);
  assert.equal(host.context.proPipelines.needsTransmissionRealFrame(), true);

  host.events.length = 0;
  host.context.encoder = null;
  // Resume with compatible method3 so the frame stays real.
  host.context.proPipelines.publishDirectLocalShadowMethod = (methodValue) => {
    host.events.push(['method3', methodValue]);
    return {
      drawAllowed: true,
      holdLastFrame: false,
      keepPlaying: false,
      pending: null,
      effectiveMethod: 3,
      key: 'method3',
    };
  };
  const real = {
    skipSceneRender: false,
    shadowMethod: 3,
    primaryViewCount: 1,
    gravityBodyRadius: 6371000,
    frameAlpha: 0.2,
    resetMotionBlur: false,
  };
  host.begin(real);
  assert.equal(real.skipSceneRender, false);
  assert.deepEqual(
    host.events.filter((e) => Array.isArray(e) && e[0] === 'transmission'),
    [['transmission', true]],
    'real frame publishes prepared transmission once',
  );
  assert.equal(host.context.proPipelines.isTransmissionReady(), true);
  assert.equal(real.frameAlpha, 1);
  assert.equal(real.resetMotionBlur, true);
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
