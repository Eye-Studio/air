import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildIndirectPrimaryFrameFixture} from './helpers/indirect-primary-frame-fixture.mjs';
import {readIndirectPrimaryEvidence} from './helpers/indirect-primary-evidence-reader.mjs';
import {compareIndirectHalfFrames} from './helpers/indirect-half-comparison.mjs';
import {createResidentFirstBodyWGSL} from './research/resident-first-body.mjs';
import {createWebGPUIndirectContinuation} from '../rhi/webgpu-indirect-continuation.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

/** Matched original/candidate GI over the same retained, actual primary camera
 * targets. No synthetic geometry or atmosphere miss substitution. */
export async function run([dawn,output]){
  assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
  const pins={},save=async(name,value)=>{
    const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  for(const path of ['tools/resident-prefix-cost-gpu.mjs','tools/research/resident-first-body.mjs',
    'shaders/webgpu/resident-prefix-certificate.mjs','rhi/webgpu-indirect-continuation.mjs','shaders/webgpu/indirect-sky-continuation.mjs',
    'tools/helpers/indirect-half-comparison.mjs','tools/helpers/indirect-primary-evidence-reader.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const retained=readIndirectPrimaryEvidence(),prior=retained.report;
  const fixture=await buildIndirectPrimaryFrameFixture({width:512,height:320}),{frame,metadata,program:p}=fixture;
  assert.deepEqual(Buffer.from(frame.buffer),retained.read('frame.bin'));
  const width=frame[0],height=frame[1],samples=6;
  await save('fixture.json',metadata);await save('frame.bin',frame);await save('contracts.json',p.contracts);
  const candidate=createResidentFirstBodyWGSL({canonical:p.canonical,selector:p.selector});
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const errors=[],compiles=[],cache=new Map();let result;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    assert.ok(adapter.features.has('timestamp-query'));
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query'],requiredLimits:{maxStorageTexturesPerShaderStage:6}});
    const owned=[],own=x=>(owned.push(x),x),owners={};let encoder=null,activeOwner=null,closing=false,scoped=false,primaryError=null;
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
    const buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    try{
      await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      device.pushErrorScope('validation');scoped=true;
      const resources=new Map([[0,buffer(frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST)]]);
      for(const binding of [1,6,7,12,16,17,18]){const data=retained.read('scene-'+binding+'.bin');resources.set(binding,buffer(data,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST));await save('scene-'+binding+'.bin',data);}
      const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
      const texel=retained.read('material-placeholder.bin');device.queue.writeTexture({texture:dummy},texel,{bytesPerRow:4},[1,1]);
      const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'}),sceneEntries=p.contracts.sceneLayout.map(e=>({binding:e.binding,
        resource:e.buffer?{buffer:resources.get(e.binding)}:e.binding===2?sampler:dummy.createView()}));
      const geometry={terrain:{buffer:resources.get(16),epoch:Object.freeze({})},relief:{buffer:resources.get(18),epoch:Object.freeze({})}};
      const targets=new Map();
      for(const binding of p.contracts.bindings.indirect){const format=binding===0?'rgba32float':'rgba16float';
        const texture=own(device.createTexture({size:[width,height],format,usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST}));targets.set(binding,texture);
        if(binding!==9){const data=retained.read(binding===8?'base.bin':'target-'+binding+'.bin');await save('input-'+binding+'.bin',data);
          device.queue.writeTexture({texture},data,{bytesPerRow:width*(binding===0?16:8)},[width,height]);}}
      const views=Object.fromEntries(Object.entries({0:'gbufHit0View',1:'gbufHit1View',2:'gbufHit2View',3:'gbufHit3View',8:'fxScratchView',9:'fxTempView'})
        .map(([b,k])=>[k,targets.get(Number(b)).createView()]));
      for(const [role,canonical] of [['reference',p.canonical],['resident',candidate]]){
        const compile=async request=>{
          const label=role+'-'+request.label,key=request.code+request.entryPoint+JSON.stringify(request.bindGroups);
          await save(label+'.wgsl',request.code);await save(label+'-request.json',{entryPoint:request.entryPoint,bindGroups:request.bindGroups});
          if(cache.has(key)){compiles.push({label,reused:true});return cache.get(key);}
          await writeFile(join(output,'progress.json'),JSON.stringify({phase:'compile',label}));
          const start=performance.now(),module=device.createShaderModule({code:request.code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
          const pipeline=await device.createComputePipelineAsync({layout:request.layout,compute:{module,entryPoint:request.entryPoint}});
          compiles.push({label,ms:performance.now()-start,reused:false});cache.set(key,pipeline);await writeFile(join(output,'completed.json'),JSON.stringify(compiles));return pipeline;
        };
        owners[role]=createWebGPUIndirectContinuation({device,canonical,selector:p.selector,sceneLayoutDescriptor:{entries:p.contracts.sceneLayout},
          indirectLayoutDescriptor:{entries:p.contracts.layouts.indirect},bodyRadius:metadata.radius,maxFrames:1,compile});await owners[role].prepare();
      }
      const querySet=own(device.createQuerySet({type:'timestamp',count:samples*4}));
      const resolve=buffer(samples*32,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),timeRead=buffer(samples*32,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const poison=buffer(new Uint16Array(width*height*4).fill(0x7e00),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const read=buffer(width*height*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),records=[];let query=0,referenceOutput=null;
      const expected=retained.read('target-9.bin');await save('retained-reference.bin',expected);
      for(let pair=-1;pair<samples;pair++)for(const role of pair%2===0?['reference','resident']:['resident','reference']){
        await writeFile(join(output,'progress.json'),JSON.stringify({phase:pair<0?'warm':'timed',pair,role}));
        activeOwner=owners[role];encoder=device.createCommandEncoder();
        encoder.copyBufferToTexture({buffer:poison,bytesPerRow:width*8},{texture:targets.get(9)},[width,height]);
        const first=query;if(pair>=0){const marker=encoder.beginComputePass({timestampWrites:{querySet,beginningOfPassWriteIndex:query++}});marker.end();}
        const start=performance.now();assert.equal(activeOwner.encode({encoder,uniforms:frame.subarray(0,124),renderOrigin:metadata.origin,sceneEntries,geometry,views,
          width,height,targetWidth:width,targetHeight:height}),true);const cpuEncodeMs=performance.now()-start;
        if(pair>=0){const marker=encoder.beginComputePass({timestampWrites:{querySet,endOfPassWriteIndex:query++}});marker.end();}
        encoder.copyTextureToBuffer({texture:targets.get(9)},{buffer:read,bytesPerRow:width*8},[width,height]);
        device.queue.submit([encoder.finish()]);const done=activeOwner.afterSubmit(encoder);encoder=null;await done;
        await read.mapAsync(GPUMapMode.READ);let bytes;try{bytes=Buffer.from(read.getMappedRange().slice(0));}finally{read.unmap();}
        const comparison=compareIndirectHalfFrames(expected,bytes);assert.equal(comparison.passed,true,JSON.stringify(comparison));
        if(role==='reference'){assert.deepEqual(bytes,expected);referenceOutput=bytes;}
        if(pair>=0){await save(role+'-'+pair+'.bin',bytes);records.push({pair,role,query:first,cpuEncodeMs,comparison});}
      }
      assert.equal(query,samples*4);assert.ok(referenceOutput);
      encoder=device.createCommandEncoder();encoder.resolveQuerySet(querySet,0,query,resolve,0);encoder.copyBufferToBuffer(resolve,0,timeRead,0,samples*32);
      device.queue.submit([encoder.finish()]);encoder=null;await device.queue.onSubmittedWorkDone();
      await timeRead.mapAsync(GPUMapMode.READ);let timeBytes;try{timeBytes=Buffer.from(timeRead.getMappedRange().slice(0));}finally{timeRead.unmap();}await save('timestamps.bin',timeBytes);
      for(const record of records){const at=record.query*8,a=timeBytes.readBigUInt64LE(at),b=timeBytes.readBigUInt64LE(at+8);assert.ok(b>a);record.gpuMs=Number(b-a)/1e6;assert.ok(Number.isFinite(record.gpuMs));}
      const median=values=>{const v=values.sort((a,b)=>a-b);return(v[2]+v[3])/2;};
      const referenceMs=median(records.filter(r=>r.role==='reference').map(r=>r.gpuMs)),residentMs=median(records.filter(r=>r.role==='resident').map(r=>r.gpuMs));
      const statuses={};for(const [role,owner] of Object.entries(owners)){await owner.dispose();statuses[role]=owner.status();}
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      result={passed:true,width,height,samples,records,referenceMs,residentMs,speedup:referenceMs/residentMs,statuses,
        sourceInputReport:prior.scope,scope:'Matched current-source exact GI vs resident-prefix candidate on retained real primary camera buffers. No primary/direct/post/presentation cost, ordinary frontend, arbitrary domain or default promotion acceptance.'};
    }catch(error){primaryError=error;throw error;}
    finally{
      const failures=[];try{if(encoder)activeOwner?.discard(encoder);}catch(e){failures.push(e);}
      try{await device.queue.onSubmittedWorkDone();}catch(e){failures.push(e);closing=true;device.destroy();await lost;}
      for(const owner of Object.values(owners))try{await owner.dispose();}catch(e){failures.push(e);}
      try{if(scoped){const e=await device.popErrorScope();await save('failed-validation.json',{message:e?.message??null,errors});}}catch(e){failures.push(e);}
      for(const r of owned.reverse())try{r.destroy();}catch(e){failures.push(e);}
      closing=true;device.destroy();await lost;device.removeEventListener('uncapturederror',listener);
      if(failures.length)throw new AggregateError(primaryError?[primaryError,...failures]:failures,'Resident-prefix cleanup failed',{cause:primaryError??failures[0]});
    }
  });
  assert.deepEqual(errors,[]);
  await save('report.json',{...result,compiles,errors,pins});return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
