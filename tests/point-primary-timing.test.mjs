import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { setImmediate as tick } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { attachPointPrimaryQA } from '../env/browser/point-primary-qa.mjs';
import { createSubmittedPointViewKey } from '../engine/render/submitted-point-view-key.mjs';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const rhiSource = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const route = '?framePerf=1&gpuBurst=1&pointPrimary=1&gpuBurstStart=manual';

test('point burst requires strict local manual route, never precision/public/duplicate admission', () => {
  const start = app.indexOf('const pointBurstParams ='), end = app.indexOf('const gpuBurstQA =', start);
  const decide = (hostname, search, precisionQA = false) => vm.runInNewContext(
    app.slice(start, end) + '\npointBurstQA', { URLSearchParams, precisionQA, location: { hostname, search } });
  for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.equal(decide(host, route), true);
  for (const host of ['airengine.tech', 'localhost.evil', '::1', '']) assert.equal(decide(host, route), false);
  assert.equal(decide('localhost', route, true), false);
  for (const key of ['framePerf', 'gpuBurst', 'pointPrimary', 'gpuBurstStart']) {
    const p = new URLSearchParams(route);
    p.delete(key); assert.equal(decide('localhost', '?' + p), false, key + ' absent');
    p.set(key, '0'); assert.equal(decide('localhost', '?' + p), false, key + ' invalid');
    assert.equal(decide('localhost', route + '&' + key + '=1'), false, key + ' duplicate');
  }
  for (const suffix of ['&qa=', '&qa=planet-space']) assert.equal(decide('localhost', route + suffix), false);
});

function host() {
  const dom = new JSDOM('<body><div id="gpuBurstStatus"></div><pre id="gpuBurstReport"></pre></body>');
  const document = dom.window.document, status = document.getElementById('gpuBurstStatus');
  const events = [], point = { enabled: true, qualifiedPixels: 12, generation: 'live-point-1' };
  const source = { current: 'single-point-v3', requested: null };
  const uniforms = Array(124).fill(0); uniforms[0] = 7; uniforms[1] = 5; uniforms[7] = 65;
  const submitted = { generation: 1, width: 7, height: 5,
    view: { x: 0, y: 0, width: 7, height: 5, uniforms, source: 'single-point-v3', sourceFrame: [] } };
  const context = { document, status, pointBurstQA: true, precisionQA: false,
    window: { EnginePointPrimaryQA: { viewKey: createSubmittedPointViewKey } },
    pointBurstSceneHeld: false, pointBurstWorldStart: null,
    gpuBurstQA: true, gpuBurstManualQA: true, gpuBurstStopped: true, gpuBurstFrames: 999,
    pointBurstSelection: null, pointBurstStable: true, pointBurstEpoch: null, pointBurstTime: 0, lastTimeMs: 4200, sceneClosed: false,
    postPrevCamera: hostPose(), pointBurstPhysicsResult: { playerGrounded: true, contacts: [{ playerHit: true }] }, pointBurstFrozenPhysics: null,
    cameraMode: 'ball', fov: 50, freeCamPos: { x: 1, y: 2, z: 3 }, freeCamForward: { x: 0, y: 0, z: -1 },
    freeCamRight: { x: 1, y: 0, z: 0 }, freeCamUp: { x: 0, y: 1, z: 0 }, renderWidth: 7, renderHeight: 5,
    enableStereo: false, graphicsCompare: { state: { enabled: false } },
    rhi: { getPrimaryPointSeedStatus: () => ({ ...point }), getReliefSourceStatus: () => ({ ...source }),
      getSubmittedPrimaryView: () => structuredClone(submitted),
      getReflectionCompilationStatus: () => ({ base: 'ready', glossy: 'idle', indirect: 'ready' }),
      getCoreCompilationStatus: () => ({ state: 'ready' }), needsAerialRealFrame: () => false,
      getAerialFieldStatus: () => ({ enabled: false }), beginGpuTimingEpoch() { events.push('epoch'); return 1; },
      waitForGpu: async () => {}, waitForGpuTiming: async () => {} },
    framePerf: { resetPresentationSamples() { events.push('reset'); }, snapshot() { events.push('snapshot'); return { samples: 1 }; } },
    listenScene: (target, event, callback) => target.addEventListener(event, callback),
    requestAnimationFrame: () => assert.fail('extra RAF'), setTimeout: () => assert.fail('extra timer'),
    bootRunStep: async (_label, work) => work(), setupPrecisionQA() { events.push('precision-setup'); },
    sceneLifetime: new AbortController(),
  };
  const snapshotStart = app.indexOf('function pointBurstSnapshot()'), snapshotEnd = app.indexOf('\nconst scope =', snapshotStart);
  vm.createContext(context); vm.runInContext(app.slice(snapshotStart, snapshotEnd), context);
  return { context, point, source, submitted, events, document, status, close: () => dom.window.close() };
}

function manual(f) {
  const start = app.indexOf("          const run = document.createElement('button');", app.indexOf('async function boot()'));
  const marker = '            document.body.append(resume);';
  const end = app.indexOf('          }', app.indexOf(marker, start) + marker.length) + '          }'.length;
  assert.ok(start > 0 && end > start);
  vm.runInContext(app.slice(start, end), f.context);
  return () => f.document.getElementById('gpuBurstRun').click();
}

test('ordinary point route installs manual controls without precision scene setup', async () => {
  const f = host();
  try {
    const warmup = app.indexOf("await bootRunStep('Boot · reflection pipeline warmup'", app.indexOf('async function boot()'));
    const start = app.lastIndexOf('\n    if (precisionQA', warmup);
    const end = app.indexOf("    if (precisionQA && framePerfEnabled", warmup);
    assert.ok(start > 0 && end > start);
    await vm.runInContext('(async () => {' + app.slice(start, end) + '})()', f.context);
    assert.ok(f.document.getElementById('gpuBurstRun'), 'ordinary !precisionQA point burst must have a reachable start button');
    assert.equal(f.events.includes('precision-setup'), false);
  } finally { f.close(); }
});

test('manual readiness rejects unsupported views and pending pipelines before epoch/reset', () => {
  const mutations = [f => { f.context.cameraMode = 'follow'; }, f => { f.context.enableStereo = true; },
    f => { f.context.pointBurstPhysicsResult = null; },
    ...[null, {}, { generation: 2 }].map(frame => f => { f.context.rhi.getSubmittedPrimaryView = () => frame; }),
    ...[null, undefined, {}].map(pose => f => { f.context.postPrevCamera = pose; }),
    ...Object.keys(hostPose()).flatMap(key => [NaN, Infinity, -Infinity, null, undefined].map(value => f => {
      f.context.postPrevCamera[key] = value;
    })),
    ...[0, NaN, Infinity].map(time => f => { f.context.lastTimeMs = time; }),
    ...[0, -1, 180].map(fov => f => { f.context.postPrevCamera.fov = fov; }),
    f => { f.context.graphicsCompare.state.enabled = true; }, f => { f.point.qualifiedPixels = 0; },
    f => { f.point.enabled = false; }, f => { f.context.rhi.getPrimaryPointSeedStatus = () => null; },
    f => { f.context.rhi.getCoreCompilationStatus = () => ({ state: 'compiling' }); },
    f => { f.context.rhi.needsAerialRealFrame = () => true; },
    ...['preparing', 'error'].map(state => f => {
      f.context.rhi.getAerialFieldStatus = () => ({ automatic: { requested: true, state } });
    }),
    ...['base', 'glossy', 'indirect'].flatMap(key => ['compiling', 'error'].map(state => f => {
      f.context.rhi.getReflectionCompilationStatus = () => ({ base: 'ready', glossy: 'idle', indirect: 'idle', [key]: state });
    }))];
  for (const mutate of mutations) {
    const f = host();
    try { const click = manual(f); mutate(f); click(); assert.equal(f.context.gpuBurstStopped, true);
      assert.deepEqual(f.events, []); assert.match(f.status.textContent, /Wait for ready/);
    } finally { f.close(); }
  }
});

function hostPose() {
  return { x: 11, y: 12, z: 13, fx: 0, fy: 0, fz: -1, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, fov: 65 };
}

test('held private scene skips physics roundtrips and motion constraints between batches too', () => {
  const start = app.indexOf("  const terrainMotion = ACTIVE_SCENE === 'earth'"), end = app.indexOf('  if (terrainMotion)', start);
  assert.ok(start > 0 && end > start);
  for (const pointBurstQA of [false, true]) for (const pointBurstSceneHeld of [false, true]) {
    let calls = 0;
    const frozen = { playerGrounded: true, contacts: [] }, actual = { playerGrounded: false, contacts: [] };
    const context = { pointBurstQA, gpuBurstQA: true, pointBurstSceneHeld, pointBurstFrozenPhysics: frozen,
      pointBurstPhysicsResult: null, ACTIVE_SCENE: 'earth', terrainPatch: {},
      spheres: [{ pos: { x: 1, y: 2, z: 3 } }], physicsArgs: { dt: 0 },
      physicsEngine: { stepPlayer() { calls++; return actual; } } };
    const value = vm.runInNewContext(app.slice(start, end) + '\n({physicsResult,terrainMotion,pointBurstPhysicsResult})', context);
    const active = pointBurstQA && pointBurstSceneHeld;
    assert.equal(calls, active ? 0 : 1);
    assert.equal(value.physicsResult, active ? frozen : actual);
    assert.equal(value.terrainMotion === null, active);
    assert.equal(value.pointBurstPhysicsResult, pointBurstQA && !pointBurstSceneHeld ? actual : null);
  }
});

test('manual arm requires an epoch, captures source/camera selection, resets samples once and blocks reentry', () => {
  for (const enabled of [true, false]) {
    const f = host();
    try {
      f.point.enabled = enabled; if (!enabled) f.point.qualifiedPixels = 0;
      const click = manual(f);
      f.context.rhi.beginGpuTimingEpoch = () => null;
      click(); assert.equal(f.context.gpuBurstStopped, true); assert.deepEqual(f.events, []);
      assert.match(f.status.textContent, /timestamps required/);
      f.context.rhi.beginGpuTimingEpoch = () => { f.events.push('epoch'); return 4; };
      click(); click();
      assert.deepEqual(f.events, ['epoch', 'reset']); assert.equal(f.context.pointBurstEpoch, 4);
      assert.equal(f.context.gpuBurstStopped, false); assert.equal(f.context.gpuBurstFrames, 0);
      assert.equal(f.context.pointBurstSelection.source.current, 'single-point-v3');
      assert.equal(f.context.pointBurstSelection.resource.enabled, enabled);
      assert.equal(f.context.pointBurstTime, 4.2);
      assert.equal(f.context.pointBurstSelection.shaderTime, 4.2);
      assert.equal(f.context.pointBurstSelection.cameraMode, 'ball');
      assert.deepEqual(f.context.pointBurstSelection.gpuCamera, createSubmittedPointViewKey(f.submitted));
      assert.equal(f.context.pointBurstFrozenPhysics.playerGrounded, true);
      assert.equal(f.context.pointBurstFrozenPhysics.contacts.length, 0);
      f.context.freeCamPos.x = 99;
      assert.deepEqual({ ...f.context.pointBurstWorldStart }, hostPose());
      f.context.postPrevCamera.x = 88;
      assert.equal(f.context.pointBurstWorldStart.x, 11, 'CPU witness is an owned snapshot');
      assert.equal(f.context.pointBurstSceneHeld, true);
      assert.equal(f.document.getElementById('gpuBurstResume').disabled, true);
      assert.equal(f.document.getElementById('gpuBurstReport'), null);
    } finally { f.close(); }
  }
});

test('manual point burst also accepts a finite committed free-camera view', () => {
  const f = host();
  try {
    f.context.cameraMode = 'free'; manual(f)();
    assert.equal(f.context.gpuBurstStopped, false);
    assert.equal(f.context.pointBurstSelection.cameraMode, 'free');
    assert.equal(f.context.pointBurstWorldStart.x, 11);
  } finally { f.close(); }
});

test('selection detects submitted GPU/source mutation, not CPU witness or unused free camera', () => {
  const start = app.indexOf('  if (gpuBurstQA && !gpuBurstStopped)'), end = app.indexOf('    Promise.resolve()', start);
  assert.ok(start > 0 && end > start);
  for (const key of [...Object.keys(hostPose()), 'source', 'gpuCamera', 'sourceFrame', 'generation', 'freeCamPos']) {
    const f = host();
    try {
      manual(f)();
      if (key === 'source') f.source.current = 'full';
      else if (key === 'gpuCamera') f.submitted.view.uniforms[5] = Math.fround(1 + 2 ** -23);
      else if (key === 'sourceFrame') f.submitted.view.sourceFrame = Array(32).fill(1);
      else if (key === 'generation') f.submitted.generation++;
      else if (key === 'freeCamPos') f.context.freeCamPos.x++;
      else f.context.postPrevCamera[key]++;
      vm.runInContext(app.slice(start, end) + '\n}', f.context);
      assert.equal(f.context.pointBurstStable, !['source', 'gpuCamera', 'sourceFrame', 'generation'].includes(key), key);
    } finally { f.close(); }
  }
});

test('point burst awaits final map drain and reports changed source selection without certifying workload', async () => {
  const f = host(), gpu = deferred(), maps = deferred();
  try {
    const click = manual(f); click(); f.context.gpuBurstSubmitted = true; f.context.GPU_BURST_FRAME_LIMIT = 1;
    const timeExpression = app.match(/const time = ([^;]+);/)[1];
    const shaderTime = timeMs => { f.context.timeMs = timeMs; return vm.runInContext(timeExpression, f.context); };
    assert.equal(shaderTime(9000), 4.2, 'running batch keeps arm-time shader clock');
    f.context.rhi.waitForGpu = () => { f.events.push('gpu'); return gpu.promise; };
    f.context.rhi.waitForGpuTiming = () => { f.events.push('maps'); return maps.promise; };
    f.context.scheduleSceneFrame = () => f.events.push('raf');
    f.context.scheduleSceneRenderTimer = () => f.events.push('timer');
    f.context.console = { error: error => assert.fail(String(error)) };
    f.source.current = 'full';
    f.context.postPrevCamera.x = 88;
    const start = app.indexOf('  if (gpuBurstQA && !gpuBurstStopped)'), end = app.indexOf('  const rafNow', start);
    vm.runInContext(app.slice(start, end), f.context);
    await tick(); assert.equal(f.context.gpuBurstFrames, 0); assert.equal(f.events.at(-1), 'gpu');
    gpu.resolve(); await tick();
    assert.equal(f.events.at(-1), 'maps'); assert.equal(f.context.gpuBurstStopped, false);
    assert.equal(f.document.getElementById('gpuBurstReport'), null);
    maps.resolve(); await tick();
    const report = JSON.parse(f.document.getElementById('gpuBurstReport').textContent);
    assert.equal(report.frames, 1); assert.equal(report.gpuTimingEpoch, 1);
    assert.equal(report.selection.source.current, 'single-point-v3'); assert.equal(report.selectionEnd.source.current, 'full');
    assert.equal(report.selectionStable, false); assert.equal(report.workloadCertified, false);
    assert.equal(report.cpuWorldPoseWitness.start.x, 11); assert.equal(report.cpuWorldPoseWitness.end.x, 88);
    assert.ok(f.events.indexOf('maps') < f.events.indexOf('snapshot')); assert.equal(f.context.gpuBurstStopped, true);
    assert.equal(shaderTime(9000), 4.2, 'completed batch keeps held shader time');
    const frozenPhysics = f.context.pointBurstFrozenPhysics;
    const resume = f.document.getElementById('gpuBurstResume');
    assert.equal(resume.disabled, false);
    f.context.lastTimeMs = 9500;
    assert.equal(f.document.getElementById('gpuBurstRun').disabled, false, 'completion enables rearm');
    click();
    assert.equal(f.context.gpuBurstStopped, false);
    assert.equal(f.context.pointBurstTime, 4.2);
    assert.equal(f.context.pointBurstSelection.shaderTime, 4.2);
    assert.equal(f.context.pointBurstFrozenPhysics, frozenPhysics);
    assert.equal(f.context.pointBurstSelection.source.current, 'full');
    assert.equal(f.context.pointBurstStable, true);
    assert.equal(shaderTime(12000), 4.2, 'rearm preserves clock until explicit resume');
    resume.disabled = false; resume.click();
    assert.equal(f.context.pointBurstSceneHeld, true, 'active batch cannot release even if button is forced enabled');
    assert.equal(f.events.filter(event => event === 'reset').length, 2);
    f.context.gpuBurstFrames = 0;
    vm.runInContext(app.slice(start, end), f.context); await tick();
    assert.equal(f.context.gpuBurstStopped, true);
    resume.click();
    assert.equal(f.context.pointBurstSceneHeld, false);
    assert.equal(f.context.pointBurstFrozenPhysics, null);
    assert.equal(shaderTime(12000), 12);
    f.context.lastTimeMs = 12500;
    f.context.pointBurstPhysicsResult = { playerGrounded: false, contacts: [{ playerHit: false }] };
    click();
    assert.equal(f.context.pointBurstTime, 12.5);
    assert.equal(f.context.pointBurstFrozenPhysics.playerGrounded, false);
    assert.notEqual(f.context.pointBurstFrozenPhysics, frozenPhysics);
  } finally { f.close(); }
});

test('simulation freeze is limited to precision or held point scene; busy toggles cannot mutate renderer', () => {
  const condition = app.match(/if \((precisionQA \|\| pointBurstQA[^\n]+)\) dt = 0;/)[1];
  const freeze = new Function('precisionQA', 'pointBurstQA', 'gpuBurstQA', 'pointBurstSceneHeld', `let dt=.02; if (${condition}) dt=0; return dt;`);
  for (const active of [false, true]) for (const stopped of [false, true]) {
    assert.equal(freeze(false, true, active, stopped), active && stopped ? 0 : .02);
    assert.equal(freeze(false, false, active, stopped), .02);
  }
  assert.equal(freeze(true, false, false, true), 0);
  const f = host(), signal = new AbortController(); let writes = 0;
  try {
    const control = attachPointPrimaryQA({ location: { hostname: 'localhost', search: route }, document: f.document,
      signal: signal.signal, isBusy: () => !f.context.gpuBurstStopped,
      rhi: { getPrimaryPointSeedStatus: () => ({ enabled: true }), setPrimaryPointSeedEnabled() { writes++; } } });
    f.context.gpuBurstStopped = false;
    const input = f.document.querySelector('input'); input.checked = false;
    input.dispatchEvent(new f.document.defaultView.Event('change'));
    assert.equal(writes, 0); assert.equal(input.checked, true);
    f.context.gpuBurstStopped = true; f.context.pointBurstSceneHeld = true;
    input.checked = false; input.dispatchEvent(new f.document.defaultView.Event('change'));
    assert.equal(writes, 1, 'completed held scene permits A/B point toggle');
    control.dispose();
  } finally { signal.abort(); f.close(); }
});

function timerHost(passTiming = false) {
  const start = rhiSource.indexOf('  const FRAME_GPU_TIMING_SLOTS'), end = rhiSource.indexOf('async function createWebGPURHI');
  const context = { window: {}, GPUBufferUsage: { QUERY_RESOLVE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8 }, GPUMapMode: { READ: 1 } };
  vm.runInNewContext(rhiSource.slice(start, end), context);
  const maps = [], samples = [], readbacks = [];
  const device = { createQuerySet: () => ({ destroy() {} }), createBuffer(descriptor) {
    const buffer = { mapAsync() { const pending = deferred(); maps.push(pending); return pending.promise; },
      getMappedRange(_offset, bytes) { return new BigUint64Array(Array.from({ length: bytes / 8 }, (_, i) => BigInt(i) * 1000000n)).buffer; },
      unmap() {}, destroy() {} };
    if (descriptor.label.includes('readback')) readbacks.push(buffer);
    return buffer;
  } };
  const raw = { beginComputePass: () => ({ end() {} }), resolveQuerySet() {}, copyBufferToBuffer() {} };
  const timer = context.window.EngineWebGPUFrameTiming.createGpuFrameTimer({ device, slotCount: 2, passTiming, onSample: value => samples.push(value) });
  const encoder = timer.wrapEncoder(raw);
  const submit = () => { timer.beginEncoder(encoder); if (passTiming) encoder.beginComputePass({ label: 'Trace' }).end();
    const slot = timer.endEncoder(encoder); timer.afterSubmit(slot); return slot; };
  return { timer, encoder, submit, maps, samples, readbacks };
}

test('RHI timing API delegates drain/epoch and rejects busy mutation before resetting the timer', async () => {
  const start = rhiSource.indexOf('      waitForGpuTiming()'), end = rhiSource.indexOf('      get characterGpuRefitFailure', start);
  assert.ok(start > 0 && end > start);
  const mapping = deferred(); let resets = 0, busy = false;
  const context = { gpuTimer: null, mutableRigidResources() { if (busy) throw Error('idle renderer required'); } };
  vm.createContext(context);
  vm.runInContext('this.api = ({' + rhiSource.slice(start, end) + '});', context);
  assert.equal(context.api.beginGpuTimingEpoch(), null); await context.api.waitForGpuTiming();
  context.gpuTimer = { drain: () => mapping.promise, resetEpoch: () => ++resets };
  assert.equal(context.api.waitForGpuTiming(), mapping.promise);
  assert.equal(context.api.beginGpuTimingEpoch(), 1);
  busy = true; assert.throws(() => context.api.beginGpuTimingEpoch(), /idle renderer/); assert.equal(resets, 1);
  mapping.resolve(); await context.api.waitForGpuTiming();
});

test('real timer epoch zero keeps emitted schema unchanged; delayed old-epoch samples are suppressed', async () => {
  for (const passTiming of [false, true]) {
    const f = timerHost(passTiming);
    f.submit(); f.maps[0].resolve(); await f.timer.drain();
    assert.deepEqual(Object.keys(f.samples[0]).sort(), passTiming ? ['gpuFrameMs', 'gpuPassMs', 'gpuPassTruncated'] : ['gpuFrameMs']);
    assert.equal(f.samples[0].gpuFrameMs, 1);
    f.submit(); assert.equal(f.timer.resetEpoch(), 1); f.submit();
    f.maps[1].resolve(); await tick(); assert.equal(f.samples.length, 1);
    f.maps[2].resolve(); await f.timer.drain(); assert.equal(f.samples.length, 2);
    assert.equal(f.samples[1].gpuTimingEpoch, 1); assert.equal(f.timer.busyCount(), 0);
    f.timer.beginEncoder(f.encoder); assert.throws(() => f.timer.resetEpoch(), /idle encoder/);
    f.timer.cancelActive(); assert.equal(f.timer.resetEpoch(), 2);
    f.timer.dispose(); assert.throws(() => f.timer.resetEpoch(), /live idle/);
  }
});

test('real timer drain awaits every mapping including rejection/disposal and releases slots', async () => {
  const f = timerHost(); f.submit(); f.submit();
  let settled = false; const drain = f.timer.drain().then(() => { settled = true; });
  f.maps[0].reject(Error('mapping rejected')); await tick();
  assert.equal(settled, false); assert.equal(f.timer.busyCount(), 1); assert.equal(f.samples.length, 0);
  f.maps[1].resolve(); await drain;
  assert.equal(settled, true); assert.equal(f.timer.busyCount(), 0); assert.equal(f.samples.length, 1);
  f.submit(); f.timer.dispose(); let retired = false;
  const retiredDrain = f.timer.drain().then(() => { retired = true; });
  await tick(); assert.equal(retired, false);
  f.maps[2].resolve(); await retiredDrain; assert.equal(f.samples.length, 1);
});
