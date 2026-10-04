import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createGlassLiquidRuntime } from '../rhi/glass-liquid-runtime.mjs';
import { createLiquidSparseSurfaceGpu } from '../rhi/liquid-sparse-surface-gpu.mjs';
import { packJointLiquidParameters } from '../rhi/liquid-joint-publication-gpu.mjs';

function mockGpu() {
  const buffers=[],submissions=[],passes=[];
  const device={pushErrorScope(){},async popErrorScope(){return null;},
    createBuffer(d){const data=new ArrayBuffer(d.mappedAtCreation?d.size:16);
      const b={...d,data,destroyed:false,getMappedRange:()=>data,unmap(){},destroy(){this.destroyed=true;}};
      buffers.push(b);return b;},
    createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createShaderModule:d=>d,
    createBindGroup:d=>d,async createComputePipelineAsync(d){return {entryPoint:d.compute.entryPoint};},
    createCommandEncoder(){const ops=[];return {copyBufferToBuffer(...copy){ops.push({copy});},clearBuffer(){},
      beginComputePass(d){const p={label:d.label};ops.push(p);passes.push(p);return{
        setPipeline(pipeline){p.pipeline=pipeline;},setBindGroup(_,group){p.group=group;},
        dispatchWorkgroups(n){p.groups=n;},end(){}};},finish:()=>ops};},
    queue:{submit(commands){submissions.push(commands[0]);},writeBuffer(){},async onSubmittedWorkDone(){}},
  };
  return {device,buffers,submissions,passes};
}
const options={pitch:.008,tileCells:8,tileCapacity:128,nodeCapacity:65536,referenceCapacity:8192,
  geometry:createLiquidGeometricSpec({influenceM:.016,particleVolumeM3:.008**3})};
const sources={topology:'// topology',geometric:'// field'};
const input=(mock,size)=>mock.device.createBuffer({size,usage:128});

test('joint packet bounds revision and maximum dispatch stays within portable GPU limits',()=>{
  const packet=packJointLiquidParameters({...options,nodeCapacity:1048576,tileCapacity:2048},8192,0xffffffff);
  assert.equal(packet.byteLength,48);assert.equal(packet[8],0xffffffff);
  assert.equal(packet[1],8192);
  assert.ok(Math.ceil(Math.max(packet[0]/4,8194)/64)<=65535);
  for(const revision of [0,-1,1.5,0x100000000])assert.throws(()=>packJointLiquidParameters(options,3,revision),/revision/);
});

test('coupled sparse publication orders isolation, field and joint acceptance in one submission',async()=>{
  const mock=mockGpu();
  const owner=await createLiquidSparseSurfaceGpu(mock.device,{...sources,isolation:'// classify',joint:'// accept'},
    {...options,isolatedComponents:true});
  const positions=input(mock,48),vessel=input(mock,48);
  const result=owner.reconstruct(positions,3,vessel);await result.completion;
  const entries=mock.passes.map(pass=>pass.pipeline.entryPoint);
  assert.ok(entries.indexOf('publishSparseSupport')<entries.indexOf('clearIsolatedComponents'));
  assert.ok(entries.indexOf('publishIsolatedComponents')<entries.indexOf('clearSparseGeometricField'));
  assert.ok(entries.indexOf('publishSparseGeometricField')<entries.indexOf('validateJointLiquidPublication'));
  assert.equal(entries.at(-1),'publishJointLiquidPublication');
  assert.equal(mock.submissions.length,1);
  assert.equal(result.field,owner.field);assert.equal(result.components,owner.components);
  assert.equal(result.status,owner.status);assert.equal(owner.status.size,32);
  const groups=mock.passes.at(-1).groups;
  assert.equal(groups,Math.ceil(Math.max((32+options.tileCapacity*4+options.nodeCapacity*4)/4,8194)/64));
  assert.ok(groups<=65535);
  await owner.dispose();
  assert.ok(mock.buffers.filter(b=>b!==positions&&b!==vessel).every(b=>b.destroyed));
});

test('coupled source preflight rejects before GPU allocation',async()=>{
  const mock=mockGpu();
  await assert.rejects(createLiquidSparseSurfaceGpu(mock.device,sources,{...options,isolatedComponents:true}),/coupled/);
  assert.equal(mock.buffers.length,0);
});

test('sparse surface snapshots nested usage and shader sources before pipeline awaits',async()=>{
  const mock=mockGpu();let resume,started;
  const entered=new Promise(resolve=>{started=resolve;});
  const paused=new Promise(resolve=>{resume=resolve;});
  const original=mock.device.createComputePipelineAsync;let first=true;
  mock.device.createComputePipelineAsync=async d=>{
    if(first){first=false;started();await paused;}
    return original(d);
  };
  const usage={STORAGE:128,COPY_SRC:4,COPY_DST:8,UNIFORM:64};
  const mutableSources={...sources};
  const pending=createLiquidSparseSurfaceGpu(mock.device,mutableSources,{...options,bufferUsage:usage});
  await entered;usage.STORAGE=256;mutableSources.geometric='';resume();
  const owner=await pending;
  assert.ok(mock.buffers.every(b=>b.usage===(128|4|8)));
  await owner.dispose();
});

test('sparse surface preserves synchronous scope failure after submission',async()=>{
  const mock=mockGpu(),owner=await createLiquidSparseSurfaceGpu(mock.device,sources,options);
  const particles=input(mock,16),vessel=input(mock,48);
  let pops=0;const failure=Error('original scope failure');
  mock.device.popErrorScope=()=>{pops++;throw failure;};
  assert.throws(()=>owner.reconstruct(particles,1,vessel),error=>error===failure);
  assert.equal(pops,1);assert.equal(mock.submissions.length,1);
  await owner.dispose();
  assert.ok(mock.buffers.filter(b=>b!==particles&&b!==vessel).every(b=>b.destroyed));
});

test('sparse surface cleanup cannot mask encoding error with synchronous scope failure',async()=>{
  const mock=mockGpu(),owner=await createLiquidSparseSurfaceGpu(mock.device,sources,options);
  mock.device.popErrorScope=()=>{throw Error('cleanup scope failure');};
  assert.throws(()=>owner.reconstruct(input(mock,16),1,input(mock,16)),/distinct external/);
  assert.equal(mock.submissions.length,0);await owner.dispose();
});

test('sparse surface submits planner before field with immutable parameters and matching live endpoints',async()=>{
  const mock=mockGpu(),owner=await createLiquidSparseSurfaceGpu(mock.device,sources,options);
  const particles=input(mock,32),vessel=input(mock,48);
  const first=owner.reconstruct(particles,2,vessel),second=owner.reconstruct(particles,1,vessel);
  assert.equal(mock.submissions.length,2);
  for(const ops of mock.submissions){
    const stages=ops.filter(p=>p.pipeline);
    const publication=stages.at(-1);
    assert.equal(publication.pipeline.entryPoint,'publishSparseGeometricField');
    assert.equal(publication.group.entries[1].resource.buffer,particles);
    assert.equal(publication.group.entries[8].resource.buffer,vessel);
    const planned=stages.findIndex(p=>p.pipeline.entryPoint==='publishSparseSupport');
    const reconstructed=stages.findIndex(p=>p.pipeline.entryPoint==='prepareSparseGeometricField');
    assert.ok(planned>=0);assert.ok(reconstructed>=0);
    assert.ok(planned<reconstructed);
  }
  const parameterBuffers=mock.submissions.map(ops=>ops.find(p=>p.pipeline?.entryPoint==='prepareSparseGeometricField').group.entries[0].resource.buffer);
  assert.notEqual(parameterBuffers[0],parameterBuffers[1]);
  assert.equal(new Uint32Array(parameterBuffers[0].data)[0],2);
  assert.equal(new Uint32Array(parameterBuffers[1].data)[0],1);
  assert.equal(first.field,second.field);assert.equal(owner.parameters.pitch,Math.fround(.008));
  await Promise.all([first.completion,second.completion]);await owner.dispose();
  assert.ok(mock.buffers.filter(b=>b!==particles&&b!==vessel).every(b=>b.destroyed));
  assert.equal(particles.destroyed,false);assert.equal(vessel.destroyed,false);
});

test('sparse surface retains submitted resources after fence failure and retries safe disposal',async()=>{
  const mock=mockGpu(),owner=await createLiquidSparseSurfaceGpu(mock.device,sources,options);
  const particles=input(mock,16),vessel=input(mock,48);
  mock.device.queue.onSubmittedWorkDone=()=>Promise.reject(Error('fence unavailable'));
  const frame=owner.reconstruct(particles,1,vessel);
  await assert.rejects(frame.completion,/fence unavailable/);
  await assert.rejects(owner.dispose(),/fence unavailable/);
  assert.ok(mock.buffers.every(b=>!b.destroyed));
  mock.device.queue.onSubmittedWorkDone=async()=>{};await owner.dispose();
  assert.ok(mock.buffers.filter(b=>b!==particles&&b!==vessel).every(b=>b.destroyed));
  assert.throws(()=>owner.reconstruct(particles,1,vessel),/disposed/);
});

test('sparse surface failed encoding destroys unsubmitted uniforms without publishing',async()=>{
  const mock=mockGpu(),owner=await createLiquidSparseSurfaceGpu(mock.device,sources,options);
  const particles=input(mock,16),vessel=input(mock,16);
  assert.throws(()=>owner.reconstruct(particles,1,vessel),/distinct external/);
  assert.equal(mock.submissions.length,0);
  assert.ok(mock.buffers.filter(b=>b.mappedAtCreation).every(b=>b.destroyed));
  await owner.dispose();
});

test('invalid sparse runtime options fail before allocating fluid state',async()=>{
  const mock=mockGpu(),scene=createGlassLiquidScene();
  await assert.rejects(createGlassLiquidRuntime(mock.device,scene,{root:'root',surface:'surface'},
    {surfaceModel:'sparse-geometric'}),/explicit prototype/);
  assert.equal(mock.buffers.length,0);
});

test('authored sparse runtime orders fluid root before sparse surface without particle readback',async()=>{
  const mock=mockGpu(),scene=createGlassLiquidScene();
  const shader=name=>readFileSync(new URL(`../shaders/compute/${name}.wgsl`,import.meta.url),'utf8');
  const runtimeSources=Object.fromEntries(['contact','motion','density','frame','root','surface'].map(k=>[k,shader(`liquid-${k==='contact'?'glass-contact':k}`)]));
  Object.assign(runtimeSources,{sparseSupport:shader('liquid-sparse-support'),sparseGeometric:shader('liquid-sparse-geometric'),geometricField:shader('liquid-geometric-field')});
  const runtime=await createGlassLiquidRuntime(mock.device,scene,runtimeSources,
    {surfaceModel:'sparse-geometric',sparsePrototype:true,sparseSurface:options});
  await runtime.initialized;
  const frame=runtime.submitFrame([scene.initialMotion]);await frame.render.completion;
  assert.equal(runtime.renderData.surfaceModel,'sparse-geometric');assert.equal(runtime.renderData.domainMode,'sparse');
  assert.equal(mock.submissions.length,3);
  assert.equal(mock.submissions[1].at(-1).pipeline.entryPoint,'publishRoot');
  assert.equal(mock.submissions[2].at(-1).pipeline.entryPoint,'publishSparseGeometricField');
  assert.equal(mock.submissions[2].at(-1).group.entries[1].resource.buffer,frame.simulation.positions);
  assert.equal(mock.submissions[2].at(-1).group.entries[8].resource.buffer,frame.simulation.vessel);
  await runtime.dispose();assert.ok(mock.buffers.every(b=>b.destroyed));
});
