import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto,createHash} from 'node:crypto';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {buildParentFineCompileFixture} from '../tools/stage-parent-fine-compile.mjs';

const revision='fe0dfd48d91fe9965fb42ebd2311b641301a7361';
const root=fileURLToPath(new URL('../',import.meta.url));
const sha=s=>createHash('sha256').update(s).digest('hex');
test('retained full Solar pair preserves exact module hashes and real resource layout without Git history',async()=>{
  const data=JSON.parse(readFileSync(new URL('../docs/evidence/parent-fine-production-compile-2026-11-01/fixture.json',import.meta.url),'utf8'));
  assert.equal(data.revision,revision);assert.equal(data.sourceHashes.length,81);
  assert.deepEqual(data.requiredLimits,{maxStorageBuffersPerShaderStage:8,maxStorageTexturesPerShaderStage:7});
  assert.equal(data.passes[0].sha256,'d08069ed46651fe4a31e10c72e73d2288090cffeb2addd6db74f585181d1e13a');
  assert.equal(data.passes[1].sha256,'758557e95df33d2b145b33d9b14f2fc2c88c9f69b3a704df2f8c376f868aa631');
  assert.equal(data.passes[0].code.length,70415);assert.equal(data.passes[1].code.length,87474);
  await assert.rejects(buildParentFineCompileFixture(root,'HEAD'),/Exact source commit/);
});
if(process.env.AIR_PARENT_FINE_FROZEN_ROOT)test('explicit frozen checkout reproduces the recorded production module hashes',async()=>{
  const data=await buildParentFineCompileFixture(process.env.AIR_PARENT_FINE_FROZEN_ROOT,revision);
  assert.deepEqual(data.passes.map(p=>p.sha256),['d08069ed46651fe4a31e10c72e73d2288090cffeb2addd6db74f585181d1e13a',
    '758557e95df33d2b145b33d9b14f2fc2c88c9f69b3a704df2f8c376f868aa631']);
});

function host({mutateFixture=false,pipelineFailure=false,cleanupFailure=false,deviceLoss=false}={}){
  const fixture={scope:'test only',revision,params:{},requiredLimits:{maxStorageBuffersPerShaderStage:8,maxStorageTexturesPerShaderStage:7},
    layouts:[[],[],[]],passes:['candidate','reference'].map(id=>({id,entryPoint:'main',code:id,sha256:sha(id)}))};
  const bytes=Buffer.from(JSON.stringify(fixture)),expected=sha(bytes);
  const response=mutateFixture?Buffer.from(JSON.stringify({...fixture,layouts:[[{binding:999}],[],[]]})):bytes;
  let click,destroyed=0,pipelines=0,pops=0,loseDevice;
  const button={disabled:false,addEventListener(_,fn){click=fn;}},output={textContent:''};
  const device={lost:new Promise(resolve=>{loseDevice=resolve;}),addEventListener(){},pushErrorScope(){},
    createBindGroupLayout:({entries})=>entries,createPipelineLayout:({bindGroupLayouts})=>bindGroupLayouts,
    createShaderModule:({code})=>({code,getCompilationInfo:async()=>({messages:[]})}),
    async createComputePipelineAsync(){pipelines++;if(deviceLoss)loseDevice({message:'test loss'});if(pipelineFailure)throw Error('compiler failure');},
    async popErrorScope(){pops++;if(cleanupFailure)throw Error('scope lost');return null;},destroy(){destroyed++;}};
  const adapter={limits:fixture.requiredLimits,requestDevice:async()=>device};
  const html=readFileSync(new URL('./parent-fine-compile.html',import.meta.url),'utf8').replace('__FIXTURE_SHA256__',expected);
  const script=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(script,{document:{querySelector:s=>s==='#run'?button:output},location:{hostname:'localhost'},
    fetch:async()=>({ok:true,arrayBuffer:async()=>response.buffer.slice(response.byteOffset,response.byteOffset+response.byteLength)}),
    navigator:{gpu:{requestAdapter:async()=>adapter}},crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,performance});
  return {run:()=>click(),report:()=>JSON.parse(output.textContent),stats:()=>({destroyed,pipelines,pops}),button};
}
test('compile page authenticates whole fixture, finishes both pipelines and destroys device',async()=>{
  const h=host();await h.run();assert.equal(h.report().status,'PASS');assert.equal(h.report().results.length,2);
  assert.deepEqual(h.stats(),{destroyed:1,pipelines:2,pops:1});assert.equal(h.button.disabled,true);
});
test('layout-only fixture mutation rejects before GPU creation despite valid shader hashes',async()=>{
  const h=host({mutateFixture:true});await h.run();assert.equal(h.report().status,'FAIL');
  assert.match(h.report().failure,/Fixture contract provenance/);assert.equal(h.stats().pipelines,0);
});
test('compiler rejection plus error-scope cleanup rejection still destroys device and publishes failure',async()=>{
  const h=host({pipelineFailure:true,cleanupFailure:true});await h.run();assert.equal(h.report().status,'FAIL');
  assert.equal(h.stats().destroyed,1);assert.equal(h.stats().pipelines,1);assert.match(h.report().errors[0],/Scope cleanup/);
});
test('device loss prevents the next pipeline and cannot publish PASS',async()=>{
  const h=host({deviceLoss:true});await h.run();assert.equal(h.report().status,'FAIL');
  assert.equal(h.stats().pipelines,1);assert.equal(h.stats().destroyed,1);assert.match(h.report().errors[0],/Device lost/);
});
