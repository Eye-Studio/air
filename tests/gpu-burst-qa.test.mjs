import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8').replace(/\r\n/g,'\n');

test('GPU burst is explicit loopback precision QA only, never ordinary scene admission', () => {
  const expression = source.match(/const gpuBurstQA = ([^;]+);/)[1];
  const decide = new Function('precisionQA', 'framePerfEnabled', 'location', `return ${expression}`);
  for (const precision of [false, true]) for (const perf of [false, true])
    assert.equal(decide(precision, perf, { search: '?gpuBurst=1' }), precision && perf);
  assert.equal(decide(true, true, { search: '' }), false);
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
    rhi:{getCoreCompilationStatus:()=>({state:'ready'}),getReflectionCompilationStatus:()=>({base:'ready'})},
    listenScene: (target, ...args) => target.addEventListener(...args),
    document: { createElement: () => ({ style: {}, addEventListener: (_, fn) => { click = fn; } }),
      body: { append: value => { button = value; } }, getElementById: () => ({ remove: () => removed++ }) },
    requestAnimationFrame: () => assert.fail('manual arm created another RAF'),
    setTimeout: () => assert.fail('manual arm created another timer'), render: () => assert.fail('manual arm rendered synchronously') };
  vm.runInNewContext(text, context);
  context.rhi.getCoreCompilationStatus=()=>({state:'preview'});click();
  assert.equal(context.gpuBurstStopped,true);assert.equal(context.gpuBurstFrames,999);
  context.rhi.getCoreCompilationStatus=()=>({state:'ready'});
  context.rhi.getReflectionCompilationStatus=()=>({base:'compiling'});click();
  assert.equal(context.gpuBurstStopped,true);assert.equal(context.gpuBurstFrames,999);
  context.rhi.getReflectionCompilationStatus=()=>({base:'ready'});
  click(); click();
  assert.equal(context.gpuBurstStopped, false);
  assert.equal(context.gpuBurstFrames, 0);
  assert.equal(button.disabled, true);
  assert.equal(removed, 1);
  context.sceneClosed = true; context.gpuBurstStopped = true; context.gpuBurstFrames = 123;
  click(); assert.equal(context.gpuBurstFrames, 123);
});

test('burst scheduler fences after submission, bounds work, and stops on scene closure', async () => {
  const start = source.indexOf('  if (gpuBurstQA && !gpuBurstStopped\n'), end = source.indexOf('  const rafNow', start);
  const text = source.slice(start, end);
  const events = [], status = {};
  let retire, rejectFence;
  const errors = [];
  const context = { gpuBurstQA: true, gpuBurstStopped: false, gpuBurstFrames: 0, GPU_BURST_FRAME_LIMIT: 2,
    sceneClosed: false, gpuBurstSubmitted: true, gpuBurstFencePending: false, framePerf: null, document: { getElementById: () => status }, performance: { now: () => 1 },
    rhi: {getCoreCompilationStatus:()=>({state:'ready'}),getReflectionCompilationStatus:()=>({base:'ready'}),
      waitForGpu: () => { events.push('fence'); return new Promise((resolve, reject) => { retire = resolve; rejectFence = reject; }); } },
    scheduleSceneFrame: () => events.push('raf'), scheduleSceneRenderTimer: () => events.push('timer'),
    scheduleSceneFencedBurst: () => events.push('fenced'), render() {},
    console: { error: error => errors.push(error) } };
  const run = () => vm.runInNewContext(text, context);
  context.rhi.getCoreCompilationStatus=()=>({state:'preview'});run();
  assert.deepEqual(events,['raf']);assert.equal(context.gpuBurstFencePending,false);
  events.length=0;context.rhi.getCoreCompilationStatus=()=>({state:'ready'});
  run(); events.push('submitted');
  assert.equal(context.gpuBurstFencePending,true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['submitted', 'fence']);
  retire(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(context.gpuBurstFencePending,false);
  assert.deepEqual(events, ['submitted', 'fence', 'fenced']);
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

test('external RAF cannot fork a burst while a submitted frame fence is outstanding',()=>{
  const start=source.indexOf('function render(timeMs) {');
  const end=source.indexOf('  updateCloudTransportStatus();',start);
  assert.ok(start>0&&end>start);
  for(const active of [false,true])for(const pending of [false,true]){
    const context={sceneClosed:false,gpuBurstQA:true,gpuBurstStopped:!active,gpuBurstFencePending:pending};
    vm.createContext(context);
    vm.runInContext(source.slice(start,end)+'return "admitted";\n}',context);
    assert.equal(context.render(0),active&&pending?undefined:'admitted');
  }
});

test('fenced QA continuation is deduplicated, asynchronous and abort-aware without a timer or RAF',()=>{
  const start=source.indexOf('let sceneBurstContinuationPending = false;');
  const end=source.indexOf('const rendererClosures',start);
  assert.ok(start>0&&end>start);
  const jobs=[],renders=[];
  const context={sceneClosed:false,gpuBurstStopped:false,queueMicrotask:fn=>jobs.push(fn),
    performance:{now:()=>123},render:time=>renders.push(time)};
  vm.createContext(context);vm.runInContext(source.slice(start,end),context);
  context.scheduleSceneFencedBurst();context.scheduleSceneFencedBurst();
  assert.equal(jobs.length,1);assert.equal(renders.length,0);
  jobs.shift()();assert.deepEqual(renders,[123]);
  context.scheduleSceneFencedBurst();context.gpuBurstStopped=true;jobs.shift()();
  assert.deepEqual(renders,[123]);context.scheduleSceneFencedBurst();assert.equal(jobs.length,0);
  context.gpuBurstStopped=false;context.scheduleSceneFencedBurst();context.sceneClosed=true;jobs.shift()();
  assert.deepEqual(renders,[123]);context.scheduleSceneFencedBurst();assert.equal(jobs.length,0);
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
