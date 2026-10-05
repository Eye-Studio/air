import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createGlassLiquidRuntime } from '../rhi/glass-liquid-runtime.mjs';
import { createLiquidSparseSurfaceGpu } from '../rhi/liquid-sparse-surface-gpu.mjs';
import { packJointLiquidParameters } from '../rhi/liquid-joint-publication-gpu.mjs';
import { createComponentTagsGpu } from '../rhi/liquid-component-tags-gpu.mjs';
import { createComponentCapsGpu,packComponentCapParameters } from '../rhi/liquid-component-caps-gpu.mjs';
import { packSparseGeometricParameters,createSparseGeometricGpu } from '../rhi/liquid-sparse-geometric-gpu.mjs';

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

test('sparse uniform destroy failure retains ownership and continues later-frame retirement',async()=>{
  const m=mockGpu(),owner=await createLiquidSparseSurfaceGpu(m.device,sources,options);
  const particles=input(m,16),vessel=input(m,48);
  const first=owner.reconstruct(particles,1,vessel),second=owner.reconstruct(particles,1,vessel);
  const uniforms=m.buffers.filter(b=>b.mappedAtCreation),failed=uniforms[0];
  let fail=true;const destroy=failed.destroy.bind(failed);
  failed.destroy=()=>{if(fail){fail=false;throw Error('destroy fault');}destroy();};
  await assert.rejects(first.completion,/retirement/);await second.completion;
  assert.equal(failed.destroyed,false);assert.ok(uniforms.filter(b=>b!==failed).every(b=>b.destroyed));
  await owner.dispose();assert.equal(failed.destroyed,true);
});

test('sparse failed unsubmitted encoder retains failed uniform and preserves original error',async()=>{
  const m=mockGpu(),owner=await createLiquidSparseSurfaceGpu(m.device,sources,options);
  const particles=input(m,16),vessel=input(m,48),cause=Object.freeze(Error('finish fault'));
  const create=m.device.createCommandEncoder;
  m.device.createCommandEncoder=()=>{
    const encoder=create();encoder.finish=()=>{throw cause;};return encoder;
  };
  const allocate=m.device.createBuffer;let failed,fail=true;
  m.device.createBuffer=d=>{
    const b=allocate(d);
    if(d.mappedAtCreation&&!failed){failed=b;const destroy=b.destroy.bind(b);
      b.destroy=()=>{if(fail){fail=false;throw Error('destroy fault');}destroy();};}
    return b;
  };
  let failure;try{owner.reconstruct(particles,1,vessel);}catch(error){failure=error;}
  assert.equal(failure.cause,cause);assert.match(failure.message,/finish fault/);
  assert.equal(m.submissions.length,0);assert.equal(failed.destroyed,false);
  failure.retireResources();assert.equal(failed.destroyed,true);await owner.dispose();
});

test('sparse synchronous submit failure fences uncertain uniforms before disposal',async()=>{
  const m=mockGpu(),owner=await createLiquidSparseSurfaceGpu(m.device,sources,options);
  const particles=input(m,16),vessel=input(m,48);
  m.device.queue.submit=()=>{throw Error('submit fault');};
  assert.throws(()=>owner.reconstruct(particles,1,vessel),/submit fault/);
  const uniforms=m.buffers.filter(b=>b.mappedAtCreation);assert.ok(uniforms.every(b=>!b.destroyed));
  m.device.queue.onSubmittedWorkDone=async()=>{throw Error('fence fault');};
  await assert.rejects(owner.dispose(),/fence fault/);assert.ok(uniforms.every(b=>!b.destroyed));
  m.device.queue.onSubmittedWorkDone=async()=>{};await owner.dispose();assert.ok(uniforms.every(b=>b.destroyed));
});

test('sparse initialization retains inherited cleanup and frozen original cause',async()=>{
  const m=mockGpu();let attempts=0;
  const cause=Object.freeze(Object.assign(Error('pipeline fault'),{retireResources(){
    if(++attempts===1)throw Error('inherited cleanup fault');
  }}));
  const pipeline=m.device.createComputePipelineAsync;
  m.device.createComputePipelineAsync=async d=>{
    if(d.compute.entryPoint==='prepareSparseGeometricField')throw cause;
    return pipeline(d);
  };
  let failure;try{await createLiquidSparseSurfaceGpu(m.device,sources,options);}catch(error){failure=error;}
  assert.equal(failure.cause,cause);assert.match(failure.message,/pipeline fault/);
  failure.retireResources();assert.equal(attempts,2);assert.ok(m.buffers.every(b=>b.destroyed));
});
function analyticRuntimeSources(){
  const shader=name=>readFileSync(new URL(`../shaders/compute/${name}.wgsl`,import.meta.url),'utf8');
  const result=Object.fromEntries(['contact','motion','density','frame','root','surface'].map(k=>[k,shader(`liquid-${k==='contact'?'glass-contact':k}`)]));
  Object.assign(result,{sparseSupport:shader('liquid-sparse-support'),sparseGeometric:shader('liquid-sparse-geometric'),
    geometricField:shader('liquid-geometric-field'),isolation:shader('liquid-isolated-components'),
    joint:shader('liquid-joint-publication'),tags:shader('liquid-component-tags'),
    caps:shader('liquid-mass-cap')+'\n'+shader('liquid-component-caps')});return result;
}
const analyticRuntimeOptions={surfaceModel:'sparse-geometric',sparsePrototype:true,sparseSurface:options,
  isolatedComponents:true,excludeIsolatedComponents:true,analyticCaps:true};

test('analytic runtime snapshots usage across fluid initialization and rejects changed solver floors before submission',async()=>{
  const mock=mockGpu(),scene=createGlassLiquidScene();let resume,entered;
  const paused=new Promise(r=>{resume=r;}),started=new Promise(r=>{entered=r;});
  const original=mock.device.createComputePipelineAsync;let first=true;
  mock.device.createComputePipelineAsync=async d=>{if(first){first=false;entered();await paused;}return original(d);};
  const usage={STORAGE:128,UNIFORM:64,COPY_SRC:4,COPY_DST:8};
  const pending=createGlassLiquidRuntime(mock.device,scene,analyticRuntimeSources(),{...analyticRuntimeOptions,bufferUsage:usage});
  await started;usage.UNIFORM=512;resume();const runtime=await pending;await runtime.initialized;
  assert.equal(runtime.renderData.componentModel,'mass-cap');
  const submissions=mock.submissions.length;
  for(const change of [p=>p[11]=.1,p=>p[15]=0,p=>p[23]=0]){
    const packet=scene.initialMotion.slice();change(packet);
    assert.throws(()=>runtime.submitFrame([packet]),/cap floor/);
  }
  assert.equal(mock.submissions.length,submissions);
  const frame=runtime.submitFrame([scene.initialMotion]);await frame.render.completion;
  assert.ok(mock.buffers.filter(b=>b.mappedAtCreation).every(b=>b.usage===64));
  await runtime.dispose();assert.ok(mock.buffers.every(b=>b.destroyed));
});
test('analytic runtime rejects mismatched initial cap floor before allocation',async()=>{
  const mock=mockGpu(),scene=createGlassLiquidScene();scene.initialMotion[11]=.1;
  await assert.rejects(createGlassLiquidRuntime(mock.device,scene,analyticRuntimeSources(),analyticRuntimeOptions),/cap floor/);
  assert.equal(mock.buffers.length,0);
});

const capOptions={floorY:0,volumeM3:.008**3,freeRadiusM:Math.cbrt(3*.008**3/(4*Math.PI)),influenceM:.016};
test('component cap uniform preserves mass identity and bounded canonical metrics',()=>{
  const words=packComponentCapParameters(capOptions,3);
  assert.equal(words.byteLength,32);assert.deepEqual([...words.slice(0,4)],[3,0,0,0]);
  assert.equal(new Float32Array(words.buffer)[5],Math.fround(capOptions.volumeM3));
  for(const value of [0,-1,NaN,Infinity,.6])assert.throws(()=>packComponentCapParameters({...capOptions,volumeM3:value},3),/metrics/);
  assert.throws(()=>packComponentCapParameters({...capOptions,freeRadiusM:.01},3),/metrics/);
  assert.throws(()=>packComponentCapParameters(capOptions,8193),/count/);
});
test('component cap owner snapshots options and uses separate prepare/build/finalize passes',async()=>{
  const mock=mockGpu(),usage={STORAGE:128,UNIFORM:64,COPY_SRC:4,COPY_DST:8},mutable={...capOptions,bufferUsage:usage};
  const pending=createComponentCapsGpu(mock.device,'// caps',mutable);mutable.floorY=100;usage.UNIFORM=512;
  const owner=await pending,components=input(mock,8194*16),status=input(mock,16);
  assert.throws(()=>owner.encode(mock.device.createCommandEncoder(),{components,status:components,count:3}),/storage/);
  assert.throws(()=>owner.encode(mock.device.createCommandEncoder(),{components:owner.candidate,status,count:3}),/storage/);
  const encoded=owner.encode(mock.device.createCommandEncoder(),{components,status,count:3});
  assert.deepEqual(mock.passes.map(p=>p.pipeline.entryPoint),['prepareComponentCaps','buildComponentCaps','finalizeComponentCaps']);
  assert.deepEqual(mock.passes.map(p=>p.groups),[1,129,1]);assert.equal(encoded.uniforms[0].usage,64);
  assert.equal(new Float32Array(encoded.uniforms[0].data)[4],0);
  owner.destroy();owner.destroy();assert.equal(encoded.uniforms[0].destroyed,false);
  assert.equal(components.destroyed,false);assert.equal(status.destroyed,false);
  encoded.uniforms[0].destroy();assert.throws(()=>owner.candidate,/destroyed/);
});

test('direct sparse field snapshots mutable buffer usage before pipeline awaits',async()=>{
  const mock=mockGpu(),usage={STORAGE:128,UNIFORM:64,COPY_SRC:4,COPY_DST:8};
  const pending=createSparseGeometricGpu(mock.device,'// field',{...options,bufferUsage:usage});
  usage.STORAGE=256;usage.UNIFORM=512;
  const owner=await pending;
  const positions=input(mock,48),vessel=input(mock,48),plan=input(mock,(8+options.tileCapacity*4+options.referenceCapacity)*4),planStatus=input(mock,16);
  const result=owner.encode(mock.device.createCommandEncoder(),{positions,vessel,plan,planStatus,count:3,
    planParameters:{...options,supportRadius:options.geometry.influenceM}});
  assert.equal(result.uniforms[0].usage,64);
  result.uniforms[0].destroy();owner.destroy();
});

test('render-only tag owner checks external storage and leaves uniform retirement to caller',async()=>{
  const mock=mockGpu(),owner=await createComponentTagsGpu(mock.device,'// tags');
  const positions=input(mock,48),components=input(mock,8194*16),status=input(mock,16);
  assert.throws(()=>owner.encode(mock.device.createCommandEncoder(),{positions,components,status:components,count:3}),/storage/);
  assert.throws(()=>owner.encode(mock.device.createCommandEncoder(),{positions,components,status,count:8193}),/count/);
  const result=owner.encode(mock.device.createCommandEncoder(),{positions,components,status,count:3});
  assert.notEqual(result.positions,positions);
  assert.equal(result.positions.size,8192*16);
  assert.deepEqual(mock.passes.map(p=>p.pipeline.entryPoint),['validateComponentTags','copyComponentTags']);
  assert.equal(mock.passes.at(-1).groups,128);
  owner.destroy();owner.destroy();assert.ok(result.positions.destroyed);
  assert.ok(!result.uniforms[0].destroyed);result.uniforms[0].destroy();
  assert.ok(!positions.destroyed&&!components.destroyed&&!status.destroyed);
});

test('exclusion keeps planner and classifier on solver positions, field reads tagged copy',async()=>{
  const mock=mockGpu();
  const owner=await createLiquidSparseSurfaceGpu(mock.device,{...sources,isolation:'// classify',joint:'// accept',tags:'// tags'},
    {...options,isolatedComponents:true,excludeIsolatedComponents:true});
  const positions=input(mock,48),vessel=input(mock,48);
  await owner.reconstruct(positions,3,vessel).completion;
  const pass=name=>mock.passes.find(p=>p.pipeline.entryPoint===name);
  assert.equal(pass('enumerateSparseSupport').group.entries[1].resource.buffer,positions);
  assert.equal(pass('classifyIsolatedComponents').group.entries[1].resource.buffer,positions);
  const field=pass('reconstructSparseGeometricField');
  assert.notEqual(field.group.entries[1].resource.buffer,positions);
  assert.equal(field.group.entries[1].resource.buffer.size,8192*16);
  assert.equal(new Uint32Array(field.group.entries[0].resource.buffer.data)[11],1);
  const names=mock.passes.map(p=>p.pipeline.entryPoint);
  assert.ok(names.indexOf('publishIsolatedComponents')<names.indexOf('validateComponentTags'));
  assert.ok(names.indexOf('copyComponentTags')<names.indexOf('prepareSparseGeometricField'));
  await owner.dispose();assert.ok(!positions.destroyed);
});

test('render tags are explicit in packer and exclusion fails before allocation without coupling/source',async()=>{
  assert.equal(packSparseGeometricParameters(options,3)[11],0);
  assert.equal(packSparseGeometricParameters({...options,renderTags:true},3)[11],1);
  assert.throws(()=>packSparseGeometricParameters({...options,renderTags:1},3),/boolean/);
  const mock=mockGpu();
  await assert.rejects(createLiquidSparseSurfaceGpu(mock.device,sources,{...options,excludeIsolatedComponents:true}),/coupled/);
  await assert.rejects(createLiquidSparseSurfaceGpu(mock.device,sources,{...options,isolatedComponents:true,excludeIsolatedComponents:true}),/tags/);
  assert.equal(mock.buffers.length,0);
});

test('joint packet bounds revision and maximum dispatch stays within portable GPU limits',()=>{
  const packet=packJointLiquidParameters({...options,nodeCapacity:1048576,tileCapacity:2048},8192,0xffffffff);
  assert.equal(packet.byteLength,64);assert.equal(packet[8],0xffffffff);
  assert.deepEqual([...packet.slice(9)],[0,0,0,0,0,0,0]);
  assert.equal(packet[1],8192);
  assert.ok(Math.ceil(Math.max(packet[0]/4,8194)/64)<=65535);
  for(const revision of [0,-1,1.5,0x100000000])assert.throws(()=>packJointLiquidParameters(options,3,revision),/revision/);
});

test('joint cap parameters require mass and exact sparse geometry identity',()=>{
  const parameters={...options,capParameters:capOptions},packet=packJointLiquidParameters(parameters,3,9);
  assert.equal(packet[9],1);assert.deepEqual([...new Float32Array(packet.buffer).slice(12)],
    [capOptions.floorY,capOptions.volumeM3,capOptions.freeRadiusM,capOptions.influenceM].map(Math.fround));
  assert.throws(()=>packJointLiquidParameters({...parameters,capParameters:{...capOptions,influenceM:.02}},3,9),/mismatch/);
});
test('analytic publication orders cap candidate before joint gate and retains fenced uniforms',async()=>{
  const mock=mockGpu(),owner=await createLiquidSparseSurfaceGpu(mock.device,
    {...sources,isolation:'// isolate',joint:'// joint',tags:'// tags',caps:'// caps'},
    {...options,isolatedComponents:true,excludeIsolatedComponents:true,analyticCaps:true,floorY:0});
  const positions=input(mock,48),vessel=input(mock,48),result=owner.reconstruct(positions,3,vessel);await result.completion;
  const entries=mock.passes.map(p=>p.pipeline.entryPoint),joint=mock.passes.find(p=>p.pipeline.entryPoint==='validateJointLiquidPublication'),
    cap=mock.passes.find(p=>p.pipeline.entryPoint==='buildComponentCaps');
  assert.ok(entries.indexOf('publishSparseGeometricField')<entries.indexOf('prepareComponentCaps'));
  assert.ok(entries.indexOf('finalizeComponentCaps')<entries.indexOf('validateJointLiquidPublication'));
  assert.equal(joint.group.entries[2].resource.buffer,cap.group.entries[3].resource.buffer);
  assert.equal(joint.group.entries[4].resource.buffer,cap.group.entries[2].resource.buffer);
  assert.equal(joint.group.entries[0].resource.size,64);
  assert.equal(new Uint32Array(joint.group.entries[0].resource.buffer.data)[9],1);
  assert.equal(mock.submissions.length,1);await owner.dispose();
  assert.ok(mock.buffers.filter(b=>b!==positions&&b!==vessel).every(b=>b.destroyed));
});
test('analytic preflight cannot allocate or exclude water without required geometry sources',async()=>{
  const mock=mockGpu();
  await assert.rejects(createLiquidSparseSurfaceGpu(mock.device,sources,{...options,analyticCaps:true}),/exclusion/);
  await assert.rejects(createLiquidSparseSurfaceGpu(mock.device,sources,{...options,isolatedComponents:true,
    excludeIsolatedComponents:true,analyticCaps:true,floorY:0}),/caps/);
  assert.equal(mock.buffers.length,0);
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
