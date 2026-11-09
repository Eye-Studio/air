import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {loadSceneSkyBakeFixture} from './scene-sky-bake-gpu.mjs';
import {createDiffuseSkyFieldWGSL} from '../shaders/webgpu/diffuse-sky-field.mjs';
import {createPhaseFactoredSkyConsumerWGSL} from '../shaders/webgpu/phase-factored-sky-field.mjs';
import {assembleBodyQueryModule} from '../shaders/webgpu/body-query-stage.mjs';
import {buildPointSkyQueryGraph} from '../shaders/webgpu/point-sky-query-graph.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

export async function run([dawn,output]){
  assert.ok([dawn,output].every(isAbsolute));await mkdir(output);
  const pins={},save=async(name,input)=>{const bytes=typeof input==='string'?Buffer.from(input):Buffer.from(input);
    await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};};
  const fixture=await loadSceneSkyBakeFixture(),{frame,config,relief}=fixture;
  const h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
  const canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{maxSpheres:1,worldGeometry:true,globalRelief:true,
    primaryWater:false,orbitalGeometry:false,cloudTransport:false,lineLighting:false,pruneStageFunctions:false});
  const referenceRoot=new URL('../docs/evidence/borrowed-sky-relief-20261109/',import.meta.url);
  const referenceReport=JSON.parse(await readFile(new URL('report.json',referenceRoot)));
  const reference=async name=>{const bytes=await readFile(new URL(name,referenceRoot)),pin=referenceReport.pins[name];
    assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;};
  assert.deepEqual(await reference('frame.bin'),Buffer.from(frame.buffer));assert.deepEqual(await reference('config.bin'),Buffer.from(config.buffer));
  const oldExact=(await reference('exact.wgsl')).toString();
  for(const [,name]of oldExact.matchAll(/\bfn\s+(\w+)\s*\(/g))if(!['sceneSkyNodeDirection','sceneSkyMain'].includes(name))
    assert.equal(selector.functionRange(oldExact,name).text,selector.functionRange(canonical,name).text,name);
  for(const [constant]of oldExact.matchAll(/^const\s+[^;]+;/gm))assert.ok(canonical.includes(constant),'Changed canonical constant');
  const sceneLayout=[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:512}},
    ...[16,18].map(binding=>({binding,visibility:4,buffer:{type:'read-only-storage',minBindingSize:512}}))];
  const graph=buildPointSkyQueryGraph({canonical,selector,sceneLayout});
  assert.deepEqual(graph.stages.map(s=>s.id),['firstGather','firstRoot','volumeGather','volumeRoot','resolve']);
  const factored=createPhaseFactoredSkyConsumerWGSL({canonical,functionRange:selector.functionRange,selectStageModuleSource:selector.selectStageModuleSource});
  const phase=selector.functionRange(factored,'diffuseSkyPhaseCoefficient').text;
  const direction=selector.functionRange(createDiffuseSkyFieldWGSL(),'diffuseSkyFieldDirection').text.replaceAll('diffuseSkyFieldDirection','inspectSkyDirection');
  const inspect=assembleBodyQueryModule(canonical,selector,[{entries:sceneLayout},{entries:[
    {binding:11,visibility:4,buffer:{type:'storage'}},{binding:12,visibility:4,texture:{sampleType:'unfilterable-float'}},
    {binding:13,visibility:4,buffer:{type:'uniform',minBindingSize:64}}]},{entries:[]}],phase+'\n'+direction+`
struct InspectSkyConfig{origin:vec4f,east:vec4f,up:vec4f,north:vec4f}
@group(1) @binding(11) var<storage,read_write> inspectSkyOutput:array<vec4f>;
@group(1) @binding(12) var inspectSkyTexture:texture_2d<f32>;
@group(1) @binding(13) var<uniform> inspectSkyConfig:InspectSkyConfig;
@compute @workgroup_size(64) fn inspectSkyMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=2048u){return;}let pixel=vec2u(id.x%64u,id.x/64u);
 let rd=inspectSkyDirection(pixel,vec2u(64u,32u),inspectSkyConfig.east.xyz,inspectSkyConfig.up.xyz,inspectSkyConfig.north.xyz);
 inspectSkyOutput[id.x]=vec4f(textureLoad(inspectSkyTexture,vec2i(pixel),0).rgb*diffuseSkyPhaseCoefficient(rd),1.0);
}`,'inspectSkyMain',[]);
  for(const stage of [...graph.stages,{id:'inspect',...inspect}])await save(stage.id+'.wgsl',stage.code);
  await save('frame.bin',Buffer.from(frame.buffer));await save('config.bin',Buffer.from(config.buffer));
  await save('manifest.json',JSON.stringify(graph.manifest,null,2));
  for(const path of ['shaders/webgpu/point-sky-query-graph.mjs','tools/point-sky-query-gpu.mjs','tools/scene-sky-bake-gpu.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']}),owned=[],errors=[];let closed=false,scope=false;
    const lost=device.lost.then(info=>{if(!closed||info.reason!=='destroyed')errors.push(String(info.message));});
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    const own=r=>(owned.push(r),r),buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
      if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    try{
      device.pushErrorScope('validation');scope=true;
      const usages=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
      const poison=count=>new Uint32Array(count).fill(0x7fc0a111);
      const resources={scene:buffer(frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),terrain:buffer(new Float32Array(128),usages),relief:buffer(relief,usages),
        config:buffer(config,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),
        firstQueries:buffer(2048*32,usages),firstResults:buffer(poison(2048),usages),firstReady:buffer(new Uint32Array(2048),usages),
        firstAdmission:buffer(new Uint32Array([2048,17,64,32]),GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),
        volumeQueries:buffer(2048*12*32,usages),volumeResults:buffer(poison(2048*12),usages),volumeReady:buffer(new Uint32Array(2048*12),usages),
        volumeAdmission:buffer(new Uint32Array([2048*12,17,64,32]),GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),
        inspectOutput:buffer(poison(2048*4),usages)};
      const texture=own(device.createTexture({size:[64,32],format:'rgba32float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST}));
      resources.output=texture.createView();
      const prepared=[],compiles=[],cache=new Map();
      // Per-stage resource bindings are supplied by the shared builder manifest.
      for(const stage of graph.stages){
        const layouts=stage.bindGroups.map(desc=>device.createBindGroupLayout(desc));
        const start=performance.now(),key=sha(stage.code+stage.entryPoint+JSON.stringify(stage.bindGroups));
        await writeFile(join(output,'progress.json'),JSON.stringify({stage:stage.id,state:'compiling'}));
        let pipeline=cache.get(key);const cacheHit=!!pipeline;
        if(!pipeline){const module=device.createShaderModule({code:stage.code});
          assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
          pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:stage.entryPoint}});cache.set(key,pipeline);}
        compiles.push({id:stage.id,ms:performance.now()-start,cacheHit,sourceBytes:Buffer.byteLength(stage.code)});
        const groups=layouts.map((layout,g)=>device.createBindGroup({layout,entries:stage.bindGroups[g].entries.map(({binding})=>{
          const role=stage.resources[g+':'+binding];assert.ok(role&&resources[role],stage.id+'/'+g+':'+binding);
          return {binding,resource:role==='output'?resources.output:{buffer:resources[role]}};
        })}));prepared.push({stage,pipeline,groups});
      }
      const il=inspect.bindGroups.map(desc=>device.createBindGroupLayout(desc)),im=device.createShaderModule({code:inspect.code});
      assert.deepEqual((await im.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const ip=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:il}),compute:{module:im,entryPoint:inspect.entryPoint}});
      const ig=il.map((layout,g)=>device.createBindGroup({layout,entries:inspect.bindGroups[g].entries.map(({binding})=>({binding,
        resource:g===0?{buffer:resources.scene}:binding===11?{buffer:resources.inspectOutput}:binding===12?resources.output:{buffer:resources.config}}))}));
      const cohorts=16,queriesPerCohort=14,queryBytes=cohorts*queriesPerCohort*8;
      const query=own(device.createQuerySet({type:'timestamp',count:cohorts*queriesPerCohort})),resolve=buffer(queryBytes,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC);
      const timestampRead=buffer(queryBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),outputRead=buffer(cohorts*2048*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const poisonSource=buffer(poison(2048*12),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const encoder=device.createCommandEncoder();
      for(let cohort=0;cohort<cohorts;cohort++){
        const base=cohort*queriesPerCohort;
        const marker=encoder.beginComputePass({label:'producer-begin',timestampWrites:{querySet:query,beginningOfPassWriteIndex:base,endOfPassWriteIndex:base+1}});marker.end();
        // Include per-execution readiness resets and NaN clears in total span.
        for(const [name,count]of [['firstResults',2048],['volumeResults',2048*12],['inspectOutput',2048*4]])
          encoder.copyBufferToBuffer(poisonSource,0,resources[name],0,count*4);
        encoder.clearBuffer(resources.firstReady);encoder.clearBuffer(resources.volumeReady);
        encoder.copyBufferToTexture({buffer:poisonSource,bytesPerRow:64*16},{texture},[64,32]);
        for(const [i,{stage,pipeline,groups}]of prepared.entries()){
          const pass=encoder.beginComputePass({label:stage.id,timestampWrites:{querySet:query,beginningOfPassWriteIndex:base+2+i*2,endOfPassWriteIndex:base+3+i*2}});
          pass.setPipeline(pipeline);groups.forEach((group,g)=>pass.setBindGroup(g,group));
          pass.dispatchWorkgroups(stage.id==='volumeRoot'?384:32);pass.end();
        }
        const pass=encoder.beginComputePass({label:'inspect',timestampWrites:{querySet:query,beginningOfPassWriteIndex:base+12,endOfPassWriteIndex:base+13}});
        pass.setPipeline(ip);ig.forEach((group,g)=>pass.setBindGroup(g,group));pass.dispatchWorkgroups(32);pass.end();
        encoder.copyBufferToBuffer(resources.inspectOutput,0,outputRead,cohort*2048*16,2048*16);
      }
      encoder.resolveQuerySet(query,0,cohorts*queriesPerCohort,resolve,0);encoder.copyBufferToBuffer(resolve,0,timestampRead,0,queryBytes);
      device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
      const raw=async read=>{await read.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();return bytes;};
      const allOutputs=await raw(outputRead),actual=allOutputs.subarray((cohorts-1)*2048*16),timestamps=await raw(timestampRead);
      for(let i=0;i<cohorts;i++)assert.deepEqual(allOutputs.subarray(i*2048*16,(i+1)*2048*16),actual,'Cohort image drift');
      await save('output.bin',actual);await save('all-outputs.bin',allOutputs);await save('timestamps.bin',timestamps);
      const expected=await reference('exact.bin');await save('reference.bin',expected);
      let maxRelative=0,difference=0,energy=0;for(let i=0;i<actual.length;i+=4){const a=actual.readFloatLE(i),b=expected.readFloatLE(i);assert.ok(Number.isFinite(a));
        if(i%16===12){assert.equal(a,1);continue;}maxRelative=Math.max(maxRelative,Math.abs(a-b)/Math.max(Math.abs(b),1e-6));difference+=Math.abs(a-b);energy+=Math.abs(b);}
      assert.ok(energy>0);assert.ok(maxRelative<.0001,'Resolved point sky differs from canonical reference');
      const queryRead=buffer(2048*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),capture=device.createCommandEncoder();
      capture.copyBufferToBuffer(resources.firstResults,0,queryRead,0,2048*4);capture.copyBufferToBuffer(resources.firstReady,0,queryRead,2048*4,2048*4);
      device.queue.submit([capture.finish()]);await device.queue.onSubmittedWorkDone();const queryState=await raw(queryRead);await save('first-query-state.bin',queryState);
      let firstRootHits=0;for(let i=0;i<2048;i++){assert.ok(Number.isFinite(queryState.readFloatLE(i*4)));
        assert.equal(queryState.readUInt32LE(2048*4+i*4),17);if(queryState.readFloatLE(i*4)>0)firstRootHits++;}
      const negativeRead=buffer(2048*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),controls=[];
      for(const name of ['omit-first-root','omit-volume-root','mismatched-tag']){
        device.queue.writeBuffer(resources.volumeAdmission,0,new Uint32Array([2048*12,name==='mismatched-tag'?18:17,64,32]));
        const e=device.createCommandEncoder();
        e.copyBufferToBuffer(poisonSource,0,resources.firstResults,0,2048*4);e.copyBufferToBuffer(poisonSource,0,resources.volumeResults,0,2048*12*4);
        e.clearBuffer(resources.firstReady);e.clearBuffer(resources.volumeReady);
        e.copyBufferToTexture({buffer:poisonSource,bytesPerRow:64*16},{texture},[64,32]);
        for(const {stage,pipeline,groups}of prepared){
          if(name==='omit-first-root'&&stage.id==='firstRoot'||name==='omit-volume-root'&&stage.id==='volumeRoot')continue;
          const p=e.beginComputePass();p.setPipeline(pipeline);groups.forEach((g,i)=>p.setBindGroup(i,g));
          p.dispatchWorkgroups(stage.id==='volumeRoot'?384:32);p.end();
        }
        e.copyTextureToBuffer({texture},{buffer:negativeRead,bytesPerRow:64*16},[64,32]);
        device.queue.submit([e.finish()]);await device.queue.onSubmittedWorkDone();const bytes=await raw(negativeRead);
        for(let i=0;i<bytes.length;i+=4)assert.ok(Number.isNaN(bytes.readFloatLE(i)),name+' published incomplete sky');
        await save(name+'.bin',bytes);controls.push({name,unwrittenNodes:2048});
      }
      assert.equal(await device.popErrorScope(),null);scope=false;assert.deepEqual(errors,[]);
      const ms=(a,b)=>{const x=timestamps.readBigUInt64LE(a*8),y=timestamps.readBigUInt64LE(b*8);assert.ok(y>=x);return Number(y-x)/1e6;};
      const frames=Array.from({length:cohorts},(_,cohort)=>{const base=cohort*queriesPerCohort;return {cohort,totalMs:ms(base,base+13),
        stageMs:Array.from({length:6},(_,i)=>ms(base+2+i*2,base+3+i*2))};});
      const sorted=frames.slice(4).map(f=>f.totalMs).sort((a,b)=>a-b),median=(sorted[5]+sorted[6])/2;
      return {executionPassed:true,errors,compiles,maxRelative,relativeL1:difference/energy,frames,cohorts,queriesPerCohort,firstRootHits,controls,
        warmedMedianMs:median,includesResets:true,fullSceneAccepted:false,
        scope:'One retained Earth point/Sun, real global relief, absent resident terrain. Staged query producer, not spatial/full-scene/native/FPS acceptance.'};
    }finally{await device.queue.onSubmittedWorkDone().catch(()=>{});if(scope)await device.popErrorScope();
      for(const r of owned.reverse())r.destroy();closed=true;device.destroy();await lost;device.removeEventListener('uncapturederror',listener);}
  });
  await save('report.json',JSON.stringify({...result,pins},null,2));console.log(JSON.stringify(result));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
