import test from 'node:test';
import assert from 'node:assert/strict';
import {realSourceSession} from './helpers/pro-real-source-session.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
for(const lineLighting of [false,true])test(`real browser admission assembles nine unique stages and schedules ${lineLighting?50:10} executions (mock GPU)`,async()=>{
 const f=await realSourceSession(),calls=[];
 f.window.EngineWebGPUGlassTransport={createWebGPUTransport(options){calls.push(options);return {dispose(){}};}};
 const api=await f.create({localShadowQueries:true,lineLighting});
 try{
  api.createDirectTransportResources(128,64);
  assert.equal(calls.length,1);assert.equal(calls[0].recordStride,240);
  const ids=calls[0].stages.map(s=>s.id);
  assert.equal(ids.length,lineLighting?50:10);assert.equal(new Set(ids).size,9);
  assert.equal(ids.filter(id=>id==='directShadowBody').length,lineLighting?18:2);
  const emitterStages=['directShadowPrepare','directShadowBody','directShadowCharacter','directShadowBody','directShadowReduce'];
  assert.deepEqual(Array.from(ids),['directPrepare',...Array.from({length:lineLighting?9:1},()=>emitterStages).flat(),
   'directLighting','directSolarVisibility','directSolarLighting','directCompose']);
  assert.equal(f.codes.filter(code=>code.includes('struct DirectShadowSample')).length,9);
 }finally{await api.stopCompilation();}
});
test('real tiled owner executes repeated pipelines tile-major with immutable per-view offsets',async()=>{
 const f=await realSourceSession();
 const context={window:f.window,URLSearchParams,GPUBufferUsage:{STORAGE:128,UNIFORM:64}};
 for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js'])
  vm.runInNewContext(readFileSync(new URL('../rhi/'+file,import.meta.url),'utf8'),context);
 const allocations=[];
 f.device.createBuffer=d=>{allocations.push(d);return {getMappedRange:()=>new ArrayBuffer(d.mappedAtCreation?d.size:0),unmap(){},destroy(){}};};
 f.device.createBindGroup=d=>d;
 const api=await f.create({localShadowQueries:true,lineLighting:true});
 const owner=api.createDirectTransportResources(257,129),calls=[];
 assert.equal(allocations.find(d=>d.label==='direct-tile-scratch').size,256*129*240);
 let current,offset,scene;
 const pass={setPipeline:p=>{current=p;},setBindGroup(i,g,offsets){if(i===0)scene=g;if(i===2)offset=offsets[0];},
  dispatchWorkgroups(x,y,z){calls.push({current,offset,scene,z});},end(){}};
 const encoder={beginComputePass:()=>pass};
 try{
  owner.beginFrame();const first={eye:'first'};
  owner.encode(encoder,api.pipelines,first,{},257,129,0);
  assert.equal(calls.length,100);
  assert.ok(calls.slice(0,50).every(c=>c.offset===0&&c.scene===first));
  assert.ok(calls.slice(50).every(c=>c.offset===256&&c.scene===first));
  assert.equal(calls[0].current,api.pipelines.directPrepare);
  assert.equal(calls[49].current,api.pipelines.directCompose);
  assert.equal(calls[2].current,api.pipelines.directShadowBody);
  assert.equal(calls[4].current,calls[2].current);assert.equal(calls[2].z,5);
  const second={eye:'second'};owner.encode(encoder,api.pipelines,second,{},128,64,1);
  assert.equal(calls.length,150);assert.ok(calls.slice(100).every(c=>c.scene===second&&c.offset===0));
 }finally{owner.dispose();await api.stopCompilation();}
});
test('default browser graph retains compact legacy resource plan and rejects wet/nonboolean query requests',async()=>{
 const f=await realSourceSession(),calls=[];
 f.window.EngineWebGPUGlassTransport={createWebGPUTransport(options){calls.push(options);return {};}};
 const api=await f.create({});api.createDirectTransportResources(32,24);
 assert.equal(calls[0].recordStride,16);assert.equal(calls[0].stages.length,5);
 assert.equal(f.codes.filter(code=>code.includes('DirectShadowSample')).length,0);await api.stopCompilation();
 await assert.rejects(f.create({localShadowQueries:true,primaryWater:true}),/dry Direct/);
 await assert.rejects(f.create({localShadowQueries:1}),/dry Direct/);
});

test('explicit false preserves every default module byte (mock GPU)',async()=>{
 const a=await realSourceSession(),b=await realSourceSession();
 const first=await a.create({}),second=await b.create({localShadowQueries:false});
 try{assert.deepEqual(a.codes,b.codes);}finally{await first.stopCompilation();await second.stopCompilation();}
});

test('ordinary dry world source admits the shared query factory and validates schedules',async()=>{
 const f=await realSourceSession(),calls=[];
 f.window.EngineWebGPUGlassTransport={createWebGPUTransport(options){calls.push(options);return {};}};
 const api=await f.create({localShadowQueries:true,worldGeometry:true,globalRelief:true,lineLighting:false});
 try{
  api.createDirectTransportResources(512,320);
  assert.equal(calls[0].recordStride,240);
  assert.equal(calls[0].stages.length,10);
  const builder=f.window.EngineDirectShadowQueryBuilder;
  assert.throws(()=>builder.executionStages({manifest:{stageCatalog:builder.getStageCatalog(),executionStageIds:['unknown']}}),/Unknown/);
  assert.throws(()=>builder.executionStages({manifest:{stageCatalog:builder.getStageCatalog(),executionStageIds:['directPrepare']}}),/Unused/);
 }finally{await api.stopCompilation();}
});
