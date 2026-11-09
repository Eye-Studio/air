import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {loadSceneSkyBakeFixture} from './scene-sky-bake-gpu.mjs';
import {buildPointSkyQueryGraph} from '../shaders/webgpu/point-sky-query-graph.mjs';
import {createPhaseFactoredSkyConsumerWGSL} from '../shaders/webgpu/phase-factored-sky-field.mjs';
import {createWebGPUPointSkyProducer} from '../rhi/webgpu-point-sky-producer.mjs';
import {summarizeIndirectCostPairs} from './research/indirect-cost-ablation.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

export async function run([dawn,output]){
  assert.ok([dawn,output].every(isAbsolute));await mkdir(output);
  const pins={},save=async(name,input)=>{const bytes=typeof input==='string'?Buffer.from(input):Buffer.from(input);
    await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};};
  const fixture=await loadSceneSkyBakeFixture(),h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
  const canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{maxSpheres:1,worldGeometry:true,globalRelief:true,
    primaryWater:false,orbitalGeometry:false,cloudTransport:false,lineLighting:false,pruneStageFunctions:false});
  const sceneLayout=[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:512}},
    ...[16,18].map(binding=>({binding,visibility:4,buffer:{type:'read-only-storage',minBindingSize:512}}))];
  const graph=buildPointSkyQueryGraph({canonical,selector,sceneLayout});
  const prior=new URL('../docs/evidence/point-sky-query-20261109/',import.meta.url),receipt=JSON.parse(await readFile(new URL('report.json',prior)));
  const inspect=(await readFile(new URL('inspect.wgsl',prior))).toString();assert.equal(sha(inspect),receipt.pins['inspect.wgsl'].sha256);
  const factored=createPhaseFactoredSkyConsumerWGSL({canonical,functionRange:selector.functionRange,selectStageModuleSource:selector.selectStageModuleSource});
  assert.equal(selector.functionRange(inspect,'diffuseSkyPhaseCoefficient').text,selector.functionRange(factored,'diffuseSkyPhaseCoefficient').text);
  await save('inspect.wgsl',inspect);await save('config.bin',Buffer.from(fixture.config.buffer));
  for(const stage of graph.stages)await save(stage.id+'.wgsl',stage.code);
  for(const path of ['engine/render/point-sky-geometry-key.mjs','rhi/webgpu-point-sky-producer.mjs','tools/point-sky-reuse-gpu.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']}),owned=[],errors=[],pipelines=new Map(),compileRecords=[];
    let closed=false,scope=false,full,cached,currentEncoder=null;
    const lost=device.lost.then(info=>{if(!closed||info.reason!=='destroyed')errors.push(String(info.message));});
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    const own=r=>(owned.push(r),r),buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
      if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    const raw=async b=>{await b.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(b.getMappedRange().slice(0));b.unmap();return bytes;};
    try{
      device.pushErrorScope('validation');scope=true;
      const compile=async request=>{
        request.assertOpen();const key=sha(request.code+request.entryPoint+JSON.stringify(request.bindGroups));
        if(pipelines.has(key))return pipelines.get(key);
        const start=performance.now();await writeFile(join(output,'progress.json'),JSON.stringify({label:request.label,state:'compiling'}));
        const module=device.createShaderModule({code:request.code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:request.layout,compute:{module,entryPoint:request.entryPoint}});
        compileRecords.push({label:request.label,ms:performance.now()-start,sha256:sha(request.code)});pipelines.set(key,pipeline);return pipeline;
      };
      full=createWebGPUPointSkyProducer({device,graph,selector,compile,reuseGeometry:false});
      cached=createWebGPUPointSkyProducer({device,graph,selector,compile});await full.prepare();await cached.prepare();assert.equal(compileRecords.length,4);
      const use=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
      const terrain={buffer:buffer(new Float32Array(128),use),epoch:Object.freeze({})},relief={buffer:buffer(fixture.relief,use),epoch:Object.freeze({})};
      const base={frame:fixture.frame,config:fixture.config,renderOrigin:new Float64Array(fixture.origin),resolution:[64,32],terrain,relief};
      const g0=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:512}}]});
      const g1=device.createBindGroupLayout({entries:[{binding:11,visibility:4,buffer:{type:'storage'}},
        {binding:12,visibility:4,texture:{sampleType:'unfilterable-float'}},{binding:13,visibility:4,buffer:{type:'uniform',minBindingSize:64}}]});
      const im=device.createShaderModule({code:inspect});assert.deepEqual((await im.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const ip=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[g0,g1,{entries:[]},{entries:[]}].map(x=>x.entries?device.createBindGroupLayout(x):x)}),compute:{module:im,entryPoint:'inspectSkyMain'}});
      const inspectBuffer=buffer(2048*16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
      const query=own(device.createQuerySet({type:'timestamp',count:6})),resolve=buffer(48,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC);
      const readTimes=buffer(48,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST),readImage=buffer(3*2048*16,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      const draw=(e,ticket,input,endIndex)=>{
        const frameBuffer=buffer(input.frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
        const config=buffer(input.config,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
        const scene=device.createBindGroup({layout:g0,entries:[{binding:0,resource:{buffer:frameBuffer}}]});
        const group=device.createBindGroup({layout:g1,entries:[{binding:11,resource:{buffer:inspectBuffer}},{binding:12,resource:ticket.view},{binding:13,resource:{buffer:config}}]});
        const pass=e.beginComputePass({label:'inspect',...(endIndex!==undefined?{timestampWrites:{querySet:query,endOfPassWriteIndex:endIndex}}:{})});
        pass.setPipeline(ip);pass.setBindGroup(0,scene);pass.setBindGroup(1,group);pass.setBindGroup(2,device.createBindGroup({layout:ip.getBindGroupLayout(2),entries:[]}));
        pass.setBindGroup(3,device.createBindGroup({layout:ip.getBindGroupLayout(3),entries:[]}));pass.dispatchWorkgroups(32);pass.end();
      };
      // The first probe's reference changed by several times within the timing
      // window. Use a declared, bounded warmup; never relabel that run stable.
      const warmExecutions=64;
      for(let warm=0;warm<warmExecutions;warm++){
        currentEncoder=device.createCommandEncoder();for(const owner of [full,cached]){const t=owner.encode({...base,encoder:currentEncoder});assert.ok(t);draw(currentEncoder,t,base);}
        device.queue.submit([currentEncoder.finish()]);await Promise.all([full.afterSubmit(currentEncoder),cached.afterSubmit(currentEncoder)]);currentEncoder=null;
      }
      const records=[],pairs=[];
      const execute=async(name,input,expectReuse,timed)=>{
        currentEncoder=device.createCommandEncoder();const flags=[];
        for(let phase=0;phase<3;phase++){
          const marker=currentEncoder.beginComputePass({label:'begin',timestampWrites:{querySet:query,beginningOfPassWriteIndex:phase*2}});marker.end();
          const owner=phase===1?cached:full,ticket=owner.encode({...input,encoder:currentEncoder});assert.ok(ticket);flags.push(ticket.geometryReused);
          if(phase===1)assert.equal(ticket.geometryReused,expectReuse,name);
          draw(currentEncoder,ticket,input,phase*2+1);currentEncoder.copyBufferToBuffer(inspectBuffer,0,readImage,phase*2048*16,2048*16);
        }
        currentEncoder.resolveQuerySet(query,0,6,resolve,0);currentEncoder.copyBufferToBuffer(resolve,0,readTimes,0,48);
        device.queue.submit([currentEncoder.finish()]);await Promise.all([full.afterSubmit(currentEncoder),cached.afterSubmit(currentEncoder)]);currentEncoder=null;
        const images=await raw(readImage),timestamps=await raw(readTimes);const first=images.subarray(0,2048*16);
        assert.deepEqual(images.subarray(2048*16,2*2048*16),first,name+' reused image');assert.deepEqual(images.subarray(2*2048*16),first,name+' canonical return');
        for(let i=0;i<first.length;i+=4)assert.ok(Number.isFinite(first.readFloatLE(i)),name+' incomplete image');
        const ms=i=>{const a=timestamps.readBigUInt64LE(i*16),b=timestamps.readBigUInt64LE(i*16+8);assert.ok(b>a);return Number(b-a)/1e6;};
        await save(name+'-frame.bin',Buffer.from(input.frame.buffer,input.frame.byteOffset,input.frame.byteLength));
        await save(name+'-images.bin',images);await save(name+'-timestamps.bin',timestamps);
        const record={name,reused:flags,beforeMs:ms(0),variantMs:ms(1),afterMs:ms(2)};records.push(record);
        if(timed)pairs.push({role:'geometry-reuse',cohort:pairs.length,referenceRole:'full',beforeMs:record.beforeMs,variantMs:record.variantMs,afterMs:record.afterMs});
        return first;
      };
      const {up,east,north}=fixture.descriptor;
      for(let cohort=0;cohort<16;cohort++){
        const angle=[60,30,10,75][cohort%4]*Math.PI/180,az=(cohort*23)*Math.PI/180,frame=fixture.frame.slice();
        frame.set(up.map((v,i)=>v*Math.sin(angle)+(east[i]*Math.cos(az)+north[i]*Math.sin(az))*Math.cos(angle)),40);frame[43]=[18,36,72][cohort%3];
        await execute('sun-'+cohort,{...base,frame},true,true);
      }
      const unit=await execute('intensity-base',base,true,false),brighter=fixture.frame.slice();brighter[43]*=2;
      const doubled=await execute('intensity-double',{...base,frame:brighter},true,false);
      for(let i=0;i<unit.length;i+=4)if(i%16!==12)assert.equal(doubled.readFloatLE(i),unit.readFloatLE(i)*2,'Current-frame intensity was not applied');
      const moved=fixture.frame.slice();moved[59]+=1;await execute('camera-height',{...base,frame:moved},false,false);
      const shifted=fixture.config.slice();shifted[0]+=1;await execute('config-origin',{...base,config:shifted},false,false);
      await execute('terrain-epoch',{...base,terrain:{...terrain,epoch:Object.freeze({})}},false,false);
      const replacement=buffer(fixture.relief,use);await execute('relief-buffer',{...base,relief:{...relief,buffer:replacement}},false,false);
      const origin=base.renderOrigin.slice();origin[0]=1e-50;await execute('origin-f64',{...base,renderOrigin:origin},false,false);
      const beforeDispose={full:full.status(),cached:cached.status()};await full.dispose();await cached.dispose();
      const afterDispose={full:full.status(),cached:cached.status()};full=null;cached=null;
      assert.equal(await device.popErrorScope(),null);scope=false;assert.deepEqual(errors,[]);
      return {executionPassed:true,errors,compileRecords,warmExecutions,records,pairs,intensityScaleAccepted:true,summaries:summarizeIndirectCostPairs(pairs,.05,['geometry-reuse']),beforeDispose,afterDispose,
        fullSceneAccepted:false,scope:'Actual staged owner A/B/A: changed Sun versus exact geometry reuse and explicit invalidation controls. Fixed scene residency, no spatial/camera-motion/full-scene/native/FPS acceptance.'};
    }finally{
      if(currentEncoder){full?.discard(currentEncoder);cached?.discard(currentEncoder);}
      await device.queue.onSubmittedWorkDone().catch(()=>{});await full?.dispose();await cached?.dispose();if(scope)await device.popErrorScope();
      for(const r of owned.reverse())r.destroy();closed=true;device.destroy();await lost;device.removeEventListener('uncapturederror',listener);
    }
  });
  await save('report.json',JSON.stringify({...result,pins},null,2));console.log(JSON.stringify({records:result.records.length,cached:result.beforeDispose.cached,summaries:result.summaries.map(({medianRatio,stablePairs,timingAccepted})=>({medianRatio,stablePairs,timingAccepted}))}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
