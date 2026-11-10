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
  owner.encode(encoder,api.pipelines,first,{},257,129,0,{sourceDemand:{lineCount:8,headlampIntensity:25,shadowMode:3}});
  assert.equal(calls.length,66);
  assert.ok(calls.slice(0,33).every(c=>c.offset===0&&c.scene===first));
  assert.ok(calls.slice(33).every(c=>c.offset===256&&c.scene===first));
  assert.equal(calls[0].current,api.pipelines.directPrepare);
  assert.equal(calls[32].current,api.pipelines.directCompose);
  assert.equal(calls[2].current,api.pipelines.directShadowCharacter);
  assert.equal(calls[3].current,api.pipelines.directShadowBody);assert.equal(calls[3].z,5);
  const second={eye:'second'};owner.encode(encoder,api.pipelines,second,{},128,64,1,{sourceDemand:{lineCount:8,headlampIntensity:25,shadowMode:3}});
  assert.equal(calls.length,99);assert.ok(calls.slice(66).every(c=>c.scene===second&&c.offset===0));
  calls.length=0;
  owner.encode(encoder,api.pipelines,second,{},128,64,1,{sourceDemand:{lineCount:0,headlampIntensity:25,shadowMode:0}});
  assert.equal(calls.length,9,'No absent lamps or provably inactive first headlamp body query');
  assert.equal(calls[0].current,api.pipelines.directPrepare);
  assert.equal(calls[8].current,api.pipelines.directCompose);
  assert.ok(calls.every(c=>c.z===1),'Hard shadows retain exactly their one sample lane');
  calls.length=0;
  owner.encode(encoder,api.pipelines,second,{},128,64,1,{sourceDemand:{lineCount:0,headlampIntensity:0,shadowMode:0}});
  assert.equal(calls.length,5,'No local query chains when every local source is disabled');
  calls.length=0;
  owner.encode(encoder,api.pipelines,first,{},128,64,0,{sourceDemand:{lineCount:4,headlampIntensity:25,shadowMode:1}});
  assert.equal(calls.length,25,'All active intersections remain in their original order');
  assert.equal(calls[2].z,4,'Soft headlamp requires all four original disk samples');
  assert.throws(()=>owner.encode(encoder,api.pipelines,first,{},128,64,0,{sourceDemand:{lineCount:9}}),/Packed local light count/);
 }finally{owner.dispose();await api.stopCompilation();}
});

test('active emitter masks mirror packed f32 counts and never skip mandatory transport stages',async()=>{
 const f=await realSourceSession(),calls=[];
 f.window.EngineWebGPUGlassTransport={createWebGPUTransport(options){calls.push(options);return {};}};
 const api=await f.create({localShadowQueries:true,lineLighting:true});
 try{
  api.createDirectTransportResources(32,24);
  const policy=calls[0].resolveDispatchMask;
  for(const [raw,count]of [[0,0],[.49,0],[.5,1],[4,4],[8.49,8]]){
   const mask=policy({lineCount:raw,headlampIntensity:25,shadowMode:0});
   assert.equal(mask.filter(Boolean).length,9+count*4);
   assert.equal(mask[0],true);assert.ok(mask.slice(-4).every(Boolean));
   for(let i=0;i<9;i++)assert.deepEqual(Array.from(mask.slice(1+i*5,6+i*5)),i>count?Array(5).fill(false):i===0?[true,false,true,true,true]:[true,true,true,false,true]);
  }
  for(const raw of [undefined,NaN,Infinity,-2,8.5,9])assert.throws(()=>policy({lineCount:raw,headlampIntensity:25}));
  assert.equal(policy({lineCount:0,headlampIntensity:.001,shadowMode:0}).filter(Boolean).length,5);
  assert.equal(policy({lineCount:0,headlampIntensity:.0010000001,shadowMode:0}).filter(Boolean).length,5,'Same packed f32 threshold');
  assert.equal(policy({lineCount:0,headlampIntensity:.0010000002,shadowMode:0}).filter(Boolean).length,9,'Next packed f32 value');
  assert.equal(policy({lineCount:4,headlampIntensity:0,shadowMode:0}).filter(Boolean).length,25);
  for(const shadowMode of [undefined,NaN,Infinity])assert.throws(()=>calls[0].resolveDispatchDepths({lineCount:0,headlampIntensity:25,shadowMode}));
  for(const lineCount of [0,4,8])for(const headlampIntensity of [0,25])
   for(const rawMode of [-1,0,.49,.5,1.5,1.5000001,2,2.49999,2.5,2.500001,2.75,3]){
    const mode=Math.fround(rawMode);
    const head=headlampIntensity>0&&mode>=.5&&mode<2.5?4:1;
    const line=lineCount>0?(mode>2.5?5:mode>1.5?3:1):1;
    const depths=calls[0].resolveDispatchDepths({lineCount,headlampIntensity,shadowMode:rawMode});
    assert.equal(Math.max(...depths),Math.max(head,line),`Mode ${rawMode}, lines ${lineCount}, lamp ${headlampIntensity}`);
   }
  assert.ok(f.codes.some(c=>c.includes('u.flags0.z > 1.5')&&c.includes('sampleCount = 3u')),'Canonical line producer has three samples');
  const local=f.codes.filter(c=>c.includes('fn directShadowEmitterCount'));
  assert.ok(local.length>=2,'Shader readiness uses the same active-count contract');
 }finally{await api.stopCompilation();}
});

test('masked body occurrences are no-ops for every reachable sample state and blocker outcome',async()=>{
 const source=readFileSync(new URL('../shaders/webgpu/ray-direct-shadow-query-builder.js',import.meta.url),'utf8');
 for(const policy of ['var state = select(2u, 3u, kind < 2u || kind == 3u);',
  'var state = select(3u, 4u, directStageRecords[recordIndex].emitter == 0u);',
  'var state = select(4u, 2u, directStageRecords[recordIndex].emitter == 0u);'])assert.ok(source.includes(policy));
 const f=await realSourceSession(),captures=[];
 f.window.EngineWebGPUGlassTransport={createWebGPUTransport(options){captures.push(options);return {};}};
 const api=await f.create({localShadowQueries:true,lineLighting:true});
 try{
  api.createDirectTransportResources(32,24);
  for(const mode of [0,.5,1.5,2,2.5,2.75,3])for(const emitter of [0,1,4,8])
   for(const bodyBlocked of [false,true])for(const characterBlocked of [false,true]){
    const mask=captures[0].resolveDispatchMask({lineCount:8,headlampIntensity:25,shadowMode:mode});
    const run=masked=>{let state=emitter===0||mode>2.5?3:2;const queries=[];
     for(const [phase,type]of [[1,'body'],[2,'character'],[3,'body']]){
      if(masked&&!mask[1+emitter*5+phase])continue;
      if(type==='body'&&state===2){queries.push(type);state=bodyBlocked?1:emitter===0?4:3;}
      if(type==='character'&&state===3){queries.push(type);state=characterBlocked?1:emitter===0?2:4;}
     }return {state,queries};};
    assert.deepEqual(run(true),run(false));
   }
 }finally{await api.stopCompilation();}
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
