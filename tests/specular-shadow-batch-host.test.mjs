import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {realSourceSession} from './helpers/pro-real-source-session.mjs';

const base={mode:0,characterTag:0,characterTris:0,characterRadius:0,headlamp:0,lines:0,shadows:1,reflectionShadows:1};
test('insufficient-seven-buffer devices reject external flags before layouts or shader compilation',async()=>{
  const f=await realSourceSession();f.device.limits.maxStorageBuffersPerShaderStage=7;
  let layouts=0;f.device.createBindGroupLayout=()=>{layouts++;};
  await assert.rejects(f.create({specularLocalShadowQueries:true,specularShadowBatch:true}),/require 8 storage buffers.*enables 7/);
  assert.equal(layouts,0);assert.equal(f.modules,0);assert.equal(f.pipelines,0);
});
test('external shadow storage reuses all four unchanged canonical pipelines',async()=>{
  const f=await realSourceSession();
  const reference=await f.create({lineLighting:true});
  const candidate=await f.create({specularLocalShadowQueries:true,specularShadowBatch:true,lineLighting:true});
  try{
    await reference.compileReflectionPasses({skipGlossy:true,skipIndirect:true});
    const before=f.snapshot();
    await candidate.compileReflectionPasses({skipGlossy:true,skipIndirect:true});
    const after=f.snapshot();
    assert.equal(after.observedPipelineCalls-before.observedPipelineCalls,2,'Only query and local lighting need new pipelines');
    for(const id of ['specularPrepare','specularExpand','specularSolarLighting','specularCompose'])
      assert.equal(candidate.pipelines[id],reference.pipelines[id],id+' must reuse canonical source and layout');
    assert.notEqual(candidate.pipelines.specularLighting,reference.pipelines.specularLighting);
    for(const id of ['specularShadowQuery','specularLighting']){
      const layouts=candidate.pipelines[id].descriptor.layout.bindGroupLayouts;
      const scene=layouts[0].descriptor.entries;
      assert.ok(!scene.some(entry=>entry.binding===17),'Dry query scene omits unused water buffer');
      const storage=layouts.flatMap(layout=>layout.descriptor.entries).filter(entry=>
        entry.buffer?.type==='storage'||entry.buffer?.type==='read-only-storage');
      assert.equal(storage.length,8,'Actual declared stage budget fits standard WebGPU');
      const entries=layouts[2].descriptor.entries;
      assert.equal(entries.length,3);assert.equal(entries[2].binding,2);
      assert.equal(entries[2].buffer.type,id==='specularShadowQuery'?'storage':'read-only-storage');
    }
  }finally{await candidate.stopCompilation();await reference.stopCompilation();}
});
test('batch admission requests six unique pipeline descriptors and bounded per-view query depth',async()=>{
  const f=await realSourceSession(),owners=[];
  f.window.EngineWebGPUGlassTransport={createWebGPUTransport(options){owners.push(options);return {};}};
  const api=await f.create({specularLocalShadowQueries:true,specularShadowBatch:true,lineLighting:true});
  try{
    await api.compileReflectionPasses({skipGlossy:true,skipIndirect:true});api.createSpecularTransportResources(512,320);
    const o=owners[0];assert.equal(o.recordStride,384);assert.equal(o.preferredTileEdge,256);
    assert.deepEqual(JSON.parse(JSON.stringify(o.auxiliaryStorage)),{binding:2,bytesPerRecord:180,
      stageLayoutKeys:{specularShadowQuery:'shadowWrite',specularLighting:'shadowRead'}});
    assert.equal(o.stages.length,6);assert.equal(new Set(o.stages.map(s=>s.id)).size,6);
    assert.equal(o.stages.find(s=>s.id==='specularShadowQuery').workgroupsZ,1);
    assert.equal(o.resolveDispatchDepths,undefined,'Receiver loop has no per-view depth resolver allocation');
    assert.ok(!o.stages.some(s=>s.id==='specularShadowReduce'));
    assert.equal(f.codes.filter(code=>code.includes('struct SpecularCompactPixel')).length,6);
    const query=o.stages.findIndex(s=>s.id==='specularShadowQuery');
    for(const [demand,enabled,depth]of [[{},false,5],[{headlamp:25},true,5],[{lines:4},true,25],[{lines:8},true,45],
      [{mode:3,lines:8},false,5],[{mode:3,lines:8,headlamp:25},true,5],[{mode:3,lines:8,characterTag:-1},true,45]]){
      assert.equal(o.resolveDispatchMask({...base,...demand})[query],enabled);
    }
  }finally{await api.stopCompilation();}
});

test('dry scene remapping borrows exact view and relief resources without crossing owner or eye',async()=>{
  const f=await realSourceSession(),owners=[];f.device.createBindGroup=d=>d;
  f.window.EngineWebGPUGlassTransport={createWebGPUTransport(options){owners.push(options);return {};}};
  const api=await f.create({specularLocalShadowQueries:true,specularShadowBatch:true,lineLighting:true});
  try{
    await api.compileReflectionPasses({skipGlossy:true,skipIndirect:true});api.createSpecularTransportResources(512,320);
    const resolve=owners[0].resolveSceneBindGroup;
    assert.throws(()=>resolve({},'specularLighting'),/does not belong/);
    const unrelated={};assert.equal(resolve(unrelated,'specularExpand'),unrelated);
    const groups=[];
    for(const eye of [0,1]){
      const view={eye},relief={eye,kind:'relief'},scene=api.createSceneBindGroup(view,relief);
      const dry=resolve(scene,'specularShadowQuery');groups.push(dry);
      assert.equal(resolve(scene,'specularLighting'),dry);
      assert.equal(dry.entries.find(e=>e.binding===0).resource.buffer,view);
      assert.equal(dry.entries.find(e=>e.binding===18).resource.buffer,relief);
      assert.ok(!dry.entries.some(e=>e.binding===17));assert.ok(scene.entries.some(e=>e.binding===17));
      assert.equal(resolve(scene,'specularCompose'),scene);
    }
    assert.notEqual(groups[0],groups[1]);
  }finally{await api.stopCompilation();}
});

test('external flags bind only query/local stages and are owned and retired with the transport',()=>{
  const context={window:{},URLSearchParams,GPUBufferUsage:{STORAGE:128,UNIFORM:64}};
  for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js'])
    vm.runInNewContext(readFileSync(new URL('../rhi/'+file,import.meta.url),'utf8'),context);
  const buffers=[],groups=[],bound=[];
  const device={limits:{},createBuffer(d){const buffer={...d,destroyed:0,getMappedRange:()=>new ArrayBuffer(d.size),
    unmap(){},destroy(){this.destroyed++;}};buffers.push(buffer);return buffer;},
    createBindGroup(d){groups.push(d);return d;}};
  const auxiliaryStorage={binding:2,bytesPerRecord:180,stageLayoutKeys:{query:'flagsWrite',lighting:'flagsRead'}};
  const owner=context.window.EngineWebGPUGlassTransport.createWebGPUTransport({device,
    layouts:{write:'plainWrite',read:'plainRead',flagsWrite:'flagsWrite',flagsRead:'flagsRead'},recordStride:384,
    targetWidth:32,targetHeight:24,label:'flags',stages:[{id:'prepare'},{id:'query'},{id:'lighting'},{id:'compose',readonly:true}],auxiliaryStorage});
  auxiliaryStorage.binding=9;auxiliaryStorage.stageLayoutKeys.query='write';
  const pass={setPipeline(){},setBindGroup(i,g){if(i===2)bound.push(g);},dispatchWorkgroups(){},end(){}};
  owner.encode({beginComputePass:()=>pass},{},{},{},32,24,0);
  assert.deepEqual(bound.map(g=>g.layout),['plainWrite','flagsWrite','flagsRead','plainRead']);
  assert.equal(buffers[0].size,32*24*384);assert.equal(buffers[1].size,32*24*180);
  assert.ok(groups.filter(g=>g.entries.length===3).every(g=>g.entries[2].binding===2&&g.entries[2].resource.buffer===buffers[1]));
  owner.dispose();owner.dispose();assert.ok(buffers.every(b=>b.destroyed===1));
  const before=buffers.length;
  assert.throws(()=>context.window.EngineWebGPUGlassTransport.createWebGPUTransport({device,layouts:{write:{},read:{}},
    recordStride:384,targetWidth:32,targetHeight:24,label:'invalid',stages:[{id:'prepare'}],
    auxiliaryStorage:{binding:2,bytesPerRecord:180,stageLayoutKeys:{query:'missing'}}}));
  assert.equal(buffers.length,before);
});

test('real receiver-loop owner preserves tile/view offsets and fixed Z1 before query omission',async()=>{
  const f=await realSourceSession(),context={window:f.window,URLSearchParams,GPUBufferUsage:{STORAGE:128,UNIFORM:64}};
  for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js'])
    vm.runInNewContext(readFileSync(new URL('../rhi/'+file,import.meta.url),'utf8'),context);
  f.device.createBuffer=d=>({getMappedRange:()=>new ArrayBuffer(d.mappedAtCreation?d.size:0),unmap(){},destroy(){}});
  f.device.createBindGroup=d=>d;
  const api=await f.create({specularLocalShadowQueries:true,specularShadowBatch:true,lineLighting:true});
  await api.compileReflectionPasses({skipGlossy:true,skipIndirect:true});
  const owner=api.createSpecularTransportResources(512,320),calls=[];let current,offset,scene;
  const pass={setPipeline:p=>{current=p;},setBindGroup(i,g,o){if(i===0)scene=g;if(i===2)offset=o[0];},
    dispatchWorkgroups(x,y,z){calls.push({current,offset,scene,z});},end(){}};
  const encoder={beginComputePass:()=>pass};
  try{
    owner.beginFrame();const firstBuffer={eye:0},first=api.createSceneBindGroup(firstBuffer);
    owner.encode(encoder,api.pipelines,first,{},257,129,0,{dispatchDemand:{...base,lines:8,headlamp:25}});
    assert.equal(calls.length,12);assert.equal(calls[2].z,1);assert.equal(calls[8].z,1);
    assert.ok(calls.slice(0,6).every(c=>c.offset===0&&c.scene.entries[0].resource.buffer===firstBuffer));
    assert.ok(calls.slice(6).every(c=>c.offset===256&&c.scene.entries[0].resource.buffer===firstBuffer));
    assert.deepEqual(calls.slice(0,6).map(c=>c.scene.entries.some(e=>e.binding===17)),[true,true,false,false,true,true]);
    assert.equal(calls[2].scene,calls[3].scene,'Query and local share one cached dry scene group');
    for(const [slot,demand,depth,count]of [[1,{headlamp:25},5,6],[2,{lines:4,mode:2.5},25,6],[3,{lines:8,mode:3},null,5]]){
      const start=calls.length,buffer={eye:slot},scene=api.createSceneBindGroup(buffer);
      owner.encode(encoder,api.pipelines,scene,{},128,64,slot,{dispatchDemand:{...base,...demand}});
      const rows=calls.slice(start);assert.equal(rows.length,count);assert.ok(rows.every(c=>c.offset===0&&c.scene.entries[0].resource.buffer===buffer));
      const query=rows.filter(c=>c.current===api.pipelines.specularShadowQuery);
      assert.equal(query.length,depth===null?0:1);if(depth!==null)assert.equal(query[0].z,1);
    }
  }finally{owner.dispose();await api.stopCompilation();}
});

test('generic dynamic depths reject invalid banks before GPU mutation and own the resolved copy',async()=>{
  const context={window:{},URLSearchParams,GPUBufferUsage:{STORAGE:128,UNIFORM:64}};
  for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js'])
    vm.runInNewContext(readFileSync(new URL('../rhi/'+file,import.meta.url),'utf8'),context);
  let depths,allocations=0,encodes=0;
  const device={limits:{},createBuffer(d){allocations++;return{getMappedRange:()=>new ArrayBuffer(d.size),unmap(){},destroy(){}};},createBindGroup:d=>d};
  const owner=context.window.EngineWebGPUGlassTransport.createWebGPUTransport({device,layouts:{write:{},read:{}},recordStride:576,
    targetWidth:32,targetHeight:24,label:'depth',stages:[{id:'prepare'},{id:'query',workgroupsZ:45}],resolveDispatchDepths:()=>depths});
  try{
    const first=allocations;
    for(depths of [null,[1],[1,0],[1,46],[1,1.5],[2,5],Array(2)]){
      assert.throws(()=>owner.encode({beginComputePass(){encodes++;}}, {},{}, {},32,24,0));
      assert.equal(allocations,first);assert.equal(encodes,0);
    }
    depths=[1,5];const dispatched=[];
    owner.encode({beginComputePass(){depths[1]=45;return{setPipeline(){},setBindGroup(){},dispatchWorkgroups(x,y,z){dispatched.push(z);},end(){}};}},
      {prepare:{},query:{}},{},{},32,24,0);
    assert.deepEqual(dispatched,[1,5]);
  }finally{owner.dispose();}
});

test('batch topology is boolean, dry and explicitly dependent on local query capability',async()=>{
  const f=await realSourceSession();
  await assert.rejects(f.create({specularShadowBatch:true}),/capability/);
  await assert.rejects(f.create({specularLocalShadowQueries:true,specularShadowBatch:1}),/capability/);
  await assert.rejects(f.create({specularLocalShadowQueries:true,specularShadowBatch:true,primaryWater:true}),/dry/);
});
