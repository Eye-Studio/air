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
