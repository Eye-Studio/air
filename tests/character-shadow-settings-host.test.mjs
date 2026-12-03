import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {chooseReliefSourcePolicy} from '../env/browser/relief-source-policy.mjs';

const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const startupPolicy = source.slice(source.indexOf('function shouldUseProgressiveCore('), source.indexOf('\nfunction createSceneScope()'));
const init = source.match(/async function initRHI\(\) \{[\s\S]*?\n\}/)?.[0];
const update = source.match(/function updateCharacterShadowBackendStatus\(\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(init && update);
const policy = { window: {} };
vm.createContext(policy);
vm.runInContext(readFileSync(new URL('../engine/render/character-shadow-backend.js', import.meta.url), 'utf8'), policy);

async function start({ requested = 'cpu', rocketMission = false, search = '', sceneMode = 'lab-room',
  precisionQA = false, framePerfEnabled = false, adaptive = false, reliefGlobal, water = false, transmission = false,
  hostname = 'localhost' } = {}) {
  const requests = [], status = { textContent: '' }, diagnosticToggle = {};
  const context = { URLSearchParams, location: { search, hostname }, sceneClosed: false, rhiCreationPromise: null, rhi: null,
    primaryHitDiagnostics: false, precisionQA, framePerfEnabled, ACTIVE_SCENE: sceneMode, updateCorePreparation: null,
    enableStereo:false, graphicsCompare:{state:{enabled:false}},
    adaptiveAtmosphereCheckbox:{checked:adaptive},
    globalReliefPayload: null,
    document: { getElementById: () => diagnosticToggle, documentElement: { lang: 'en' } },
    MAX_SPHERES: 32, MAX_BOXES: 32, MAX_LINE_LIGHTS: 8, groundTextureURL: null, nightTextureURL: null,
    labTextureURLs: [], orbitalRing: null, waterBodies: water?[{}]:[], sceneObjects: [], forcePrimaryTransmission: transmission,
    sceneMode, cloudLayer: { enabled: false }, planetReliefPolicy: { global: reliefGlobal??(sceneMode === 'earth' && !rocketMission) },
    forceWorldGeometry: false, forceGlossyPass: false, enableReflections: true,
    reflectionBlurMethod: 0, forceIndirectPass: false, sceneLifetime: new AbortController(),
    characterShadowBackendSelect: { value: requested }, characterShadowBackendStatus: status, rocketMission,
    bootRunStep() {}, updateRHIStatus() {}, resize() {}, syncCharacterMeshToRHI() {},
    framePerf: null, forceResetAccumulation: false, lastRhiTerrainTileKey: '', window: {
      EngineCharacterShadowBackend: policy.window.EngineCharacterShadowBackend,
      EngineAtmosphereQueryBudget: {DEFAULT_ERROR:1e-4},
      EngineReliefSourcePolicy: {choose:chooseReliefSourcePolicy},
      EngineProgressiveCoreStatus: { resolveAttach: () => () => () => {} },
      EngineTransmissionStatus: { attach: () => () => {} },
      EngineSettingsLocale: { translate: key => key, getLanguage: () => 'en' },
      async createRHI(_canvas, options) { requests.push(options); return { backend: 'webgpu', characterGpuRefit: options.characterGpuRefit }; },
    }, canvas: {},
  };
  vm.createContext(context);
  vm.runInContext(`${startupPolicy}\n${init}\n${update}`, context);
  await context.initRHI();
  return { context, options: requests[0], status, diagnosticToggle };
}

test('actual browser init passes persisted actor GPU choice as typed RHI capability', async () => {
  for (const requested of ['cpu','gpu']) {
    const { options, status } = await start({ requested });
    assert.equal(options.characterGpuRefit, requested === 'gpu');
    assert.match(status.textContent, requested === 'gpu' ? /GPU/ : /CPU/);
  }
});

test('adaptive atmosphere setting stays on Earth and Orbit requires local dry profiling',async()=>{
  assert.equal((await start({sceneMode:'earth',adaptive:true})).options.adaptiveAerialField,true);
  for(const sceneMode of ['lab-room','orbit','lake'])assert.equal((await start({sceneMode,adaptive:true})).options.adaptiveAerialField,false);
  for(const patch of [{sceneMode:'earth',adaptive:false},{sceneMode:'earth',adaptive:true,rocketMission:true},
    {sceneMode:'earth',adaptive:true,precisionQA:true}])assert.equal((await start(patch)).options.adaptiveAerialField,false);
  assert.equal((await start({sceneMode:'earth',framePerfEnabled:true,search:'?framePerf=1&aerialAuto=1'})).options.adaptiveAerialField,true);
  const orbit = { sceneMode: 'orbit', reliefGlobal: true, framePerfEnabled: true,
    search: '?framePerf=1&aerialAuto=1' };
  assert.equal((await start(orbit)).options.adaptiveAerialField, true);
  for (const patch of [{ hostname: 'airengine.tech' }, { reliefGlobal: false },
    { water: true }, { transmission: true }, { precisionQA: true }, { framePerfEnabled: false }]) {
    assert.equal((await start({ ...orbit, ...patch })).options.adaptiveAerialField, false);
  }
});
test('bounded atmosphere is enabled for dry terrain Earth/Rocket, not unrelated or explicit opt-out entries',async()=>{
  for(const rocketMission of [false,true])assert.equal((await start({sceneMode:'earth',reliefGlobal:true,rocketMission})).options.atmosphereQueryBudget,1e-4);
  for(const patch of [
    {sceneMode:'earth',reliefGlobal:false},{sceneMode:'earth',water:true},{sceneMode:'earth',transmission:true},
    {sceneMode:'earth',precisionQA:true},{sceneMode:'earth',search:'?atmosphereQueryBudget=0'},
    ...['orbit','forest','lab-room','lake'].map(sceneMode=>({sceneMode,reliefGlobal:true})),
  ])assert.equal((await start(patch)).options.atmosphereQueryBudget,0);
});

test('Orbit atmosphere budget is opt-in only on a dry local profiling route', async () => {
  const qa = { sceneMode: 'orbit', reliefGlobal: true, framePerfEnabled: true,
    search: '?framePerf=1&orbitAtmosphereBudgetQA=1' };
  assert.equal((await start(qa)).options.atmosphereQueryBudget, 1e-4);
  for (const patch of [{ hostname: 'airengine.tech' }, { framePerfEnabled: false },
    { precisionQA: true }, { water: true }, { transmission: true },
    { search: qa.search + '&atmosphereQueryBudget=0' }]) {
    assert.equal((await start({ ...qa, ...patch })).options.atmosphereQueryBudget, 0);
  }
});

test('Rocket atmosphere budget is opt-in only for local dry profiling', async () => {
  const qa = { sceneMode: 'rocket', reliefGlobal: true, framePerfEnabled: true,
    search: '?framePerf=1&rocketAtmosphereBudgetQA=1' };
  assert.equal((await start(qa)).options.atmosphereQueryBudget, 1e-4);
  for (const patch of [{ hostname: 'airengine.tech' }, { framePerfEnabled: false },
    { precisionQA: true }, { water: true }, { transmission: true }, { reliefGlobal: false },
    { search: '?framePerf=1' }, { search: qa.search + '&atmosphereQueryBudget=0' }]) {
    assert.equal((await start({ ...qa, ...patch })).options.atmosphereQueryBudget, 0);
  }
});

test('only explicit local profiled QA values override the renderer primary sky policy', async () => {
  for (const precisionQA of [false, true]) for (const framePerfEnabled of [false, true]) {
    for (const value of [null, '0', '1', 'true', 'invalid']) {
      const search = value === null ? '' : `?proPrimarySkyMiss=${value}`;
      const { options } = await start({ precisionQA, framePerfEnabled, search });
      assert.equal(options.proPrimarySkyMiss,
        precisionQA && framePerfEnabled && ['0', '1'].includes(value) ? value === '1' : undefined,
        JSON.stringify({ precisionQA, framePerfEnabled, value }));
    }
  }
});

test('actual browser RHI admits Earth relief but not unrelated scene defaults', async () => {
  assert.equal((await start({ sceneMode: 'earth' })).options.globalRelief, true);
  for (const sceneMode of ['lab-room', 'lake', 'orbit']) {
    assert.equal((await start({ sceneMode })).options.globalRelief, false);
  }
  assert.equal((await start({ sceneMode: 'earth', rocketMission: true })).options.globalRelief, false);
});

test('asynchronous GPU fallback resets accumulation and refreshes the actual owner status', async () => {
  const { context, status, options } = await start({ requested: 'gpu' });
  context.rhi = { characterGpuRefit: false, characterGpuRefitFailure: 'GPU status 1' };
  options.onCharacterShadowFallback();
  assert.equal(context.forceResetAccumulation, true);
  assert.match(status.textContent, /full mesh on CPU/);
});

test('actorless rocket never admits GPU character pipelines even with saved GPU or diagnostic override', async () => {
  for (const search of ['', '?characterGpuRefit=1', '?characterGpuRefit=0']) {
    const { options, status } = await start({ requested: 'gpu', rocketMission: true, search });
    assert.equal(options.characterGpuRefit, false);
    assert.match(status.textContent, /No character/);
  }
});

test('legacy override retains both signs for actor scenes but invalid values do not override settings', async () => {
  assert.equal((await start({ requested: 'cpu', search: '?characterGpuRefit=1' })).options.characterGpuRefit, true);
  assert.equal((await start({ requested: 'gpu', search: '?characterGpuRefit=0' })).options.characterGpuRefit, false);
  assert.equal((await start({ requested: 'cpu', search: '?characterGpuRefit=invalid' })).options.characterGpuRefit, false);
});

test('status follows actual RHI owner, not a pending next-entry select value', async () => {
  const { context, status } = await start({ requested: 'gpu' });
  context.characterShadowBackendSelect.value = 'cpu';
  context.updateCharacterShadowBackendStatus();
  assert.match(status.textContent, /Character shadows: GPU/);
  context.rhi = null;
  context.updateCharacterShadowBackendStatus();
  assert.match(status.textContent, /start with the scene/);
});

test('failed GPU owner reports exact CPU fallback and exposes its reason without changing selection', async () => {
  const { context, status, diagnosticToggle } = await start({ requested: 'gpu' });
  context.rhi = { characterGpuRefit: false, characterGpuRefitFailure: 'pipeline rejected' };
  context.updateCharacterShadowBackendStatus();
  assert.match(status.textContent, /full mesh on CPU/);
  assert.equal(status.title, 'pipeline rejected');
  assert.equal(context.characterShadowBackendSelect.value, 'gpu');
  assert.equal(diagnosticToggle.checked, false);
  assert.equal(diagnosticToggle.disabled, true);
  context.rhi = null;
  context.updateCharacterShadowBackendStatus();
  assert.equal(status.title, '');
});

test('normal setting changes clear only the legacy URL override for the next entry', () => {
  const listener = source.match(/listenScene\(characterShadowBackendSelect, 'change', \(\) => \{[\s\S]*?\n\}\);/)?.[0];
  assert.ok(listener);
  let change, replacement, updates = 0;
  const context = { URL, location: { href: 'https://localhost/ground/?scene=lab-room&characterGpuRefit=1&framePerf=1' },
    listenScene: (target, ...args) => target.addEventListener(...args),
    history: { replaceState: (_state, _title, url) => { replacement = url; } },
    characterShadowBackendSelect: { addEventListener: (_name, callback) => { change = callback; } },
    updateCharacterShadowBackendStatus: () => updates++,
  };
  vm.runInNewContext(listener, context);
  change();
  assert.equal(replacement, 'https://localhost/ground/?scene=lab-room&framePerf=1');
  assert.equal(updates, 1);
});
