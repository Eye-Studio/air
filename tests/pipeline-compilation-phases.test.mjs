import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const scope=vm.createContext({window:{},performance});
vm.runInContext(readFileSync(new URL('../rhi/webgpu-pipeline-cache.js',import.meta.url),'utf8'),scope);
const create=scope.window.EngineWebGPUPipelineCache.create;
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
const request=(code='source',entryPoint='main')=>({code,entryPoint,bindGroups:[]});
function device(overrides={}){return {createPipelineLayout:()=>({}),createBindGroupLayout:()=>({}),
  createShaderModule:()=>({getCompilationInfo:async()=>({messages:[]})}),createComputePipelineAsync:async()=>({}),...overrides};}
const phases=(cache,d)=>cache.snapshot(d).compilationPhases;

test('default snapshots retain exact keys and never call the supplied clock',async()=>{
  let calls=0;const cache=create({clock:()=>{calls++;throw Error('clock');}}),d=device();
  const before=Object.keys(cache.snapshot(d));await cache.getCompute(d,request());
  assert.deepEqual(Object.keys(cache.snapshot(d)),before);assert.equal(calls,0);
  assert.equal('compilationPhases' in cache.snapshot(d),false);
});

test('actual API phases have separate durations and detached pending snapshots',async()=>{
  let now=0;const info=deferred(),pipeline=deferred();
  const d=device({createShaderModule(){now+=3;return {getCompilationInfo:()=>info.promise};},
    createComputePipelineAsync:()=>pipeline.promise});
  const cache=create({observeCompilation:true,clock:()=>now});
  const job=cache.getCompute(d,request());assert.equal(cache.getCompute(d,request()),job);
  await flush();const pending=phases(cache,d);
  assert.equal(pending.records[0].durationMs,3);assert.equal(pending.records[1].status,'pending');
  assert.ok(Object.isFrozen(pending)&&Object.isFrozen(pending.records)&&Object.isFrozen(pending.records[0]));
  now=10;info.resolve({messages:[]});await flush();assert.equal(phases(cache,d).records[2].entryPoint,'main');
  now=25;pipeline.resolve({});await job;
  const records=phases(cache,d).records;
  assert.deepEqual(Array.from(records,r=>r.op),['createShaderModule','getCompilationInfo','createComputePipelineAsync']);
  assert.deepEqual(Array.from(records,r=>r.durationMs),[3,7,15]);
  assert.equal(pending.records[1].status,'pending');
  await cache.getCompute(d,request());assert.equal(phases(cache,d).records.length,3);
  assert.ok(records.every(r=>r.sourceChars===6&&!('code' in r)&&!('source' in r)));
});

test('stage identity disambiguates shared entry names without changing cache identity',async()=>{
  const cache=create({observeCompilation:true,clock:()=>0}),d=device();
  await cache.getCompute(d,{...request('one','directMain'),diagnosticStageId:'directSolar'});
  await cache.getCompute(d,{...request('two','directMain'),diagnosticStageId:'directSky'});
  await cache.getCompute(d,{...request('one','directMain'),diagnosticStageId:'differentCaller'});
  const records=phases(cache,d).records.filter(r=>r.op==='createComputePipelineAsync');
  assert.deepEqual(Array.from(records,r=>r.stageId),['directSolar','directSky']);
  assert.equal(cache.snapshot(d).pipelineRequests,2);
  await cache.getCompute(d,{...request('three'),diagnosticStageId:'https://private.invalid/path?token=secret'});
  assert.equal('stageId' in phases(cache,d).records.at(-1),false);
});

test('module/API failures retain rejected phase without changing rejection identity',async()=>{
  for(const op of ['createShaderModule','getCompilationInfo','createComputePipelineAsync']){
    const error=Error(op),d=device();
    if(op==='createShaderModule')d.createShaderModule=()=>{throw error;};
    if(op==='getCompilationInfo')d.createShaderModule=()=>({getCompilationInfo:()=>Promise.reject(error)});
    if(op==='createComputePipelineAsync')d.createComputePipelineAsync=()=>Promise.reject(error);
    const cache=create({observeCompilation:true,clock:()=>0});
    await assert.rejects(cache.getCompute(d,request()),e=>e===error);
    assert.equal(phases(cache,d).records.at(-1).op,op);assert.equal(phases(cache,d).records.at(-1).status,'rejected');
  }
  const cache=create({observeCompilation:true,clock:()=>0}),d=device({createShaderModule:()=>({getCompilationInfo:async()=>({messages:[{type:'error',message:'bad WGSL'}]})})});
  await assert.rejects(cache.getCompute(d,request()),/bad WGSL/);
  assert.equal(phases(cache,d).records.length,2); // Diagnostics API resolved, but its contents rejected the build.
  assert.equal(phases(cache,d).records[1].status,'fulfilled');
});

test('ring bounds pending records and evicted completion never reinserts them',async()=>{
  const blocked=deferred(),d=device({createShaderModule:({code})=>({getCompilationInfo:()=>code==='blocked'?blocked.promise:Promise.resolve({messages:[]})})});
  const cache=create({observeCompilation:true,clock:()=>0,capacity:64});
  const old=cache.getCompute(d,request('blocked'));await flush();
  for(let i=0;i<45;i++)await cache.getCompute(d,request('source-'+i));
  const before=phases(cache,d);assert.equal(before.records.length,128);assert.equal(before.dropped,9);
  assert.equal(before.records.some(r=>r.id===2),false);
  blocked.resolve({messages:[]});await old;
  const after=phases(cache,d);assert.equal(after.records.length,128);assert.equal(after.dropped,10);
  assert.equal(after.records.some(r=>r.id===2),false);assert.equal(after.records.at(-1).op,'createComputePipelineAsync');
});

test('throwing, nonfinite and backward clocks cannot fail actual compilation',async()=>{
  for(const clock of [()=>{throw Error('oops');},()=>NaN,(()=>{let n=10;return()=>n--;})()]){
    const cache=create({observeCompilation:true,clock}),d=device();await cache.getCompute(d,request());
    assert.equal(cache.snapshot(d).rejectedBuilds,0);
    assert.ok(phases(cache,d).records.every(r=>r.status==='fulfilled'&&r.timingError!==null&&r.startedMs===null&&r.durationMs===null));
  }
});

test('malformed options reject; module sharing and retirement remain intact',async()=>{
  for(const observeCompilation of [1,null,'true'])assert.throws(()=>create({observeCompilation}),/boolean/);
  for(const clock of [1,null,{}])assert.throws(()=>create({clock}),/clock/);
  let now=0;const cache=create({observeCompilation:true,clock:()=>now++}),d=device();
  await cache.getCompute(d,request('same','a'));await cache.getCompute(d,request('same','b'));
  assert.equal(phases(cache,d).records.length,4);assert.equal(cache.snapshot(d).moduleRequests,1);
  cache.retire(d);assert.throws(()=>cache.getCompute(d,request()),/retired/);assert.equal(phases(cache,d).records.length,4);
});
