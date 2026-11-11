import test from 'node:test';
import assert from 'node:assert/strict';
import {realSourceSession} from './helpers/pro-real-source-session.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('Specular candidate compiles seven unique stages and masks only inactive emitter pairs',async()=>{
  const f=await realSourceSession(),owners=[];
  f.window.EngineWebGPUGlassTransport={createWebGPUTransport(options){owners.push(options);return {};}};
  const api=await f.create({specularLocalShadowQueries:true,lineLighting:true});
  await api.compileReflectionPasses({skipGlossy:true,skipIndirect:true});
  try{
    api.createSpecularTransportResources(257,129);
    const o=owners[0];assert.equal(o.recordStride,448);assert.equal(o.stages.length,23);
    assert.equal(new Set(o.stages.map(s=>s.id)).size,7);
    for(const [demand,count] of [
      [{headlamp:0,lines:0,shadows:1,reflectionShadows:1},5],
      [{headlamp:1,lines:0,shadows:1,reflectionShadows:1},7],
      [{headlamp:0,lines:4,shadows:1,reflectionShadows:1},15],
      [{headlamp:1,lines:8,shadows:1,reflectionShadows:1},23],
      [{headlamp:1,lines:8,shadows:0,reflectionShadows:1},5],
      [{headlamp:Math.fround(.001),lines:0,shadows:1,reflectionShadows:1},5],
    ])assert.equal(o.resolveDispatchMask(demand).filter(Boolean).length,count);
    for(const demand of [null,{}, {headlamp:1,lines:9,shadows:1,reflectionShadows:1},
      {headlamp:1,lines:.5,shadows:1,reflectionShadows:1}])assert.throws(()=>o.resolveDispatchMask(demand));
  }finally{await api.stopCompilation();}
});

test('default retains five stages and384B; wet and nonboolean candidate admission reject',async()=>{
  const f=await realSourceSession(),owners=[];
  f.window.EngineWebGPUGlassTransport={createWebGPUTransport(options){owners.push(options);return {};}};
  const api=await f.create({});
  await api.compileReflectionPasses({skipGlossy:true,skipIndirect:true});
  try{api.createSpecularTransportResources(32,24);assert.equal(owners[0].recordStride,384);
    assert.equal(owners[0].stages.length,5);assert.equal(owners[0].resolveDispatchMask,undefined);
  }finally{await api.stopCompilation();}
  await assert.rejects(f.create({specularLocalShadowQueries:1}),/dry/);
  await assert.rejects(f.create({specularLocalShadowQueries:true,primaryWater:true}),/dry/);
});

test('real owner preserves tile-major order, z depths and per-view demand',async()=>{
  const f=await realSourceSession();
  const context={window:f.window,URLSearchParams,GPUBufferUsage:{STORAGE:128,UNIFORM:64}};
  for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js'])
    vm.runInNewContext(readFileSync(new URL('../rhi/'+file,import.meta.url),'utf8'),context);
  let allocations=0,encodes=0;
  f.device.createBuffer=d=>{allocations++;return{getMappedRange:()=>new ArrayBuffer(d.mappedAtCreation?d.size:0),unmap(){},destroy(){}};};
  f.device.createBindGroup=d=>d;
  const api=await f.create({specularLocalShadowQueries:true,lineLighting:true});
  await api.compileReflectionPasses({skipGlossy:true,skipIndirect:true});
  const owner=api.createSpecularTransportResources(257,129),calls=[];
  let current,offset,scene;
  const pass={setPipeline:p=>{current=p;},setBindGroup(i,g,offsets){if(i===0)scene=g;if(i===2)offset=offsets[0];},
    dispatchWorkgroups(x,y,z){calls.push({current,offset,scene,z});},end(){}};
  const encoder={beginComputePass(){encodes++;return pass;}};
  const idle={headlamp:0,lines:0,shadows:1,reflectionShadows:1};
  try{
    owner.beginFrame();const initial=allocations;
    assert.throws(()=>owner.encode(encoder,api.pipelines,{}, {},257,129,0),/demand/);
    assert.equal(allocations,initial);assert.equal(encodes,0);
    const first={eye:0};owner.encode(encoder,api.pipelines,first,{},257,129,0,{dispatchDemand:idle});
    assert.equal(calls.length,10);
    assert.ok(calls.slice(0,5).every(c=>c.offset===0&&c.scene===first));
    assert.ok(calls.slice(5).every(c=>c.offset===256&&c.scene===first));
    assert.equal(calls[0].current,api.pipelines.specularPrepare);
    assert.equal(calls[4].current,api.pipelines.specularCompose);
    const second={eye:1};owner.encode(encoder,api.pipelines,second,{},128,64,1,
      {dispatchDemand:{...idle,headlamp:1}});
    assert.equal(calls.length,17);assert.ok(calls.slice(10).every(c=>c.scene===second&&c.offset===0));
    assert.equal(calls[12].current,api.pipelines.specularShadowQuery);assert.equal(calls[12].z,5);
    assert.equal(calls[13].current,api.pipelines.specularShadowReduce);assert.equal(calls[13].z,1);
  }finally{owner.dispose();await api.stopCompilation();}
});

test('generic masks reject holes, nonbooleans and mandatory omissions before allocation or encoding',async()=>{
  const f=await realSourceSession();let allocations=0,encodes=0,mask;
  const context={window:f.window,URLSearchParams,GPUBufferUsage:{STORAGE:128,UNIFORM:64}};
  for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js'])
    vm.runInNewContext(readFileSync(new URL('../rhi/'+file,import.meta.url),'utf8'),context);
  const device={limits:{},createBuffer(d){allocations++;return{getMappedRange:()=>new ArrayBuffer(d.size),unmap(){},destroy(){}};},createBindGroup:d=>d};
  const owner=f.window.EngineWebGPUGlassTransport.createWebGPUTransport({device,layouts:{write:{},read:{}},recordStride:448,
    targetWidth:16,targetHeight:16,label:'test',stages:[{id:'required'},{id:'optional'}],optionalStageIds:['optional'],resolveDispatchMask:()=>mask});
  const initial=allocations;
  try{for(mask of [[false,true],[true,0],[true],Array(2),null]){
    assert.throws(()=>owner.encode({beginComputePass(){encodes++;}}, {},{}, {},16,16,0));
    assert.equal(allocations,initial);assert.equal(encodes,0);
  }}finally{owner.dispose();}
});
