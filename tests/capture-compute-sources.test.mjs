import test from 'node:test';
import assert from 'node:assert/strict';
import {captureComputeSources} from './helpers/capture-compute-sources.mjs';

function fixture(observer) {
  let finish,reject;
  const flight=new Promise((yes,no)=>{finish=yes;reject=no;});
  const device={createShaderModule:()=>({}),createComputePipelineAsync:()=>flight};
  const adapter={requestDevice:async()=>device};
  const gpu={requestAdapter:async()=>adapter};
  const api=captureComputeSources(gpu,observer);
  return {gpu,api,device,finish,reject};
}
test('source capture reports exact active pipeline and clears it before ready event',async()=>{
  const events=[];let f;
  f=fixture(event=>events.push({...event,pending:f.api.getPending().length}));
  const device=await(await f.gpu.requestAdapter()).requestDevice();
  const module=device.createShaderModule({code:'actual shader'});
  const pipeline={};
  const job=device.createComputePipelineAsync({label:'actual stage',compute:{module,entryPoint:'main'}});
  assert.equal(f.api.getPending().length,1);
  const snapshot=f.api.getPending();snapshot[0].label='changed';
  assert.equal(f.api.getPending()[0].label,'actual stage');
  f.finish(pipeline);assert.equal(await job,pipeline);
  assert.equal(f.api.getPending().length,0);
  assert.deepEqual(events.map(e=>[e.phase,e.pending]),[['started',1],['ready',0]]);
  assert.equal(f.api.get(pipeline).code,'actual shader');
});
test('observer failure never changes pipeline rejection or leaves a pending record',async()=>{
  const f=fixture(()=>{throw Error('observer');});
  const device=await(await f.gpu.requestAdapter()).requestDevice();
  const module=device.createShaderModule({code:'actual shader'});
  const job=device.createComputePipelineAsync({compute:{module,entryPoint:'main'}});
  const original=Error('driver');f.reject(original);
  await assert.rejects(job,error=>error===original);
  assert.equal(f.api.getPending().length,0);
});
