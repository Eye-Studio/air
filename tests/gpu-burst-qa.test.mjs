import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const meshPolicyStart = source.indexOf('function shouldUseMeshGpuBurst(');
const meshPolicy = new Function('return '+source.slice(meshPolicyStart, source.indexOf('function createSceneScope()',meshPolicyStart)))();
function burstContext(context) {
  for(const [key,value] of Object.entries({primaryPlanetScheduler:null,primaryGpuBurstSelection:()=>null,
    gpuBurstPrimarySelection:null,gpuBurstPrimaryStable:true,gpuBurstTimingEpoch:null}))
    if(!Object.hasOwn(context,key))context[key]=value;
  return context;
}

test('point seed timing cannot certify preview, missing coverage or unfinished reflections',()=>{
  const start=source.indexOf("          const run = document.createElement('button');",source.indexOf('async function boot()'));
  const end=source.indexOf('          document.body.append(run);',start)+'          document.body.append(run);'.length;
  for(const failure of [null,'coverage','core','reflection','timestamps']){
    let click; const events=[];
    const context=burstContext({gpuBurstStopped:true,sceneClosed:false,gpuBurstFrames:123,status:{},
      cameraMode:'free',enableStereo:false,graphicsCompare:{state:{enabled:false}},
      gpuBurstSolarSelection:null,gpuBurstSolarStable:true,
      rhi:{getPrimaryPlanetSeedStatus:()=>({mode:'point',enabled:true,qualifiedPixels:failure==='coverage'?0:64}),
        getCoreCompilationStatus:()=>({state:failure==='core'?'compiling':'ready'}),
        getReflectionCompilationStatus:()=>({base:failure==='reflection'?'compiling':'ready'}),
        beginGpuTimingEpoch(){events.push('epoch');return failure==='timestamps'?null:7;}},
      framePerf:{resetPresentationSamples(){events.push('reset');}},solarComparisonQA:null,
      listenScene(_,__,fn){click=fn;},document:{createElement:()=>({style:{}}),body:{append(){}},getElementById:()=>null}});
    vm.runInNewContext(source.slice(start,end),context); click();
    assert.equal(context.gpuBurstStopped,failure!==null);
    assert.equal(events.includes('reset'),failure===null);
  }
});
test('primary-only burst does not require or permit aggregate mesh flags',()=>{
  const search='?framePerf=1&planetPrimary=1&primaryMeshControlQA=1&gpuBurst=1&gpuBurstStart=manual';
  assert.equal(meshPolicy({scene:'earth',hostname:'localhost',search}),true);
  for(const key of ['framePerf','planetPrimary','primaryMeshControlQA','gpuBurst','gpuBurstStart']){
    const p=new URLSearchParams(search);p.delete(key);
    assert.equal(meshPolicy({scene:'earth',hostname:'localhost',search:'?'+p}),false);
    const q=new URLSearchParams(search);q.append(key,q.get(key));
    assert.equal(meshPolicy({scene:'earth',hostname:'localhost',search:'?'+q}),false);
  }
  for(const suffix of ['&planetMesh=1','&planetMeshExclusive=1','&qa=planet-shadows'])
    assert.equal(meshPolicy({scene:'earth',hostname:'localhost',search:search+suffix}),false);
  assert.equal(meshPolicy({scene:'earth',hostname:'airengine.tech',search}),false);
});

test('primary burst gates readiness and timestamps; starts a fresh epoch before reset',()=>{
  const start=source.indexOf("          const run = document.createElement('button');",source.indexOf('async function boot()'));
  const end=source.indexOf('          document.body.append(run);',start)+'          document.body.append(run);'.length;
  for(const failure of [null,'camera','stereo','cover','core','reflection','timestamps']){
    let click;const events=[];
    const primary={enabled:false,generation:'g',meshes:258};
    const context=burstContext({gpuBurstStopped:true,sceneClosed:false,gpuBurstFrames:123,status:{},
      primaryPlanetScheduler:{status:()=>({state:failure==='cover'?'preparing':'installed'})},
      cameraMode:failure==='camera'?'ball':'free',enableStereo:failure==='stereo',graphicsCompare:{state:{enabled:false}},
      primaryGpuBurstSelection:()=>primary,gpuBurstSolarSelection:null,gpuBurstSolarStable:true,
      rhi:{getCoreCompilationStatus:()=>({state:failure==='core'?'compiling':'ready'}),
        getReflectionCompilationStatus:()=>({base:failure==='reflection'?'compiling':'ready'}),
        beginGpuTimingEpoch(){events.push('epoch');return failure==='timestamps'?null:7;}},
      framePerf:{resetPresentationSamples(){events.push('reset');}},solarComparisonQA:null,
      listenScene(_,__,fn){click=fn;},document:{createElement:()=>({style:{}}),body:{append(){}},getElementById:()=>null}});
    vm.runInNewContext(source.slice(start,end),context);click();
    assert.equal(context.gpuBurstStopped,failure!==null);
    if(failure===null){assert.deepEqual(events,['epoch','reset']);assert.equal(context.gpuBurstTimingEpoch,7);assert.equal(context.gpuBurstPrimarySelection,primary);}
    else assert.equal(events.includes('reset'),false);
  }
});

test('report waits for final timestamp readback and invalidates final primary view change',async()=>{
  const start=source.indexOf('  if (gpuBurstQA && !gpuBurstStopped)'),end=source.indexOf('  const rafNow',start);
  let finishMap,report,selection={enabled:true,view:1};
  const context=burstContext({gpuBurstQA:true,gpuBurstStopped:false,gpuBurstFrames:0,GPU_BURST_FRAME_LIMIT:1,
    gpuBurstSolarSelection:null,gpuBurstSolarStable:true,solarComparisonQA:null,sceneClosed:false,gpuBurstSubmitted:true,
    gpuBurstPrimarySelection:selection,primaryGpuBurstSelection:()=>selection,
    rhi:{waitForGpu:()=>Promise.resolve(),waitForGpuTiming:()=>new Promise(resolve=>{finishMap=resolve;})},
    framePerf:{snapshot:()=>({})},document:{getElementById:()=>null,createElement:()=>({style:{}}),body:{append:n=>{report=n;}}},
    scheduleSceneFrame(){},scheduleSceneRenderTimer(){},console:{error:assert.fail}});
  vm.runInNewContext(source.slice(start,end),context);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(report,undefined);assert.equal(context.gpuBurstFrames,0);
  selection={enabled:true,view:2};finishMap();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(JSON.parse(report.textContent).primarySelectionStable,false);
});

test('GPU burst remains explicit precision QA or strictly gated manual loopback mesh-world QA', () => {
  const expression = source.match(/const gpuBurstQA = ([^;]+);/)[1];
  const evaluate = new Function('precisionQA', 'framePerfEnabled', 'location', 'ACTIVE_SCENE', 'shouldUseMeshGpuBurst', `return ${expression}`);
  const decide = (precision,perf,location) => evaluate(precision,perf,location,'earth',meshPolicy);
  for (const precision of [false, true]) for (const perf of [false, true])
    assert.equal(decide(precision, perf, { search: '?gpuBurst=1' }), precision && perf);
  assert.equal(decide(true, true, { search: '' }), false);
  assert.match(source, /if \(typeof rhi.waitForGpu !== 'function'\) throw Error/);
});

test('ordinary Earth burst requires all explicit mesh flags and never runs on public hosts or other scenes',()=>{
  const search='?framePerf=1&planetMesh=1&planetMeshExclusive=1&gpuBurst=1&gpuBurstStart=manual';
  assert.equal(meshPolicy({scene:'earth',hostname:'localhost',search}),true);
  for(const scene of ['lab-room','orbit','rocket','lake'])assert.equal(meshPolicy({scene,hostname:'localhost',search}),false);
  for(const hostname of ['airengine.tech','192.168.2.80','example.com'])assert.equal(meshPolicy({scene:'earth',hostname,search}),false);
  for(const key of ['framePerf','planetMesh','planetMeshExclusive','gpuBurst','gpuBurstStart']){
    const p=new URLSearchParams(search);p.delete(key);assert.equal(meshPolicy({scene:'earth',hostname:'localhost',search:'?'+p}),false);
    const q=new URLSearchParams(search);q.append(key,q.get(key));assert.equal(meshPolicy({scene:'earth',hostname:'localhost',search:'?'+q}),false);
  }
  assert.equal(meshPolicy({scene:'earth',hostname:'localhost',search:search+'&qa=planet-shadows'}),false);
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
  vm.runInNewContext(text, burstContext(context));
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
  const run = () => vm.runInNewContext(text, burstContext(context));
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
  vm.runInNewContext(source.slice(start,end),burstContext(context));
  await new Promise(resolve=>setImmediate(resolve));
  selection={actual:'canonical',geometryRevision:2};retire();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(JSON.parse(report.textContent).selectionStable,false);
});

test('manual burst admits only rendered mesh generations with selected reflection passes ready', () => {
  const start = source.indexOf("          const run = document.createElement('button');", source.indexOf('async function boot()'));
  const marker = '          document.body.append(run);';
  const end = source.indexOf(marker, start);
  assert.ok(start >= 0 && end > start, 'actual manual burst button block exists');
  const handlerSource = source.slice(start, end + marker.length);
  const cases = [
    { name: 'unrendered mesh', mesh: { rendered: false, generation: 7 }, reject: true },
    { name: 'null generation', mesh: { rendered: true, generation: null }, reject: true },
    ...['compiling', 'error', 'uninitialized'].map(base => ({ name: `base ${base}`, reflection: { base }, reject: true })),
    { name: 'missing reflection readiness', reflection: null, reject: true },
    ...['glossy', 'indirect'].flatMap(pass => ['compiling', 'error'].map(state => ({
      name: `${pass} ${state}`, reflection: { [pass]: state }, reject: true,
    }))),
    { name: 'all selected passes ready' },
    { name: 'generation zero is valid', mesh: { rendered: true, generation: 0 } },
    { name: 'base-only selected configuration', reflection: { glossy: 'uninitialized', indirect: 'uninitialized' } },
    { name: 'precision QA without mesh getter', noMeshGetter: true, reflection: null },
  ];
  for (const entry of cases) {
    let click, button, resets = 0, refreshes = 0, removals = 0;
    const selection = { requested: 'canonical', actual: 'canonical' };
    const previousSelection = { actual: 'previous' };
    const reflection = entry.reflection === null ? null
      : { base: 'ready', glossy: 'ready', indirect: 'ready', ...entry.reflection };
    const context = {
      gpuBurstStopped: true, gpuBurstFrames: 123, sceneClosed: false, status: {},
      gpuBurstSolarSelection: previousSelection, gpuBurstSolarStable: false,
      rhi: {
        ...(!entry.noMeshGetter && { getPlanetMeshFrameStatus: () => entry.mesh ?? { rendered: true, generation: 7 } }),
        getReflectionCompilationStatus: () => reflection,
        getSolarSkyTimingStatus: () => selection,
      },
      framePerf: { resetPresentationSamples: () => resets++ },
      solarComparisonQA: { refresh: () => refreshes++ },
      listenScene: (target, event, fn) => { assert.equal(event, 'click'); click = fn; },
      document: {
        createElement: () => ({ style: {} }), body: { append: value => { button = value; } },
        getElementById: id => { assert.equal(id, 'gpuBurstReport'); return { remove: () => removals++ }; },
      },
    };
    vm.runInNewContext(handlerSource, burstContext(context));
    click();
    if (entry.reject) {
      assert.equal(context.gpuBurstStopped, true, entry.name);
      assert.equal(context.gpuBurstFrames, 123, entry.name);
      assert.notEqual(button.disabled, true, entry.name);
      assert.equal(context.gpuBurstSolarSelection, previousSelection, entry.name);
      assert.equal(context.gpuBurstSolarStable, false, entry.name);
      assert.deepEqual([resets, refreshes, removals], [0, 0, 0], entry.name);
      assert.match(context.status.textContent, /Wait for mesh source and requested reflection passes/, entry.name);
    } else {
      assert.equal(context.gpuBurstStopped, false, entry.name);
      assert.equal(context.gpuBurstFrames, 0, entry.name);
      assert.equal(button.disabled, true, entry.name);
      assert.equal(context.gpuBurstSolarSelection, selection, entry.name);
      assert.equal(context.gpuBurstSolarStable, true, entry.name);
      assert.deepEqual([resets, refreshes, removals], [1, 1, 1], entry.name);
      assert.match(context.status.textContent, /GPU burst armed/, entry.name);
    }
  }
});
