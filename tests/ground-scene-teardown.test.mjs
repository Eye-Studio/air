import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { setImmediate as tick } from 'node:timers/promises';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const lifecycle = app.slice(app.indexOf('let rhi = null;'), app.indexOf('let renderWidth = 1;'));
const init = app.slice(app.indexOf('async function initRHI()'), app.indexOf('async function syncCharacterMeshToRHI()'));
const cloudStatus = app.match(/function updateCloudTransportStatus\(\) \{[\s\S]*?\n\}/)[0];

function host() {
  const listeners = new Map(), tasks = [], calls = [], cleanups = [];
  let resolveRhi;
  const pending = new Promise(resolve => { resolveRhi = resolve; });
  const context = {
    AbortController,
    URL, URLSearchParams, location: { search: '', href: 'https://localhost/ground/?scene=lab-room' },
    characterShadowBackendSelect: { value: 'cpu', addEventListener() {} },
    characterShadowBackendStatus: { textContent: '' }, rocketMission: false,
    window: { EngineSettingsLocale: { translate: key => key, getLanguage: () => 'en' }, EngineSceneMenu: { trackTeardown: promise => cleanups.push(promise) }, addEventListener: (name, callback) => listeners.set(name, callback), createRHI: () => { calls.push('create'); return pending; } },
    document: { exitPointerLock: () => calls.push('unlock'), getElementById: () => ({ remove() {}, closest: () => null, addEventListener() {} }) },
    audioLayer: { dispose: () => calls.push('audio') },
    setTimeout: callback => tasks.push(callback), console,
    setBootLoaderVisible: value => calls.push(['loader', value]),
    updateRHIStatus: value => calls.push(['status', value]), canvas: {}, MAX_SPHERES: 1, MAX_BOXES: 1, MAX_LINE_LIGHTS: 1,
    groundTextureURL: null, nightTextureURL: null, labTextureURLs: {}, proRender: true,
    orbitalRing: null, waterBodies: [], sceneObjects: [], forcePrimaryTransmission: false,
    precisionQA: false, framePerfEnabled: false,
    sceneMode: 'lab-room', cloudLayer: { enabled: false }, observedCloudCapability: false, forceWorldGeometry: false, planetReliefPolicy: { global: false, fine: false },
    forceGlossyPass: false, forceIndirectPass: false, enableReflections: true, reflectionBlurMethod: 0,
    framePerf: null, planetImagery: null, planetReliefStream: null, planetCameraRelief: null, terrainStream: null,
    bootRunStep() {}, resize: () => calls.push('resize'), syncCharacterMeshToRHI: () => calls.push('upload'),
  };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../engine/render/character-shadow-backend.js', import.meta.url), 'utf8'), context);
  vm.runInContext(`${lifecycle}\nlet lastRhiTerrainTileKey;\n${cloudStatus}\n${init}\nthis.api = { initRHI, getRhi: () => rhi,
    setTerrainOwners(owner, child, camera = null) { planetReliefStream = owner; terrainStream = child; planetCameraRelief = camera; } };`, context);
  return { ...context, listeners, tasks, calls, cleanups, resolveRhi };
}

test('a closed scene cannot start RHI creation after a delayed boot step', async () => {
  const state = host();
  state.listeners.get('air:return-to-menu')();
  await state.api.initRHI();
  assert.ok(!state.calls.includes('create'));
  assert.ok(!state.calls.some(call => Array.isArray(call) && call[0] === 'status' && call[1] === 'starting...'));
});

test('return during pending RHI creation never publishes a renderer or resumes scene boot', async () => {
  const state = host();
  const boot = state.api.initRHI();
  state.listeners.get('air:return-to-menu')();
  state.listeners.get('air:return-to-menu')();
  let disposed = 0;
  state.resolveRhi({ backend: 'WebGPU', dispose: () => disposed++ });
  await tick();
  assert.equal(disposed, 0, 'device destruction must yield before touching the GPU');
  assert.ok(state.tasks.length > 0);
  state.tasks.splice(0).forEach(callback => callback());
  await boot;
  await Promise.all(state.cleanups);
  assert.equal(disposed, 1);
  assert.equal(state.api.getRhi(), null);
  assert.equal(state.calls.filter(call => call === 'audio').length, 1);
  assert.ok(state.calls.some(call => Array.isArray(call) && call[0] === 'status' && call[1] === 'Inactive: scene closed'));
  assert.ok(!state.calls.includes('resize') && !state.calls.includes('upload'));
});

test('return with a live renderer detaches it immediately and disposes exactly once', async () => {
  const state = host();
  let disposed = 0;
  state.resolveRhi({ backend: 'WebGPU', dispose: () => disposed++ });
  await state.api.initRHI();
  assert.ok(state.api.getRhi());
  state.listeners.get('air:return-to-menu')();
  state.listeners.get('air:return-to-menu')();
  assert.equal(state.api.getRhi(), null);
  assert.equal(disposed, 0);
  state.tasks.splice(0).forEach(callback => callback());
  await tick();
  assert.equal(disposed, 1);
});

test('menu exit disposes the planetary residency owner once, not its child stream twice', () => {
  const state = host();
  let owner = 0, child = 0, camera = 0;
  state.api.setTerrainOwners({ dispose() { owner++; } }, { dispose() { child++; } }, { dispose() { camera++; } });
  state.listeners.get('air:return-to-menu')();
  state.listeners.get('air:return-to-menu')();
  assert.equal(owner, 1);
  assert.equal(child, 0);
  assert.equal(camera, 1);
});
