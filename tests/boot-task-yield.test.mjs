import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {MessageChannel} from 'node:worker_threads';

const source=readFileSync(new URL('../env/browser/boot-progress.js',import.meta.url),'utf8');
function fixture(extra={}){
  const context={window:{},document:{getElementById:()=>null},performance,
    setTimeout,clearTimeout,setInterval,clearInterval,
    requestAnimationFrame:()=>{throw Error('Boot must not depend on RAF');},...extra};
  vm.runInNewContext(source,context);
  return context.window.EngineBootProgress;
}

test('boot task yield uses scheduler without awaiting a frame',async()=>{
  let calls=0;
  const boot=fixture({scheduler:{yield(){calls++;return Promise.resolve();}},
    MessageChannel:class{constructor(){throw Error('Scheduler route must not allocate ports');}}});
  await boot.yieldTask();assert.equal(calls,1);
});

test('message-channel fallback closes both ports after yielding',async()=>{
  let closes=0,posts=0;
  class Channel {
    constructor(){
      this.port1={onmessage:null,close(){closes++;}};
      this.port2={close(){closes++;},postMessage:()=>{posts++;queueMicrotask(()=>this.port1.onmessage());}};
    }
  }
  const boot=fixture({MessageChannel:Channel});await boot.yieldTask();
  assert.equal(posts,1);assert.equal(closes,2);
});

test('old browser fallback yields through a timer',async()=>{
  let delay;
  const boot=fixture({setTimeout:(resolve,ms)=>{delay=ms;resolve();return 0;}});
  await boot.yieldTask();assert.equal(delay,0);
});

test('real MessageChannel yields beyond the current microtask queue',{timeout:5000},async()=>{
  let delivered=false;
  const boot=fixture({MessageChannel});
  const pending=boot.yieldTask().then(()=>{delivered=true;});
  await Promise.resolve();assert.equal(delivered,false);
  await pending;assert.equal(delivered,true);
});

test('default reporter completes work without any animation frames',async()=>{
  let yields=0,work=0;
  const boot=fixture({scheduler:{yield(){yields++;return Promise.resolve();}}});
  const run=boot.createBootReporter();run.setPlan(24);
  for(let i=0;i<24;i++)await run('Phase',()=>{work++;});
  assert.equal(work,24);assert.equal(yields,48);assert.equal(run.getStep(),24);run.reset();
});

test('application paint helper delegates to a task yield rather than RAF',()=>{
  const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
  const helper=app.slice(app.indexOf('function nextPaint()'),app.indexOf('const bootRunStep'));
  assert.match(helper,/EngineBootProgress\?\.yieldTask\?\.\(\)/);
  assert.doesNotMatch(helper,/requestAnimationFrame/);
});

test('boot history log updates only on phase open and close',async()=>{
  let now=1000,historyWrites=0,intervalCb=null;
  const perf={now(){return now;}};
  const historyEl={hidden:true,_v:'',
    set textContent(v){historyWrites++;this._v=v;},
    get textContent(){return this._v;}};
  const boot=fixture({performance:perf,scheduler:{yield:()=>Promise.resolve()},
    setInterval(cb){intervalCb=cb;return 1;},clearInterval:()=>{},
    document:{getElementById(id){if(id==='bootLoaderHistory')return historyEl;return null;}}});
  const run=boot.createBootReporter();
  run.setPlan(1);
  let resolveWork;
  const work=new Promise((resolve)=>{resolveWork=resolve;});
  const phaseP=run.runPhase('',1,1,'Hang',()=>work);
  await Promise.resolve();
  const afterOpen=historyWrites;
  for(let i=0;i<12;i++){now+=100;intervalCb?.();}
  assert.equal(historyWrites,afterOpen);
  resolveWork();
  await phaseP;
  assert.equal(historyWrites,afterOpen+1);
  historyWrites=0;
  run.reset();
  assert.equal(historyWrites,1);
  assert.equal(historyEl.textContent,'');
  assert.equal(historyEl.hidden,true);
});

test('boot stage history records only observed phase boundaries',async()=>{
  let now=1000;
  const perf={now(){return now;}};
  const historyEl={hidden:true,textContent:''};
  const boot=fixture({performance:perf,document:{getElementById(id){
    if(id==='bootLoaderHistory')return historyEl;
    return null;
  }}});
  const run=boot.createBootReporter();
  run.setPlan(2);
  await run('WebGPU · init',async()=>{now+=250;});
  now+=50;
  await assert.rejects(run('Post · compile shader',async()=>{now+=40;throw new Error('shader failed');}));
  assert.match(historyEl.textContent,/done: WebGPU · init \(250 ms\)/);
  assert.match(historyEl.textContent,/failed: Post · compile shader \(40 ms\) — shader failed/);
  run.reset();
  assert.equal(historyEl.textContent,'');
  assert.equal(historyEl.hidden,true);
});

test('boot history formatter labels in-flight work without inferring completion',()=>{
  const boot=fixture();
  assert.equal(
    boot.formatBootStageHistoryRow({label:'Compiling shaders',startedAt:0},500),
    'active: Compiling shaders (500 ms)',
  );
  assert.equal(
    boot.formatBootStageHistoryRow({label:'Boot · ready',startedAt:0,endedAt:1200,ok:true},0),
    'done: Boot · ready (1.2 s)',
  );
});

function bootUiFixture(extra={}){
  let percentText='Boot',stageText='';
  const pieEl={style:{setProperty(){}},dataset:{},setAttribute(){}};
  const els={
    bootLoaderText:{get textContent(){return percentText;},set textContent(v){percentText=v;}},
    bootLoaderStage:{get textContent(){return stageText;},set textContent(v){stageText=v;}},
    bootLoaderPie:pieEl,bootLoaderProcess:{textContent:''},bootLoaderHistory:{hidden:true,textContent:''},
  };
  const boot=fixture({performance:{now:()=>0},scheduler:{yield:()=>Promise.resolve()},
    document:{getElementById(id){
      if(id==='bootLoaderHistory'&&extra.historyEl)return extra.historyEl;
      return els[id]??null;
    }},...extra});
  return {boot,percent:()=>percentText,stage:()=>stageText};
}

test('publishSuccess shows 100% on shorter plan without new history rows',async()=>{
  let historyWrites=0;
  const historyEl={hidden:true,_v:'',set textContent(v){historyWrites++;this._v=v;},get textContent(){return this._v;}};
  const {boot,percent,stage}=bootUiFixture({historyEl});
  const run=boot.createBootReporter();
  run.setPlan(24);
  for(let i=0;i<5;i++)await run(`Step ${i}`);
  const writesAfter=historyWrites;
  assert.equal(percent(),'21%');
  assert.equal(run.getStep(),5);
  await run.publishSuccess();
  assert.equal(percent(),'100%');
  assert.equal(stage(),'Boot complete');
  assert.equal(historyWrites,writesAfter);
  assert.equal(run.getStep(),5);
});

test('failed boot phase does not reach 100% until explicit publishSuccess',async()=>{
  const {boot,percent}=bootUiFixture();
  const run=boot.createBootReporter();
  run.setPlan(24);
  await run('WebGPU · init');
  await assert.rejects(run('Post · compile shader',()=>{throw new Error('shader failed');}));
  assert.equal(percent(),'8%');
  assert.notEqual(percent(),'100%');
});

test('application boot publishes terminal success before hiding loader',()=>{
  const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
  assert.match(app,/await bootRunStep\('Boot · ready'\);\s*if \(sceneClosed\) return;\s*if \(bootRunStep\.publishSuccess\) await bootRunStep\.publishSuccess\(\);\s*setBootLoaderVisible\(false\)/);
  assert.match(app,/setBootProgress\(0, 'Boot failed'/);
});

test('shader checklist attaches only after RHI create resolves',()=>{
  const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
  const init=app.slice(app.indexOf('async function initRHI()'),app.indexOf('function updateCharacterShadowBackendStatus()'));
  const createIdx=init.indexOf('await rhiCreationPromise');
  const attachIdx=init.indexOf('EngineProgressiveCoreStatus.attach');
  assert.ok(createIdx>=0 && attachIdx>createIdx);
  assert.match(init,/rhi = createdRhi[\s\S]*resolveAttach/);
});
