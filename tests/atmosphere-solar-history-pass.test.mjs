import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSolarHistoryFixture} from '../tools/helpers/atmosphere-solar-history-fixture.mjs';
import {createAtmosphereSolarHistoryPass} from '../rhi/atmosphere-solar-history-pass.mjs';

function deviceFixture(){
  const buffers=[],dispatches=[];let fence=Promise.resolve(),compileError=null;
  const device={limits:{maxStorageBufferBindingSize:65536,maxBufferSize:65536},
    createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createBindGroup:d=>d,
    createBuffer:d=>{const buffer={...d,destroyed:false,destroy(){this.destroyed=true;}};buffers.push(buffer);return buffer;},
    createShaderModule:()=>({getCompilationInfo:async()=>({messages:compileError?[{type:'error',message:compileError}]:[]})}),
    createComputePipelineAsync:async()=>({}),queue:{writeBuffer(){},onSubmittedWorkDone:()=>fence}};
  const encoder=()=>({beginComputePass:()=>({setPipeline(){},setBindGroup(){},dispatchWorkgroups:(...n)=>dispatches.push(n),end(){}})});
  return {device,buffers,dispatches,encoder,setFence:p=>{fence=p;},setCompileError:e=>{compileError=e;}};
}

test('pass validates full-target dimensions before encoding and uses matching dispatch',async()=>{
  const f=deviceFixture(),fixture=await buildSolarHistoryFixture();
  const owner=await createAtmosphereSolarHistoryPass(f.device,{...fixture,sceneLayout:{},atmosphereLayout:{},width:9,height:3});
  const request={sceneBindGroup:{},atmosphereBindGroup:{},fingerprint:new Uint8Array([1]),targetWidth:9,targetHeight:3};
  for(const change of [{targetWidth:10},{targetHeight:4},{viewOffsetX:1},{targetWidth:undefined}])
    assert.throws(()=>owner.encode(f.encoder(),{...request,...change}),/full-target mono/);
  assert.deepEqual(f.dispatches,[]);
  const encoder=f.encoder();owner.encode(encoder,request);assert.deepEqual(f.dispatches,[[2,1]]);
  owner.discard(encoder);await owner.dispose();assert.ok(f.buffers.every(b=>b.destroyed));
});

test('shader error survives retirement failure and caller retains retry capability',async()=>{
  const f=deviceFixture(),fixture=await buildSolarHistoryFixture();
  f.setCompileError('shader broken');f.setFence(Promise.reject(Error('fence refused')));
  let caught;
  try {await createAtmosphereSolarHistoryPass(f.device,{...fixture,sceneLayout:{},atmosphereLayout:{},width:2,height:3});}
  catch(error){caught=error;}
  assert.ok(caught instanceof AggregateError);assert.match(caught.errors[0].message,/shader broken/);
  assert.match(caught.errors[1].message,/fence refused/);assert.ok(f.buffers.every(b=>!b.destroyed));
  f.setFence(Promise.resolve());await caught.retire();assert.ok(f.buffers.every(b=>b.destroyed));
});
