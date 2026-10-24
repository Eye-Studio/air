import test from 'node:test';
import assert from 'node:assert/strict';
import {createWaterNearestWavefront} from '../rhi/water-nearest-wavefront.mjs';

function fixture({compileFailure,allocationFailure}={}){
  const buffers=[],events=[];let scopes=0,allocations=0,failFence=false;
  const device={limits:{maxStorageBufferBindingSize:134217728,maxBufferSize:268435456,maxComputeWorkgroupsPerDimension:65535},
    pushErrorScope(){scopes++;},async popErrorScope(){scopes--;return null;},
    createShaderModule(d){return d;},async createComputePipelineAsync(d){
      if(d.compute.entryPoint===compileFailure)throw Error('injected compile failure');
      return {entry:d.compute.entryPoint,getBindGroupLayout(index){return {entry:d.compute.entryPoint,index};}};
    },
    createBuffer(d){if(++allocations===allocationFailure)throw Error('injected allocation failure');
      const b={...d,destroyed:0,destroy(){this.destroyed++;}};buffers.push(b);return b;},
    createBindGroup(d){return d;},
    queue:{writeBuffer(b,offset,data){events.push(['write',b.label,Array.from(data)]);},
      async onSubmittedWorkDone(){events.push(['fence']);if(failFence)throw Error('injected fence failure');}},
  };
  const encoder={beginComputePass({label}){events.push(['pass',label]);return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(n){events.push(['dispatch',n]);},end(){}};}};
  const external=Object.fromEntries(['vertices','base','index','nodes','info','meshFrame','expected','support','admissions','waveHits'].map(name=>[name,{label:name,size:384}]));
  return {device,encoder,external,buffers,events,scopes:()=>scopes,failFence:value=>{failFence=value;}};
}

test('staged owner uses one ordered encoder, bounded buffers, and explicit reference mode',async()=>{
  for(const compareReference of [false,true]){
    const f=fixture(),owner=await createWaterNearestWavefront(f.device,{capacity:4,compareReference});
    assert.equal(f.scopes(),0);assert.equal(f.buffers.length,compareReference?5:4);
    assert.equal(f.events.length,0,'constructor must not submit uploads or GPU work');
    owner.encode(f.encoder,f.external);
    assert.deepEqual(f.events.filter(x=>x[0]==='pass').map(x=>x[1]),[
      ...(compareReference?['wavefront reference oracle']:[]),'wavefront FIFO reset','wavefront launch authentication',
      'wavefront box traversal','wavefront precise intersections','wavefront nearest resolution','wavefront exact fallback']);
    assert.deepEqual(f.events[0],['write','wavefront capacity limits',[8,4,256,2048]]);
    await owner.dispose();assert.ok(f.buffers.every(b=>b.destroyed===1));
    assert.throws(()=>owner.encode(f.encoder,f.external),/closed/);await owner.dispose();assert.ok(f.buffers.every(b=>b.destroyed===1));
  }
});

test('real getter-only limits are read explicitly and tiny capacities preserve overflow fallback',async()=>{
  const f=fixture(),limits=Object.create(null);
  Object.defineProperty(limits,'maxStorageBufferBindingSize',{get:()=>512});
  Object.defineProperty(limits,'maxBufferSize',{get:()=>512});
  Object.defineProperty(limits,'maxComputeWorkgroupsPerDimension',{get:()=>1});
  f.device.limits=limits;
  await assert.rejects(createWaterNearestWavefront(f.device,{capacity:5}),/limits/);assert.equal(f.buffers.length,0);
  const owner=await createWaterNearestWavefront(f.device,{capacity:4,candidateCapacity:1});
  assert.equal(owner.plan.candidateCapacity,1);assert.equal(owner.plan.queueBytes,56);await owner.dispose();
});

test('compile and allocation failures close scopes and roll back only unsubmitted owned buffers',async()=>{
  const a=fixture({compileFailure:'wavefrontCandidateMain'});
  await assert.rejects(createWaterNearestWavefront(a.device,{capacity:4}),/compile failure/);
  assert.equal(a.scopes(),0);assert.equal(a.buffers.length,0);
  const b=fixture({allocationFailure:2});await assert.rejects(createWaterNearestWavefront(b.device,{capacity:4}),/allocation failure/);
  assert.equal(b.scopes(),0);assert.equal(b.buffers.length,1);assert.equal(b.buffers[0].destroyed,1);assert.equal(b.events.length,0);
});

test('failed disposal fence keeps buffers alive and supports successful explicit retry',async()=>{
  const f=fixture(),owner=await createWaterNearestWavefront(f.device,{capacity:4});owner.encode(f.encoder,f.external);
  f.failFence(true);await assert.rejects(owner.dispose(),/fence failure/);assert.ok(f.buffers.every(b=>b.destroyed===0));
  f.failFence(false);await owner.dispose();assert.ok(f.buffers.every(b=>b.destroyed===1));
});
