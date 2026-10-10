import test from 'node:test';
import assert from 'node:assert/strict';
import { createWaterFrameAdmissionPass } from '../rhi/water-frame-admission-pass.mjs';
import { FRAME_BUFFER_ADMISSION_WGSL } from '../engine/render/frame-buffer-admission-source.mjs';

test('optional scalar status uses original rejection flag without exposing borrowed ownership',async()=>{
  const modules=[],buffers=[],groups=[],events=[];
  const device={
    createBindGroupLayout:d=>d,createPipelineLayout:d=>d,
    createShaderModule:d=>{modules.push(d);return {getCompilationInfo:async()=>({messages:[]})};},
    createComputePipelineAsync:async d=>d,createBindGroup:d=>(groups.push(d),d),
    createBuffer:d=>{const b={...d,destroy(){events.push(['destroy',b]);}};buffers.push(b);return b;},
    queue:{onSubmittedWorkDone:async()=>events.push('fence')},
  };
  const encoder={clearBuffer(){events.push('clear');},beginComputePass:d=>({
    setPipeline(){},setBindGroup(){},dispatchWorkgroups(){events.push(d.label);},end(){},
  })};
  const pass=await createWaterFrameAdmissionPass(device,{bufferStatus:true});
  assert.equal(modules.find(m=>m.label==='water-frame-bufferReduce').code,FRAME_BUFFER_ADMISSION_WGSL);
  pass.begin(encoder);const borrowed={size:4,usage:128};
  const count=groups.length;
  for(const bad of [null,{size:0,usage:128},{size:5,usage:128},{size:4,usage:8},buffers[0]]) {
    assert.throws(()=>pass.reduceBuffer(encoder,bad),/scalar status/);
  }
  assert.equal(groups.length,count);
  pass.reduceBuffer(encoder,borrowed);
  assert.equal(groups[0].entries[0].resource.buffer,borrowed);
  assert.equal(groups[0].entries[1].resource.buffer,buffers[0]);
  pass.preparePost(encoder,{size:208});
  pass.compose(encoder,{candidate:{},previous:{},accumulated:{},output:{},history:{}},3,2);
  assert.throws(()=>pass.reduceBuffer(encoder,borrowed),/lifecycle/);
  await pass.dispose();assert.equal(events.filter(e=>Array.isArray(e)&&e[0]==='destroy').length,1);
  assert.equal(borrowed.destroyed,undefined);
});
