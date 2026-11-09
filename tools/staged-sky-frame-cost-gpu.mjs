import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildIndirectPrimaryFrameFixture} from './helpers/indirect-primary-frame-fixture.mjs';
import {createRetainedIndirectGpuInputs} from './helpers/retained-indirect-gpu-inputs.mjs';
import {summarizeIndirectFieldError} from './helpers/indirect-field-error.mjs';
import {createWebGPUIndirectContinuation} from '../rhi/webgpu-indirect-continuation.mjs';
import {createWebGPUStagedPointSkyIndirect} from '../rhi/webgpu-staged-point-sky-indirect.mjs';
import {packSkyRadianceFieldInput} from '../rhi/webgpu-sky-radiance-input.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runStagedSkyAffinity} from './helpers/staged-sky-affinity.mjs';

/** Experimental spatial policy only. Every actual image is checked against
 * the exact route; sampled input policy is NOT production whole-domain proof. */
export async function run([dawn,output,mode='cost']){
  assert.ok(['cost','affinity'].includes(mode));
  assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
  const pins={},save=async(name,value)=>{
    const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  for(const path of ['tools/staged-sky-frame-cost-gpu.mjs','tools/helpers/retained-indirect-gpu-inputs.mjs','tools/helpers/indirect-field-error.mjs',
    'rhi/webgpu-staged-point-sky-indirect.mjs','rhi/webgpu-indirect-continuation.mjs','rhi/webgpu-point-sky-producer.mjs',
    'engine/render/point-sky-domain-input.mjs','engine/render/sky-indirect-frame.mjs','tools/helpers/staged-sky-affinity.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const fixture=await buildIndirectPrimaryFrameFixture({width:512,height:320}),{frame,metadata,program:p,scene}=fixture;
  const primaryFrame=frame.slice();
  const m=scene.metadata,elevation=75*Math.PI/180,sun=m.up.map((v,i)=>v*Math.sin(elevation)+m.north[i]*Math.cos(elevation));frame.set(sun,40);
  const descriptor={enabled:true,indirectEnabled:true,atmosphereEnabled:true,sunEnabled:true,bodyId:'earth',modelRevision:'experimental-current-field',
    bodyCenter:m.bodyCenter,radius:m.radius,anchor:m.receivers[0].worldPosition.map((v,i)=>v+m.up[i]*8),east:m.east,up:m.up,north:m.north,
    sunDirection:sun,sunIntensity:36,atmosphereDensity:1,atmosphereThickness:1,resolution:[64,32]};
  await save('fixture.json',metadata);await save('descriptor.json',descriptor);await save('frame.bin',frame);
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const errors=[],compiles=[],cache=new Map();let result;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query'],requiredLimits:{maxStorageTexturesPerShaderStage:6}});
    const owned=[],own=x=>(owned.push(x),x),owners={},fields=[],policyFrames=[];let encoder=null,active=null,closing=false,scoped=false,primaryError=null,deny=false;
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
    const watchdog=setTimeout(()=>{errors.push('Owned staged-sky device deadline');closing=true;device.destroy();},100000);
    const host={limits:device.limits,lost:device.lost,queue:device.queue,
      ...Object.fromEntries(['createBuffer','createBindGroup','createBindGroupLayout','createPipelineLayout'].map(k=>[k,device[k].bind(device)])),
      createTexture(spec){const t=device.createTexture(spec);if(spec.label==='point-sky-phase-field')fields.push(t);return t;}};
    try{
      await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      device.pushErrorScope('validation');scoped=true;
      const inputs=await createRetainedIndirectGpuInputs({device,program:p,frame,primaryFrame,sourceScene:scene,own,save,copies:mode==='affinity'?2:1});
      const compile=role=>async request=>{
        const label=role+'-'+request.label,key=request.code+request.entryPoint+JSON.stringify(request.bindGroups);
        await save(label+'.wgsl',request.code);await save(label+'-request.json',{entryPoint:request.entryPoint,bindGroups:request.bindGroups});
        if(cache.has(key)){compiles.push({label,reused:true});return cache.get(key);}
        await writeFile(join(output,'progress.json'),JSON.stringify({phase:'compile',label}));
        const start=performance.now(),module=device.createShaderModule({code:request.code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:request.layout,compute:{module,entryPoint:request.entryPoint}});
        compiles.push({label,reused:false,ms:performance.now()-start});cache.set(key,pipeline);await writeFile(join(output,'completed.json'),JSON.stringify(compiles));return pipeline;
      };
      const common={device:host,canonical:p.canonical,selector:p.selector,sceneLayoutDescriptor:{entries:p.contracts.sceneLayout},
        indirectLayoutDescriptor:{entries:p.contracts.layouts.indirect},bodyRadius:m.radius,maxFrames:mode==='affinity'?2:1};
      owners.exact=createWebGPUIndirectContinuation({...common,compile:compile('exact')});await owners.exact.prepare();
      owners.field=createWebGPUStagedPointSkyIndirect({...common,compile:compile('field'),packInput(s,o,d,ready){
        if(deny)return null;const data=packSkyRadianceFieldInput(s,o,d,ready);data[3]=Math.sin(2*Math.PI/180);data[7]=Math.sin(89*Math.PI/180);
        data[11]=1;data[15]=1;data[18]=-16;data[19]=16;const caller=policyFrames.shift();if(caller)caller[43]=72;return data;}});await owners.field.prepare();
      if(mode==='affinity'){
        result=await runStagedSkyAffinity({device,owners,inputs,frame,descriptor,scene,fields,save,
          track(owner,e){active=owner;encoder=e;},queuePolicyFrames(frames){policyFrames.push(...frames);}});
        assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      }else{
      const width=512,height=320,samples=6,queries=own(device.createQuerySet({type:'timestamp',count:24}));
      const resolve=inputs.buffer(192,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),timeRead=inputs.buffer(192,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const read=inputs.buffer(width*height*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),poison=inputs.buffer(new Uint16Array(width*height*4).fill(0x7e00),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const args={uniforms:frame.subarray(0,124),descriptor,renderOrigin:m.origin,maxDistance:32,sceneEntries:inputs.sceneEntries,geometry:inputs.geometry,
        views:inputs.views,width,height,targetWidth:width,targetHeight:height};let firstExact=null,firstField=null,query=0;const records=[];
      const encode=async(role,pair)=>{
        active=owners[role];encoder=device.createCommandEncoder();encoder.copyBufferToTexture({buffer:poison,bytesPerRow:width*8},{texture:inputs.targets.get(9)},[width,height]);
        const first=query;if(pair>=0){const marker=encoder.beginComputePass({timestampWrites:{querySet:queries,beginningOfPassWriteIndex:query++}});marker.end();}
        const start=performance.now();assert.equal(active.encode({...args,encoder}),true);const cpuEncodeMs=performance.now()-start;
        if(pair>=0){const marker=encoder.beginComputePass({timestampWrites:{querySet:queries,endOfPassWriteIndex:query++}});marker.end();}
        encoder.copyTextureToBuffer({texture:inputs.targets.get(9)},{buffer:read,bytesPerRow:width*8},[width,height]);
        device.queue.submit([encoder.finish()]);const done=active.afterSubmit(encoder);encoder=null;await done;
        await read.mapAsync(GPUMapMode.READ);let bytes;try{bytes=Buffer.from(read.getMappedRange().slice(0));}finally{read.unmap();}
        if(role==='exact'){if(firstExact)assert.deepEqual(bytes,firstExact);else firstExact=bytes;}
        else if(!deny){if(firstField)assert.deepEqual(bytes,firstField);else firstField=bytes;}
        if(pair>=0){await save(role+'-'+pair+'.bin',bytes);records.push({role,pair,query:first,cpuEncodeMs});}return bytes;
      };
      for(let pair=-1;pair<samples;pair++)for(const role of pair%2===0?['exact','field']:['field','exact']){
        await writeFile(join(output,'progress.json'),JSON.stringify({phase:pair<0?'warm':'timed',pair,role}));await encode(role,pair);}
      const accuracy=summarizeIndirectFieldError(firstExact,firstField,inputs.material);await save('accuracy.json',accuracy);
      deny=true;const fallback=await encode('field',-1);assert.deepEqual(fallback,firstExact);await save('denied-exact.bin',fallback);
      assert.equal(fields.length,1);const tableRead=inputs.buffer(64*32*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      encoder=device.createCommandEncoder();encoder.resolveQuerySet(queries,0,24,resolve,0);encoder.copyBufferToBuffer(resolve,0,timeRead,0,192);
      encoder.copyTextureToBuffer({texture:fields[0]},{buffer:tableRead,bytesPerRow:64*16},[64,32]);device.queue.submit([encoder.finish()]);encoder=null;await device.queue.onSubmittedWorkDone();
      for(const [name,b] of [['timestamps.bin',timeRead],['field-table.bin',tableRead]]){await b.mapAsync(GPUMapMode.READ);let bytes;try{bytes=Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}await save(name,bytes);
        if(name==='timestamps.bin')for(const r of records){const a=bytes.readBigUInt64LE(r.query*8),z=bytes.readBigUInt64LE(r.query*8+8);assert.ok(z>a);r.gpuMs=Number(z-a)/1e6;}
        else for(let i=0;i<64*32;i++){for(let c=0;c<3;c++)assert.ok(Number.isFinite(bytes.readFloatLE(i*16+c*4))&&bytes.readFloatLE(i*16+c*4)>=0);assert.equal(bytes.readFloatLE(i*16+12),1);}}
      const median=role=>{const x=records.filter(r=>r.role===role).map(r=>r.gpuMs).sort((a,b)=>a-b);return(x[2]+x[3])/2;};
      const before=owners.field.status(),statuses={};for(const [role,owner] of Object.entries(owners)){await owner.dispose();statuses[role]=owner.status();}
      assert.equal(before.fieldFrames,7);assert.equal(before.exactFrames,1);assert.equal(before.producer.geometryBuilds,1);assert.equal(before.producer.reuses,6);
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      result={executionPassed:true,accuracyPassed:accuracy.passed,width,height,samples,records,exactMs:median('exact'),fieldMs:median('field'),before,statuses,accuracy,
        scope:'Producer-inclusive staged point-sky vs exact tiled GI on retained real primary image at Sun75. Experimental32m spatial policy only; not whole-domain, native, ordinary browser or default activation acceptance.'};
      }
    }catch(error){primaryError=error;throw error;}
    finally{
      const failures=[];try{if(encoder)active?.discard(encoder);}catch(e){failures.push(e);}
      try{await device.queue.onSubmittedWorkDone();}catch(e){failures.push(e);closing=true;device.destroy();await lost;}
      for(const owner of Object.values(owners))try{await owner.dispose();}catch(e){failures.push(e);}
      try{if(scoped){const e=await device.popErrorScope();await save('failed-validation.json',{message:e?.message??null,errors});}}catch(e){failures.push(e);}
      for(const r of owned.reverse())try{r.destroy();}catch(e){failures.push(e);}
      closing=true;device.destroy();await lost;clearTimeout(watchdog);device.removeEventListener('uncapturederror',listener);
      if(failures.length)throw new AggregateError(primaryError?[primaryError,...failures]:failures,'Staged field cleanup failed',{cause:primaryError??failures[0]});
    }
  });
  assert.deepEqual(errors,[]);await save('report.json',{...result,compiles,errors,pins});assert.equal(result.accuracyPassed,true,'Full-frame sky-field accuracy rejected');return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
