import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../qa/character-pose-owner.mjs';
import { createCharacterPosePass } from '../rhi/character-pose-pass.mjs';
import { createCharacterGeometryPass } from '../rhi/character-geometry-pass.mjs';
import { createCharacterShadowRefitPass } from '../rhi/character-shadow-refit-pass.mjs';
import { packCharacterGpuGeometryMetadata } from '../engine/character/gpu-geometry-packet.mjs';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowGpuPlan } from '../engine/character/shadow-gpu-plan.mjs';

function mock() {
  const buffers=[],writes=[],events=[];
  const device={limits:{},lost:new Promise(()=>{}),pushErrorScope(){},popErrorScope:async()=>null,
    createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createBindGroup:d=>d,
    createShaderModule:()=>({getCompilationInfo:async()=>({messages:[]})}),createComputePipelineAsync:async d=>d,
    createBuffer:d=>{const b={...d,destroyed:false,destroy(){this.destroyed=true;}};buffers.push(b);return b;},
    queue:{writeBuffer(buffer,offset,data){const bytes=new Uint8Array(data.buffer,data.byteOffset,data.byteLength).slice();
      writes.push({buffer,offset,bytes});events.push({write:buffer});},onSubmittedWorkDone:async()=>{}},
  };
  const encoder=()=>({copyBufferToBuffer(...copy){events.push({copy});},beginComputePass(desc){events.push({pass:desc?.label});
    return {setPipeline(p){events.push({pipeline:p});},setBindGroup(_,group){events.push({group});},dispatchWorkgroups(){},end(){}};}});
  return {device,buffers,writes,events,encoder};
}
async function setup() {
  const m=mock(),pose=await createCharacterPosePass(m.device,{skinningSource:'skin',supportSource:'support'});
  const geometry=await createCharacterGeometryPass(m.device,{source:'pack',consumerSource:'gate'});
  const refit=await createCharacterShadowRefitPass(m.device,{source:'refit',gpuGeometrySource:'gpu-refit',gpuGeometryPass:geometry});
  const n=65,positions=new Float32Array(n*3);positions.set([0,0,0,1,0,0,0,1,0]);
  const indices=Uint32Array.of(0,1,2),packet=createCharacterShadowBvh(positions,indices);
  const plan=createCharacterShadowGpuPlan(packet,indices,n);
  const metadata=packCharacterGpuGeometryMetadata({revision:1,fullCount:n,compactCount:n,
    remaps:Uint32Array.from({length:n},(_,i)=>i),uvs:new Float32Array(n*2)});
  const output=m.device.createBuffer({size:packet.data.byteLength+64,usage:140});
  const e=m.encoder(),current=pose.encode(e,fixture());
  const pub=geometry.encode(e,{current,metadata,indexCount:3});
  const input={plan,gpuGeometry:pub,outputBuffer:output,outputBaseFloats:8,outputFloatCapacity:output.size/4};
  for(const key of ['positions','uvs','model'])Object.defineProperty(input,key,{get(){throw Error(`CPU ${key} read`);}});
  return {m,pose,geometry,refit,e,current,pub,plan,output,input};
}

test('real GPU pose/geometry feeds refit without host pose read/upload; model copies follow writes',async()=>{
  const s=await setup(),{m,pose,geometry,refit,e,current,pub,input}=s;
  const token=refit.encode(e,input),groups=m.events.filter(x=>x.group?.layout.entries.length===7);
  assert.ok(groups.length>=3);
  for(const {group} of groups){assert.equal(group.entries[1].resource.buffer,pub.refitBuffer);
    assert.equal(group.entries[6].resource.buffer,pub.admissionBuffer);}
  assert.equal(m.buffers.filter(b=>b.label==='character-shadow-refit-pose').length,0);
  assert.equal(m.writes.filter(w=>w.buffer===pub.refitBuffer).length,0);
  const uniforms=m.buffers.filter(b=>b.label?.includes('shadow-refit-')&&b.label.includes('uniform'));
  assert.equal(uniforms.length,1+s.plan.levels.length);
  const copies=m.events.filter(x=>x.copy);
  assert.equal(copies.length,uniforms.length);
  for(let i=0;i<uniforms.length;i++){
    assert.deepEqual(copies[i].copy,[current.supportBuffer,current.modelByteOffset,uniforms[i],0,64]);
    const write=m.writes.find(w=>w.buffer===uniforms[i]);
    assert.deepEqual([...new Uint32Array(write.bytes.buffer).slice(22,24)],[pub.poseEpoch,1]);
    assert.ok(m.events.findIndex(x=>x.write===uniforms[i])<m.events.indexOf(copies[i]));
  }
  const status=m.buffers.find(b=>b.label==='character-shadow-refit-status');
  assert.equal(new Uint32Array(m.writes.find(w=>w.buffer===status).bytes.buffer)[0],1);
  assert.equal(status.size,20);
  assert.equal(m.events.filter(x=>x.pipeline).at(-1).pipeline.compute.entryPoint,'shadowRefitFinalize');
  let reduced;
  refit.reduceStatus(e,token,{reduceBuffer(encoder,buffer){assert.equal(encoder,e);reduced=buffer;}});
  assert.equal(reduced,status);
  refit.afterSubmit(e);geometry.afterSubmit(e);pose.afterSubmit(e);geometry.release(pub);pose.release(current);
  await refit.dispose();await geometry.dispose();await pose.dispose();
  assert.equal(s.output.destroyed,false);
  assert.ok(m.buffers.filter(b=>b!==s.output).every(b=>b.destroyed));
});

test('GPU refit preflight rejects foreign encoder/plan/counts without claiming output resources',async()=>{
  const s=await setup(),{m,refit,e,input}=s,before=[m.buffers.length,m.writes.length,m.events.length];
  assert.throws(()=>refit.encode(m.encoder(),input),/publication\/encoder/);
  assert.throws(()=>refit.encode(e,{...input,plan:{...input.plan}}),/owned GPU plan/);
  assert.throws(()=>refit.encode(e,{...input,outputBaseFloats:0xffffffff}),/addressing/);
  assert.deepEqual([m.buffers.length,m.writes.length,m.events.length],before);
  const token=refit.encode(e,input);refit.reduceStatus(e,token,{reduceBuffer(){}});
  refit.afterSubmit(e);s.geometry.afterSubmit(e);s.pose.afterSubmit(e);s.geometry.release(s.pub);s.pose.release(s.current);
  await refit.dispose();await s.geometry.dispose();await s.pose.dispose();
});

test('partial GPU model copy closes both consumers; abandoned encoder must never submit',async()=>{
  const s=await setup();s.e.copyBufferToBuffer=()=>{throw Error('copy failed');};
  assert.throws(()=>s.refit.encode(s.e,s.input),/copy failed/);
  assert.throws(()=>s.geometry.validateRefit(s.e,s.pub,{vertexCount:65,indexCount:3}),/closed/);
  assert.throws(()=>s.refit.encode(s.e,s.input),/disposed/);
  s.refit.abort(s.e);s.pose.abort(s.e);
  await s.refit.dispose();await s.geometry.dispose();await s.pose.dispose();
  assert.ok(s.m.buffers.filter(b=>b!==s.output).every(b=>b.destroyed));
});
