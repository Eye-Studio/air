import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {buildIndirectPrimaryFrameFixture} from './helpers/indirect-primary-frame-fixture.mjs';
import {createRetainedIndirectGpuInputs} from './helpers/retained-indirect-gpu-inputs.mjs';
import {buildIndirectMotionFrames} from './helpers/indirect-motion-fixtures.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {createWebGPUIndirectContinuation} from '../rhi/webgpu-indirect-continuation.mjs';
import {createWebGPUReconstructedIndirect} from '../rhi/webgpu-reconstructed-indirect.mjs';
import {createProgressiveCore} from '../rhi/progressive-core.mjs';
import {createReliefPreparationLease} from '../rhi/relief-preparation-lease.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

/** Actual Pro compiler/bank + selected target-dispatch branch, three fresh
 * primary cameras. Not the complete browser core, actor, native or game FPS. */
export async function run([dawn,output]){
  assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
  const pins={},save=async(name,value)=>{const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};};
  for(const path of ['tools/reconstructed-indirect-host-motion-gpu.mjs','tools/helpers/indirect-motion-fixtures.mjs',
    'rhi/webgpu-pro-pipelines.js','rhi/webgpu-frame-targets.js','rhi/webgpu.js','env/browser/modules.mjs','rhi/webgpu-reconstructed-indirect.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const fixture=await buildIndirectPrimaryFrameFixture({width:512,height:320}),{frame,scene,metadata,program:p}=fixture;
  const frames=buildIndirectMotionFrames({frame,metadata,bodyCenter:scene.metadata.bodyCenter});
  await save('fixture.json',metadata);const h=await loadRayTransport('glass');
  const proSource=await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
  const targetsSource=await readFile(new URL('../rhi/webgpu-frame-targets.js',import.meta.url),'utf8');
  const start=targetsSource.indexOf('      dispatchProRender('),method=targetsSource.slice(start,targetsSource.indexOf('      dispose: destroyFrameTextures',start)).trim().replace(/,$/,'');assert.ok(start>0);
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const errors=[],compiles=[],stages=[],cache=new Map();let result;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    assert.ok(adapter.limits.maxStorageTexturesPerShaderStage>=8,'The existing full Pro output layout requires eight-texture device admission');
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query'],requiredLimits:{maxStorageTexturesPerShaderStage:8}});
    const owned=[],own=r=>(owned.push(r),r);let pro=null,reference=null,encoder=null,closing=false,scoped=false,primaryError=null,captured=null,ticket=null,stageLabel='initial';
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
    const watchdog=setTimeout(()=>{errors.push('Pro motion device deadline');closing=true;device.destroy();},100000);
    try{
      device.pushErrorScope('validation');scoped=true;
      await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      const inputs=await createRetainedIndirectGpuInputs({device,program:p,frame,primaryFrame:frame.slice(),sourceScene:scene,own,save});
      const entries=new Map(inputs.sceneEntries.map(e=>[e.binding,e.resource]));
      const pipelineCache={async getCompute(d,request){
        request.assertOpen?.();const key=request.code+request.entryPoint+JSON.stringify(request.bindGroups);
        if(cache.has(key)){compiles.push({stage:stageLabel,entryPoint:request.entryPoint,reused:true});return cache.get(key);}
        const id='compile-'+String(compiles.length).padStart(3,'0');await save(id+'.wgsl',request.code);await save(id+'-request.json',{stage:stageLabel,entryPoint:request.entryPoint,bindGroups:request.bindGroups});
        await writeFile(join(output,'progress.json'),JSON.stringify({phase:'compile',id,stage:stageLabel}));
        const begin=performance.now(),module=d.createShaderModule({code:request.code});
        const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message,lineNum:m.lineNum}));await save(id+'-diagnostics.json',messages);assert.deepEqual(messages.filter(m=>m.type==='error'),[]);
        const layout=d.createPipelineLayout({bindGroupLayouts:request.bindGroups.map(g=>d.createBindGroupLayout(g))});
        const pipeline=await d.createComputePipelineAsync({layout,compute:{module,entryPoint:request.entryPoint}});request.assertOpen?.();
        compiles.push({id,stage:stageLabel,entryPoint:request.entryPoint,reused:false,ms:performance.now()-begin});cache.set(key,pipeline);return pipeline;
      }};
      h.window.EngineProgressiveCore={create:createProgressiveCore};h.window.EngineReliefPreparationLease={create:createReliefPreparationLease};
      h.window.EngineIndirectContinuation={createReconstructed(options){captured=options;const owner=createWebGPUReconstructedIndirect(options);
        return Object.freeze({...owner,encode(input){ticket=owner.encode(input);return ticket;}});}};
      vm.runInNewContext(proSource,{window:h.window,GPUShaderStage:{COMPUTE:4},performance,console});
      const sceneBuffers=Object.fromEntries([[1,'sphereBuffer'],[6,'boxBuffer'],[7,'characterBuffer'],[12,'lineLightBuffer'],[16,'terrainBuffer'],[17,'waterBuffer'],[18,'globalReliefBuffer']].map(([b,k])=>[k,entries.get(b).buffer]));
      sceneBuffers.getGeometrySnapshot=()=>inputs.geometry;
      const sceneTextures={sampler:entries.get(2),...Object.fromEntries([[3,'groundTextureView'],[4,'nightTextureView'],[5,'terrainTextureView'],[8,'characterColorView'],[9,'characterNormalView'],[10,'characterMetallicView'],[11,'characterRoughnessView'],[13,'labFloorView'],[14,'labWallView'],[15,'labCeilingView']].map(([b,k])=>[k,entries.get(b)]))};
      pro=await h.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,{maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,primaryTransmission:false,lineLighting:false,cloudTransport:false,globalRelief:true,
        pointSampleFusion:false,reliefDirectionalBounds:false,solarParentDirectionalBounds:false,progressiveCore:true,sceneBuffers,sceneTextures,pipelineCache,
        async onStage(label,work){stageLabel=label;const begin=performance.now(),value=await work();stages.push({label,ms:performance.now()-begin});return value;}});
      await pro.prepareIndirectContinuation({bodyRadius:metadata.radius,reconstruction:true,maxFrames:1});
      assert.ok(captured);assert.equal(pro.getIndirectContinuationStatus().prepared,true);assert.equal(pro.getIndirectContinuationStatus().ready,false);
      assert.equal(pro.publishIndirectContinuation(),true);assert.equal(pro.publishIndirectContinuation(),false);assert.equal(pro.getIndirectContinuationStatus().ready,true);
      await save('pro-canonical.wgsl',captured.canonical);
      reference=createWebGPUIndirectContinuation({...captured,maxFrames:1});await reference.prepare();
      const primaryScene=pro.createSceneBindGroup(entries.get(0).buffer),primaryGroup=device.createBindGroup({layout:pro.pipelines.trace.getBindGroupLayout(1),entries:[0,1,2,3].map(binding=>({binding,resource:inputs.targets.get(binding).createView()}))});
      const width=512,height=320,pixels=width*height;
      // Execute the real target method's indirect branch in isolation, not the
      // unrelated unprepared progressive core or presentation/optics passes.
      const dispatcher=vm.runInNewContext(`({${method}})`,{window:h.window,targetWidth:width,targetHeight:height,currentViewSlot:0,aerialComparison:null});dispatcher.getProBufferViews=()=>inputs.views;
      const selected={...pro,getDispatchPlan:()=>({passes:['indirect'],atmosphereInput:null})};
      const queries=own(device.createQuerySet({type:'timestamp',count:18})),resolve=inputs.buffer(144,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),timeRead=inputs.buffer(144,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const read=()=>inputs.buffer(pixels*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),exactRead=read(),candidateRead=read(),sparseRead=read();
      const hitRead=inputs.buffer(pixels*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),coverageRead=inputs.buffer(pixels*4,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const poison=inputs.buffer(new Uint16Array(pixels*4).fill(0x7e00),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST),hitPoison=inputs.buffer(new Uint32Array(pixels*4).fill(0x7fc0a111),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const readBytes=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
      const records=[];let priorHit=null;
      for(const [index,view]of frames.entries()){
        await save(view.name+'-frame.bin',view.frame);device.queue.writeBuffer(entries.get(0).buffer,0,view.frame);
        const args={uniforms:view.frame.subarray(0,124),renderOrigin:view.renderOrigin,geometry:inputs.geometry,sceneEntries:inputs.sceneEntries,views:inputs.views,width,height,targetWidth:width,targetHeight:height};
        encoder=device.createCommandEncoder();for(const b of [0,1,2,3])encoder.copyBufferToTexture({buffer:b===0?hitPoison:poison,bytesPerRow:width*(b===0?16:8)},{texture:inputs.targets.get(b)},[width,height]);
        const q=index*6,primary=encoder.beginComputePass({timestampWrites:{querySet:queries,beginningOfPassWriteIndex:q,endOfPassWriteIndex:q+1}});
        primary.setPipeline(pro.pipelines.trace);primary.setBindGroup(0,primaryScene);primary.setBindGroup(1,primaryGroup);primary.dispatchWorkgroups(64,40);primary.end();
        encoder.copyTextureToBuffer({texture:inputs.targets.get(0)},{buffer:hitRead,bytesPerRow:width*16},[width,height]);
        const mark=slot=>{const p=encoder.beginComputePass({timestampWrites:{querySet:queries,...slot}});p.end();};
        encoder.copyBufferToTexture({buffer:poison,bytesPerRow:width*8},{texture:inputs.targets.get(9)},[width,height]);
        mark({beginningOfPassWriteIndex:q+2});assert.equal(reference.encode({...args,encoder}),true);mark({endOfPassWriteIndex:q+3});
        encoder.copyTextureToBuffer({texture:inputs.targets.get(9)},{buffer:exactRead,bytesPerRow:width*8},[width,height]);
        encoder.copyBufferToTexture({buffer:poison,bytesPerRow:width*8},{texture:inputs.targets.get(9)},[width,height]);
        mark({beginningOfPassWriteIndex:q+4});dispatcher.dispatchProRender(encoder,selected,primaryScene,{},
          {viewWidth:width,viewHeight:height,indirectContinuation:{uniforms:args.uniforms,renderOrigin:view.renderOrigin}});mark({endOfPassWriteIndex:q+5});assert.ok(ticket);
        encoder.copyTextureToBuffer({texture:inputs.targets.get(9)},{buffer:candidateRead,bytesPerRow:width*8},[width,height]);
        encoder.copyTextureToBuffer({texture:ticket.sparseTexture},{buffer:sparseRead,bytesPerRow:width*8},[width,height]);encoder.copyBufferToBuffer(ticket.coverageBuffer,0,coverageRead,0,pixels*4);
        device.queue.submit([encoder.finish()]);const jobs=[reference.afterSubmit(encoder),pro.afterSkyIndirectSubmit(encoder)];encoder=null;await Promise.all(jobs);
        const hit=await readBytes(hitRead),exact=await readBytes(exactRead),candidate=await readBytes(candidateRead),sparse=await readBytes(sparseRead),coverage=await readBytes(coverageRead);
        if(priorHit)assert.notDeepEqual(hit,priorHit,'Fresh moving primary camera must not reuse frozen hit data');priorHit=hit;
        for(const [name,data]of [['hit0',hit],['exact',exact],['candidate',candidate],['sparse',sparse],['coverage',coverage]])await save(view.name+'-'+name+'.bin',data);
        const counts=[0,0,0,0];let sampled=0,filled=0;
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
          const i=y*width+x,code=coverage.readUInt32LE(i*4);assert.ok(code<=3);counts[code]++;
          for(let c=0;c<4;c++){const value=decodeHalf(candidate.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(value)&&value>=0);if(c===3)assert.equal(candidate.readUInt16LE(i*8+c*2),exact.readUInt16LE(i*8+c*2));}
          if(x%2===0&&y%2===0){assert.deepEqual(sparse.subarray(i*8,i*8+8),exact.subarray(i*8,i*8+8));sampled++;}
          if(code===0){assert.deepEqual(candidate.subarray(i*8,i*8+8),exact.subarray(i*8,i*8+8));filled++;}
          if(hit.readFloatLE(i*16+12)>=80){assert.equal(code,3);assert.deepEqual(candidate.subarray(i*8,i*8+8),exact.subarray(i*8,i*8+8));}
        }
        assert.equal(sampled,pixels/4);assert.ok(counts[2]>1000);records.push({name:view.name,query:q,serial:view.frame[123],counts,sampled,filled});ticket=null;
      }
      encoder=device.createCommandEncoder();encoder.resolveQuerySet(queries,0,18,resolve,0);encoder.copyBufferToBuffer(resolve,0,timeRead,0,144);device.queue.submit([encoder.finish()]);encoder=null;await device.queue.onSubmittedWorkDone();
      const timestamps=await readBytes(timeRead);await save('timestamps.bin',timestamps);
      for(const r of records)for(const [offset,name]of [[0,'primaryMs'],[2,'exactMs'],[4,'reconstructedMs']]){const begin=timestamps.readBigUInt64LE((r.query+offset)*8),end=timestamps.readBigUInt64LE((r.query+offset+1)*8);assert.ok(end>begin);r[name]=Number(end-begin)/1e6;}
      const before=pro.getIndirectContinuationStatus();await reference.dispose();await pro.stopCompilation();await pro.disposeSkyIndirect();const after=pro.getIndirectContinuationStatus();
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      result={executionPassed:true,records,before,after,stages,scope:'Actual Pro central compiler/bank and actual target indirect branch selected in isolation; three fresh primary cameras with sparse/exact-fill checks. No full progressive core, actor, presentation, browser FPS, native or temporal-quality acceptance.'};
    }catch(error){primaryError=error;throw error;}
    finally{
      const failures=[];if(encoder)for(const owner of [reference,pro])try{owner?.discard?.(encoder);owner?.discardSkyIndirect?.(encoder);}catch(e){failures.push(e);}
      try{await device.queue.onSubmittedWorkDone();}catch(e){failures.push(e);closing=true;device.destroy();await lost;}
      try{await reference?.dispose();}catch(e){failures.push(e);}try{await pro?.stopCompilation();await pro?.disposeSkyIndirect();}catch(e){failures.push(e);}
      try{if(scoped){const e=await device.popErrorScope();await save('failed-validation.json',{message:e?.message??null,errors});}}catch(e){failures.push(e);}
      for(const r of owned.reverse())try{r.destroy();}catch(e){failures.push(e);}closing=true;device.destroy();await lost;clearTimeout(watchdog);device.removeEventListener('uncapturederror',listener);
      if(failures.length)throw new AggregateError(primaryError?[primaryError,...failures]:failures,'Pro motion cleanup failed',{cause:primaryError??failures[0]});
    }
  });
  assert.deepEqual(errors,[]);await save('report.json',{...result,compiles,errors,pins});return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
