import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {realSourceSession} from './helpers/pro-real-source-session.mjs';

const base={mode:0,characterTag:0,characterTris:0,characterRadius:0,headlamp:0,lines:0,shadows:1,reflectionShadows:1};
test('batch admission requests six unique pipeline descriptors and bounded per-view query depth',async()=>{
  const f=await realSourceSession(),owners=[];
  f.window.EngineWebGPUGlassTransport={createWebGPUTransport(options){owners.push(options);return {};}};
  const api=await f.create({specularLocalShadowQueries:true,specularShadowBatch:true,lineLighting:true});
  try{
    await api.compileReflectionPasses({skipGlossy:true,skipIndirect:true});api.createSpecularTransportResources(512,320);
    const o=owners[0];assert.equal(o.recordStride,576);assert.equal(o.preferredTileEdge,256);
    assert.equal(o.stages.length,6);assert.equal(new Set(o.stages.map(s=>s.id)).size,6);
    assert.equal(o.stages.find(s=>s.id==='specularShadowQuery').workgroupsZ,45);
    assert.ok(!o.stages.some(s=>s.id==='specularShadowReduce'));
    assert.equal(f.codes.filter(code=>code.includes('struct SpecularCompactPixel')).length,6);
    const query=o.stages.findIndex(s=>s.id==='specularShadowQuery');
    for(const [demand,enabled,depth]of [[{},false,5],[{headlamp:25},true,5],[{lines:4},true,25],[{lines:8},true,45],
      [{mode:3,lines:8},false,5],[{mode:3,lines:8,headlamp:25},true,5],[{mode:3,lines:8,characterTag:-1},true,45]]){
      assert.equal(o.resolveDispatchMask({...base,...demand})[query],enabled);
      assert.equal(o.resolveDispatchDepths({...base,...demand})[query],depth);
    }
  }finally{await api.stopCompilation();}
});

test('real batch owner preserves tile/view offsets while query depth changes45->5->25->disabled',async()=>{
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
    owner.beginFrame();const first={eye:0};
    owner.encode(encoder,api.pipelines,first,{},257,129,0,{dispatchDemand:{...base,lines:8,headlamp:25}});
    assert.equal(calls.length,12);assert.equal(calls[2].z,45);assert.equal(calls[8].z,45);
    assert.ok(calls.slice(0,6).every(c=>c.offset===0&&c.scene===first));
    assert.ok(calls.slice(6).every(c=>c.offset===256&&c.scene===first));
    for(const [slot,demand,depth,count]of [[1,{headlamp:25},5,6],[2,{lines:4,mode:2.5},25,6],[3,{lines:8,mode:3},null,5]]){
      const start=calls.length,scene={eye:slot};
      owner.encode(encoder,api.pipelines,scene,{},128,64,slot,{dispatchDemand:{...base,...demand}});
      const rows=calls.slice(start);assert.equal(rows.length,count);assert.ok(rows.every(c=>c.offset===0&&c.scene===scene));
      const query=rows.filter(c=>c.current===api.pipelines.specularShadowQuery);
      assert.equal(query.length,depth===null?0:1);if(depth!==null)assert.equal(query[0].z,depth);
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
