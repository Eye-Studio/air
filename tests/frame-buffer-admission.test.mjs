import test from 'node:test';
import assert from 'node:assert/strict';
import { createWaterFrameAdmissionPass } from '../rhi/water-frame-admission-pass.mjs';
import { FRAME_BUFFER_ADMISSION_WGSL } from '../engine/render/frame-buffer-admission-source.mjs';

function mockAdmissionDevice() {
  const modules=[],buffers=[],groups=[],events=[],layouts=[];
  const device={
    createBindGroupLayout:d=>(layouts.push(d),d),createPipelineLayout:d=>d,
    createShaderModule:d=>{modules.push(d);return {getCompilationInfo:async()=>({messages:[]})};},
    createComputePipelineAsync:async d=>d,createBindGroup:d=>(groups.push(d),d),
    createBuffer:d=>{const b={...d,destroy(){events.push(['destroy',b]);}};buffers.push(b);return b;},
    queue:{onSubmittedWorkDone:async()=>events.push(['fence'])},
  };
  const encoder=()=>({
    clearBuffer(...args){events.push(['clear',...args]);},
    copyBufferToBuffer(...args){events.push(['copy',...args]);},
    beginComputePass:d=>({
      setPipeline(){},setBindGroup(){},dispatchWorkgroups(){events.push(['dispatch',d.label]);},end(){},
    }),
  });
  return {device,encoder,modules,buffers,groups,events,layouts};
}

test('begin validates the generated-frame source before any clear/copy or lifecycle mutation',async()=>{
  const mock=mockAdmissionDevice();
  const pass=await createWaterFrameAdmissionPass(mock.device,{bufferStatus:true});
  const encoder=mock.encoder();
  const flag=mock.buffers[0];
  assert.equal(flag.size,16);
  assert.equal(flag.usage& (128|8|4),128|8|4);
  for(const invalid of [{size:207,usage:4},{size:212,usage:4},{size:208,usage:0},
    {size:208,usage:8},{size:208.5,usage:4},flag,{}]) {
    const before=mock.events.length;
    assert.throws(()=>pass.begin(encoder,{postUniformBuffer:invalid}));
    assert.equal(mock.events.length,before,'Invalid input must not clear or copy');
  }
  const post={size:208,usage:4};
  pass.begin(encoder,{postUniformBuffer:post});
  assert.deepEqual(mock.events,[['copy',post,20,flag,8,4],['clear',flag,0,4]]);
  const before=mock.events.length;
  assert.throws(()=>pass.begin(encoder,{postUniformBuffer:post}),/lifecycle/);
  assert.equal(mock.events.length,before,'Duplicate begin must not mutate GPU state');
  await pass.dispose();
  assert.deepEqual(mock.events.slice(-2),[['fence'],['destroy',flag]]);
  assert.equal(mock.events.filter(e=>e[0]==='destroy').length,1,'Borrowed post UBO is never destroyed');
  assert.equal(mock.events.some(e=>e[0]==='destroy'&&e[1]===post),false);
  const closed=mock.events.length;
  assert.throws(()=>pass.begin(mock.encoder(),{postUniformBuffer:post}),/lifecycle/);
  assert.equal(mock.events.length,closed);
  await pass.dispose();
  assert.equal(mock.events.length,closed,'Disposal is idempotent');
});

test('default real begin clears only rejection and generated flag; diagnostics retire after fence',async()=>{
  const mock=mockAdmissionDevice();
  const pass=await createWaterFrameAdmissionPass(mock.device,{diagnostics:true});
  const [flag,census]=mock.buffers;
  assert.equal(flag.size,16);
  pass.begin(mock.encoder());
  assert.deepEqual(mock.events,[['clear',flag,8,4],['clear',flag,0,4],['clear',census,0,32]]);
  assert.ok(mock.layouts.some(layout=>layout.entries[0]?.buffer?.minBindingSize===16),
    'Admission structure binding advertises the full 16-byte ABI');
  await pass.dispose();
  assert.deepEqual(mock.events.slice(-3),[['fence'],['destroy',flag],['destroy',census]]);
});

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
