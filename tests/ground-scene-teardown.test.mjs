import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { setImmediate as tick } from 'node:timers/promises';
import {chooseReliefSourcePolicy} from '../env/browser/relief-source-policy.mjs';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const startupPolicy = app.slice(app.indexOf('function shouldUseProgressiveCore('), app.indexOf('\nfunction createSceneScope()'));
const lifecycle = app.slice(app.indexOf('let rhi = null;'), app.indexOf('let renderWidth = 1;'));
const init = app.slice(app.indexOf('async function initRHI()'), app.indexOf('async function syncCharacterMeshToRHI()'));
const cloudStatus = app.match(/function updateCloudTransportStatus\(\) \{[\s\S]*?\n\}/)[0];

function host() {
  const listeners = new Map(), tasks = [], calls = [], cleanups = [];
  const frames = new Map(), cancelledFrames = [], cancelledTimers = [];
  let nextFrame = 0;
  let resolveRhi;
  const pending = new Promise(resolve => { resolveRhi = resolve; });
  const context = {
    primaryHitDiagnostics: false, ACTIVE_SCENE: 'lab-room',
    initialReliefPublication: null,
    skyWavefrontRequested: false,
    scope: { closed: false },
    AbortController, EventTarget, Event,
    URL, URLSearchParams, location: { hostname:'localhost', search: '', href: 'https://localhost/ground/?scene=lab-room' },
    globalReliefPayload:null,
    characterShadowBackendSelect: { value: 'cpu', addEventListener() {} },
    characterShadowBackendStatus: { textContent: '' }, rocketMission: false,
    window: { EngineSettingsLocale: { translate: key => key, getLanguage: () => 'en' }, EngineSceneMenu: { trackTeardown: promise => cleanups.push(promise) }, addEventListener: (name, callback) => listeners.set(name, callback), createRHI: () => { calls.push('create'); return pending; } },
    document: { exitPointerLock: () => calls.push('unlock'), getElementById: () => ({ remove() {}, closest: () => null, addEventListener() {} }) },
    audioLayer: { dispose: () => calls.push('audio') },
    setTimeout: callback => { tasks.push(callback); return tasks.length - 1; },
    clearTimeout: id => { cancelledTimers.push(id); },
    requestAnimationFrame: callback => { const id = nextFrame++; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => { cancelledFrames.push(id); frames.delete(id); },
    performance: { now: () => 123 }, render: time => calls.push(['render', time]), console,
    setBootLoaderVisible: value => calls.push(['loader', value]),
    updateRHIStatus: value => calls.push(['status', value]), canvas: {}, MAX_SPHERES: 1, MAX_BOXES: 1, MAX_LINE_LIGHTS: 1,
    groundTextureURL: null, nightTextureURL: null, labTextureURLs: {}, proRender: true,
    orbitalRing: null, waterBodies: [], sceneObjects: [], forcePrimaryTransmission: false,
    precisionQA: false, framePerfEnabled: false, enableStereo: false, graphicsCompare: {state:{enabled:false}},
    sceneMode: 'lab-room', cloudLayer: { enabled: false }, observedCloudCapability: false, forceWorldGeometry: false, planetReliefPolicy: { global: false, fine: false },
    forceGlossyPass: false, forceIndirectPass: false, enableReflections: true, reflectionBlurMethod: 0,
    framePerf: null, physicsEngine: null, planetImagery: null, planetReliefStream: null, planetCameraRelief: null, terrainStream: null,
    bootRunStep() {}, resize: () => calls.push('resize'), syncCharacterMeshToRHI: () => calls.push('upload'),
  };
  context.window.EngineReliefSourcePolicy={choose:chooseReliefSourcePolicy};
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../engine/render/character-shadow-backend.js', import.meta.url), 'utf8'), context);
  vm.runInContext(`${startupPolicy}\n${lifecycle}\nlet lastRhiTerrainTileKey;\n${cloudStatus}\n${init}\nthis.api = { initRHI, getRhi: () => rhi,
    scheduleSceneFrame, scheduleSceneRenderTimer, listenScene,
    setPhysicsOwner(owner) { physicsEngine = owner; },
    setTerrainOwners(owner, child, camera = null) { planetReliefStream = owner; terrainStream = child; planetCameraRelief = camera; } };`, context);
  return { ...context, listeners, tasks, calls, cleanups, resolveRhi, frames, cancelledFrames, cancelledTimers };
}

test('scene abort removes real input and settings listeners and rejects late registration', () => {
  const state = host(), target = new EventTarget();
  let input = 0, settings = 0;
  state.api.listenScene(target, 'input', () => input++, { passive: false });
  state.api.listenScene(target, 'settings', () => settings++, true);
  target.dispatchEvent(new Event('input')); target.dispatchEvent(new Event('settings'));
  assert.equal(input, 1); assert.equal(settings, 1);
  state.listeners.get('air:return-to-menu')();
  target.dispatchEvent(new Event('input')); target.dispatchEvent(new Event('settings'));
  state.api.listenScene(target, 'input', () => input++);
  target.dispatchEvent(new Event('input'));
  assert.equal(input, 1); assert.equal(settings, 1);
});

test('all scene-owned listeners use abort lifetime, except the menu-only bootstrap', () => {
  // Abort cleanup must not register with its own signal. Verify each explicit
  // once-only cleanup rather than counting it as an unowned input listener.
  const abortObservers = app.match(/sceneLifetime\.signal\.addEventListener\('abort',[\s\S]*?\}, \{ once: true \}\);/g) || [];
  assert.equal(abortObservers.length, 2);
  const withoutAbortObserver = app.replaceAll("sceneLifetime.signal.addEventListener('abort',", 'sceneAbortObserver(');
  const declarations = withoutAbortObserver.match(/addEventListener\(/g) || [];
  assert.equal((app.match(/sceneLifetime\.signal\.addEventListener\('abort',/g) || []).length, abortObservers.length);
  assert.equal(declarations.length, 2, 'only menu-only bootstrap and scene helper register directly');
  const removed = [], sceneLifetime = new AbortController();
  vm.runInNewContext(abortObservers.join('\n'), { sceneLifetime,
    document: { getElementById: id => ({ remove() { removed.push(id); } }) },
    capture: { remove() { removed.push('specularWorkloadCapture'); } },
    result: { remove() { removed.push('specularWorkloadReport'); } },
  });
  assert.deepEqual(removed, []);
  sceneLifetime.abort(); sceneLifetime.abort();
  assert.deepEqual(removed, ['gpuBurstStatus', 'gpuBurstRun', 'gpuBurstReport',
    'specularWorkloadCapture', 'specularWorkloadReport']);
  const helper = app.slice(app.indexOf('function listenScene('), app.indexOf('let sceneFrameRequest'));
  const received = [];
  const scope = vm.createContext({ sceneClosed: false, sceneLifetime: new AbortController() });
  vm.runInContext(helper + ';this.listen = listenScene;', scope);
  scope.listen({ addEventListener: (...args) => received.push(args) }, 'touchstart', () => {}, { passive: false });
  assert.equal(received[0][2].passive, false);
  assert.equal(received[0][2].signal, scope.sceneLifetime.signal);
});

test('menu exit cancels pending frame and timer including zero-valued handles', () => {
  const state = host();
  state.api.scheduleSceneFrame(); state.api.scheduleSceneFrame();
  state.api.scheduleSceneRenderTimer(); state.api.scheduleSceneRenderTimer();
  assert.equal(state.frames.size, 1); assert.equal(state.tasks.length, 1);
  const lateFrame = state.frames.get(0), lateTimer = state.tasks[0];
  state.listeners.get('air:return-to-menu')();
  assert.deepEqual(state.cancelledFrames, [0]);
  assert.deepEqual(state.cancelledTimers, [0]);
  lateFrame(10); lateTimer();
  state.api.scheduleSceneFrame(); state.api.scheduleSceneRenderTimer();
  assert.equal(state.frames.size, 0); assert.equal(state.tasks.length, 1);
  assert.ok(!state.calls.some(call => Array.isArray(call) && call[0] === 'render'));
});

test('live scene callbacks release scheduling ownership before rendering', () => {
  const state = host();
  state.api.scheduleSceneFrame(); state.frames.get(0)(17);
  state.api.scheduleSceneFrame(); assert.ok(state.frames.has(1));
  state.api.scheduleSceneRenderTimer(); state.tasks[0]();
  state.api.scheduleSceneRenderTimer(); assert.equal(state.tasks.length, 2);
  assert.deepEqual(state.calls.filter(call => Array.isArray(call) && call[0] === 'render'), [['render',17], ['render',123]]);
});

test('all ordinary and diagnostic render scheduling uses scene-owned handles', () => {
  assert.equal((app.match(/requestAnimationFrame\(/g) || []).length, 1);
  assert.ok(!app.includes('requestAnimationFrame(render)'));
  assert.ok(!app.includes('setTimeout(() => render('));
  assert.match(app, /function render\(timeMs\) \{\s*if \(sceneClosed\) return;\s*updateCloudTransportStatus\(\);/);
});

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

test('menu exit detaches physics immediately and includes its single retirement in the close barrier',async()=>{
 const state=host();let destroyed=0;
 state.api.setPhysicsOwner({dispose(){destroyed++;}});
 state.listeners.get('air:return-to-menu')();state.listeners.get('air:return-to-menu')();
 assert.equal(state.physicsEngine,null);assert.equal(destroyed,0);
 await Promise.all(state.cleanups);assert.equal(destroyed,1);
});

test('late Jolt readiness cannot read or publish closed scene status',async()=>{
 let resolve;const pending=new Promise(r=>{resolve=r;});
 const start=app.indexOf('    const joltOk = await physicsEngine.loadJolt();');
 const end=app.indexOf('    terrainActivation.active = true;',start);
 const context=vm.createContext({sceneClosed:false,physicsEngine:{loadJolt:()=>pending,getStatus:()=>assert.fail('closed status read')}});
 const job=vm.runInContext(`(async()=>{${app.slice(start,end)}return 'continued';})()`,context);
 context.sceneClosed=true;resolve(true);assert.equal(await job,undefined);
});

test('late regional stream is disposed instead of installed into a closed scene',async()=>{
 let resolve,destroyed=0;const pending=new Promise(r=>{resolve=r;});
 const start=app.indexOf('        const createdTerrainStream = await window.EngineBrowserTerrainStream.create({');
 const end=app.indexOf('\n      } catch (error)',start);
 assert.ok(start>0&&end>start);
 const context=vm.createContext({sceneClosed:false,terrainStream:null,terrainPatch:{},gravityBody:{center:{},radius:1},
  globalReliefPayload:null,ensurePlanetReliefStreams:()=>assert.fail('closed stream publication'),
  window:{EngineBrowserTerrainStream:{create:()=>pending},fetch(){} }});
 const job=vm.runInContext(`(async()=>{${app.slice(start,end)}})()`,context);
 context.sceneClosed=true;resolve({dispose(){destroyed++;}});await job;
 assert.equal(destroyed,1);assert.equal(context.terrainStream,null);
});
