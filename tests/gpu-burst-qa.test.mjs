import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');

test('ordinary GPU burst requires explicit manual loopback profiling; production and automatic ordinary admission stay off', () => {
  const expression = source.match(/const gpuBurstQA = ([^;]+);/)[1];
  const decide = new Function('precisionQA', 'framePerfEnabled', 'location', `return ${expression}`);
  for (const precision of [false, true]) for (const perf of [false, true])
    assert.equal(decide(precision, perf, { hostname: 'localhost', search: '?gpuBurst=1' }), precision && perf);
  assert.equal(decide(true, true, { search: '' }), false);
  for (const hostname of ['localhost', '127.0.0.1', '[::1]', 'airengine.tech', '192.168.2.80', 'localhost.evil.test']) {
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
    for (const perf of [false, true]) for (const search of ['', '?gpuBurst=1', '?gpuBurst=1&gpuBurstStart=manual'])
      assert.equal(decide(false, perf, { hostname, search }), local && perf && search.includes('manual'));
  }
  const setup = source.indexOf('      setupPrecisionQA();');
  assert.match(source.slice(setup, setup + 230), /setupPrecisionQA\(\);\s*\}\s*\/\/[^\n]+\n\s*if \(gpuBurstQA\)/);
  assert.match(source, /if \(typeof rhi.waitForGpu !== 'function'\) throw Error/);
});

test('manual burst arms the existing render chain without scheduling a second chain', () => {
  const expression = source.match(/const gpuBurstManualQA = ([^;]+);/)[1];
  const decide = new Function('gpuBurstQA', 'location', `return ${expression}`);
  assert.equal(decide(false, { search: '?gpuBurstStart=manual' }), false);
  assert.equal(decide(true, { search: '?gpuBurstStart=manual' }), true);
  assert.equal(decide(true, { search: '' }), false);
  const start = source.indexOf("          const run = document.createElement('button');", source.indexOf('async function boot()'));
  const marker = '          document.body.append(run);';
  const text = source.slice(start, source.indexOf(marker, start) + marker.length);
  let click, button, removed = 0;
  const context = { gpuBurstStopped: true, gpuBurstFrames: 999, sceneClosed: false, status: {},
    captureGpuBurstProfile: () => ({ precisionQA: false, scene: 'earth' }),
    listenScene: (target, ...args) => target.addEventListener(...args),
    document: { createElement: () => ({ style: {}, addEventListener: (_, fn) => { click = fn; } }),
      body: { append: value => { button = value; } }, getElementById: () => ({ remove: () => removed++ }) },
    requestAnimationFrame: () => assert.fail('manual arm created another RAF'),
    setTimeout: () => assert.fail('manual arm created another timer'), render: () => assert.fail('manual arm rendered synchronously') };
  vm.runInNewContext(text, context);
  click(); click();
  assert.equal(context.gpuBurstStopped, false);
  assert.equal(context.gpuBurstFrames, 0);
  assert.equal(button.disabled, true);
  assert.equal(removed, 1);
  assert.equal(context.gpuBurstStartProfile.precisionQA, false);
  context.sceneClosed = true; context.gpuBurstStopped = true; context.gpuBurstFrames = 123;
  click(); assert.equal(context.gpuBurstFrames, 123);
});

test('profile snapshots preserve actual ordinary capabilities and never request new pipelines', () => {
  const start = source.indexOf('function captureGpuBurstProfile() {');
  const end = source.indexOf('\n}', start) + 2;
  const mutableSource = { active: 'single-point-v3' };
  const context = { sceneMode: 'earth', precisionQA: false, rhi: {
    getCoreCompilationStatus: () => ({ state: 'ready' }),
    getReliefSourceStatus: () => mutableSource,
    getTransmissionCompilationStatus: () => ({ state: 'unrequested' }),
    ensureReflectionPasses: () => assert.fail('observer changed pipeline demand'),
  } };
  vm.runInNewContext(source.slice(start, end), context);
  const snapshot = context.captureGpuBurstProfile();
  assert.equal(snapshot.precisionQA, false);
  assert.equal(snapshot.scene, 'earth');
  assert.equal(snapshot.relief.active, 'single-point-v3');
  mutableSource.active = 'pair-v4';
  assert.equal(snapshot.relief.active, 'single-point-v3', 'start snapshot cannot follow later publication');
  assert.equal(snapshot.transmission.state, 'unrequested');
  assert.equal(snapshot.reflections, null);
  assert.match(source, /profile: \{ start: gpuBurstStartProfile, end: captureGpuBurstProfile\(\) \}/);
});

test('burst scheduler fences after submission, bounds work, and stops on scene closure', async () => {
  const start = source.indexOf('  if (gpuBurstQA && !gpuBurstStopped)'), end = source.indexOf('  const rafNow', start);
  const text = source.slice(start, end);
  const events = [], status = {};
  let retire, rejectFence;
  const errors = [];
  const context = { gpuBurstQA: true, gpuBurstStopped: false, gpuBurstFrames: 0, GPU_BURST_FRAME_LIMIT: 2,
    sceneClosed: false, gpuBurstSubmitted: true, framePerf: null, document: { getElementById: () => status }, performance: { now: () => 1 },
    rhi: { waitForGpu: () => { events.push('fence'); return new Promise((resolve, reject) => { retire = resolve; rejectFence = reject; }); } },
    scheduleSceneFrame: () => events.push('raf'), scheduleSceneRenderTimer: () => events.push('timer'), render() {},
    console: { error: error => errors.push(error) } };
  const run = () => vm.runInNewContext(text, context);
  run(); events.push('submitted');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['submitted', 'fence']);
  retire(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['submitted', 'fence', 'timer']);
  run(); await new Promise(resolve => setImmediate(resolve)); retire();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(context.gpuBurstStopped, true); assert.equal(context.gpuBurstFrames, 2);
  assert.match(status.textContent, /COMPLETE.*not foreground\/browser FPS/);
  context.gpuBurstStopped = false; run(); await new Promise(resolve => setImmediate(resolve));
  const count = events.length; context.sceneClosed = true; retire(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.length, count);
  context.sceneClosed = false; run(); await new Promise(resolve => setImmediate(resolve));
  const statusBefore = status.textContent, eventsBefore = events.length;
  context.sceneClosed = true; rejectFence(Error('retired device'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.length, eventsBefore); assert.equal(status.textContent, statusBefore);
  assert.equal(context.gpuBurstStopped, false); assert.deepEqual(errors, []);
  context.sceneClosed = false; context.gpuBurstSubmitted = false;
  const framesBefore = context.gpuBurstFrames;
  run(); await new Promise(resolve => setImmediate(resolve)); retire();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(context.gpuBurstFrames, framesBefore);
  assert.equal(events.at(-1), 'timer');
  assert.match(source, /gpuBurstSubmitted = !skipSceneRender/);
});

test('scene abort removes all burst controls including a later-created report', () => {
  const start = source.indexOf("        sceneLifetime.signal.addEventListener('abort', () => {", source.indexOf("status.id = 'gpuBurstStatus'"));
  const end = source.indexOf('        }, { once: true });', start) + '        }, { once: true });'.length;
  assert.ok(start > 0);
  const removed = [], signal = new AbortController();
  vm.runInNewContext(source.slice(start, end), {
    sceneLifetime: signal,
    document: { getElementById: id => ({ remove: () => removed.push(id) }) },
  });
  signal.abort();
  assert.deepEqual(removed, ['gpuBurstStatus', 'gpuBurstRun', 'gpuBurstReport']);
});
