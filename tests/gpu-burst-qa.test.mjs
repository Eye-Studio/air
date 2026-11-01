import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');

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
    rhi: {}, framePerf: null, solarComparisonQA: null,
    gpuBurstSolarSelection: null, gpuBurstSolarStable: true,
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
  context.gpuBurstStopped = true;
  context.rhi.getSolarSkyComparisonStatus = () => ({capture:{state:'mapping'}});
  click(); assert.equal(context.gpuBurstStopped, true);
  context.rhi.getSolarSkyComparisonStatus = () => ({});
  context.rhi.getSolarSkyTimingStatus = () => ({requested:'candidate',actual:'canonical'});
  click(); assert.equal(context.gpuBurstStopped, true);
  context.sceneClosed = true; context.gpuBurstStopped = true; context.gpuBurstFrames = 123;
  click(); assert.equal(context.gpuBurstFrames, 123);
});

test('burst scheduler fences after submission, bounds work, and stops on scene closure', async () => {
  const start = source.indexOf('  if (gpuBurstQA && !gpuBurstStopped)'), end = source.indexOf('  const rafNow', start);
  const text = source.slice(start, end);
  const events = [], status = {};
  let retire, rejectFence;
  const errors = [];
  const context = { gpuBurstQA: true, gpuBurstStopped: false, gpuBurstFrames: 0, GPU_BURST_FRAME_LIMIT: 2,
    gpuBurstSolarSelection: null, gpuBurstSolarStable: true, solarComparisonQA: null,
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

test('final-frame input changes invalidate burst selection stability', async () => {
  const start=source.indexOf('  if (gpuBurstQA && !gpuBurstStopped)'),end=source.indexOf('  const rafNow',start);
  let selection={actual:'canonical',geometryRevision:1},retire,report;
  const context={gpuBurstQA:true,gpuBurstStopped:false,gpuBurstFrames:0,GPU_BURST_FRAME_LIMIT:1,
    gpuBurstSolarSelection:selection,gpuBurstSolarStable:true,solarComparisonQA:null,sceneClosed:false,gpuBurstSubmitted:true,
    rhi:{getSolarSkyTimingStatus:()=>selection,waitForGpu:()=>new Promise(resolve=>{retire=resolve;})},
    framePerf:{snapshot:()=>({})},document:{getElementById:()=>null,createElement:()=>({style:{}}),body:{append:n=>{report=n;}}},
    performance:{now:()=>1},scheduleSceneFrame(){},render(){},console:{error:assert.fail}};
  vm.runInNewContext(source.slice(start,end),context);
  await new Promise(resolve=>setImmediate(resolve));
  selection={actual:'canonical',geometryRevision:2};retire();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(JSON.parse(report.textContent).selectionStable,false);
});
