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
import {createIndirectTechniqueDemand} from '../rhi/indirect-technique-demand.mjs';
import {PNG} from 'pngjs';

// Full-Pro composition stores GI once more in F16 than the monolithic path.
// For nonnegative radiance, two ULP cover that extra rounding plus the final
// store; downstream atmosphere/output get four ULP. This is not a quality gate.
export function assertFullProSample(actual,expected,offset,ulps){
  assert.ok(ulps===2||ulps===4,'Explicit two/four-ULP numeric budget required');
  for(let c=0;c<4;c++){
    const a=actual.readUInt16LE(offset+c*2),b=expected.readUInt16LE(offset+c*2);
    if(c===3){assert.equal(a,b);continue;}
    const x=decodeHalf(a),y=decodeHalf(b),step=2**(Math.max(1,(Math.max(a,b)>>>10)&31)-25);
    assert.ok(Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&y>=0&&Math.abs(x-y)<=ulps*step,
      `Full-Pro sample differs by more than ${ulps} F16 ULP: ${x} vs ${y}`);
  }
}

/** Actual Pro compiler/bank + selected target-dispatch branch, three fresh
 * primary cameras. Not the complete browser core, actor, native or game FPS. */
export async function run([dawn,output,mode='indirect']){
  assert.ok(['indirect','full-pro'].includes(mode),'Explicit indirect or full-pro scope required');
  const fullPro=mode==='full-pro';
  assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
  const pins={},save=async(name,value)=>{const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};};
  for(const path of ['tools/reconstructed-indirect-host-motion-gpu.mjs','tools/helpers/indirect-motion-fixtures.mjs',
    'rhi/webgpu-pro-pipelines.js','rhi/webgpu-frame-targets.js','rhi/webgpu.js','env/browser/modules.mjs','rhi/webgpu-reconstructed-indirect.mjs',
    'rhi/webgpu-glass-transport.js','rhi/glass-transport-plan.js','engine/render/reflection-demand.js','rhi/indirect-technique-demand.mjs'])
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
    const owned=[],own=r=>(owned.push(r),r);let pro=null,reference=null,encoder=null,closing=false,scoped=false,primaryError=null,captured=null,ticket=null,stageLabel='initial',demand=null,dispatchContext=null;
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
    const watchdog=setTimeout(()=>{errors.push('Pro motion device deadline');closing=true;device.destroy();},fullPro?240000:100000);
    try{
      device.pushErrorScope('validation');scoped=true;
      await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      const inputs=await createRetainedIndirectGpuInputs({device,program:p,frame,primaryFrame:frame.slice(),sourceScene:scene,own,save});
      if(fullPro)for(const [binding,key]of [[4,'litColorView'],[5,'fxColorView'],[6,'sceneOutView'],[7,'focusOutView']]){
        const texture=own(device.createTexture({size:[512,320],format:'rgba16float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST}));
        inputs.targets.set(binding,texture);inputs.views[key]=texture.createView();
      }
      const entries=new Map(inputs.sceneEntries.map(e=>[e.binding,e.resource]));
      const pipelineCache={async getCompute(d,request){
        assert.ok(!closing,'GPU probe deadline reached before compiler admission');
        request.assertOpen?.();const key=request.code+request.entryPoint+JSON.stringify(request.bindGroups);
        if(cache.has(key)){compiles.push({stage:stageLabel,entryPoint:request.entryPoint,reused:true});return cache.get(key);}
        const id='compile-'+String(compiles.length).padStart(3,'0');await save(id+'.wgsl',request.code);await save(id+'-request.json',{stage:stageLabel,entryPoint:request.entryPoint,bindGroups:request.bindGroups});
        await writeFile(join(output,'progress.json'),JSON.stringify({phase:'compile',id,stage:stageLabel}));
        const begin=performance.now(),module=d.createShaderModule({code:request.code});
        const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message,lineNum:m.lineNum}));await save(id+'-diagnostics.json',messages);assert.deepEqual(messages.filter(m=>m.type==='error'),[]);
        assert.ok(!closing,'GPU probe deadline reached before pipeline compilation');
        const layout=d.createPipelineLayout({bindGroupLayouts:request.bindGroups.map(g=>d.createBindGroupLayout(g))});
        const pipeline=await d.createComputePipelineAsync({layout,compute:{module,entryPoint:request.entryPoint}});request.assertOpen?.();
        assert.ok(!closing,'GPU probe deadline reached during pipeline compilation');
        compiles.push({id,stage:stageLabel,entryPoint:request.entryPoint,reused:false,ms:performance.now()-begin});cache.set(key,pipeline);return pipeline;
      }};
      h.window.EngineProgressiveCore={create:createProgressiveCore};h.window.EngineReliefPreparationLease={create:createReliefPreparationLease};
      h.window.EngineIndirectContinuation={createReconstructed(options){captured=options;const owner=createWebGPUReconstructedIndirect(options);
        return Object.freeze({...owner,encode(input){ticket=owner.encode(input);return ticket;}});}};
      for(const path of ['engine/render/reflection-demand.js','rhi/glass-transport-plan.js','rhi/webgpu-glass-transport.js'])
        vm.runInNewContext(await readFile(new URL('../'+path,import.meta.url),'utf8'),{window:h.window,GPUBufferUsage,performance,console});
      vm.runInNewContext(proSource,{window:h.window,GPUShaderStage:{COMPUTE:4},performance,console});
      const sceneBuffers=Object.fromEntries([[1,'sphereBuffer'],[6,'boxBuffer'],[7,'characterBuffer'],[12,'lineLightBuffer'],[16,'terrainBuffer'],[17,'waterBuffer'],[18,'globalReliefBuffer']].map(([b,k])=>[k,entries.get(b).buffer]));
      sceneBuffers.getGeometrySnapshot=()=>inputs.geometry;
      const sceneTextures={sampler:entries.get(2),...Object.fromEntries([[3,'groundTextureView'],[4,'nightTextureView'],[5,'terrainTextureView'],[8,'characterColorView'],[9,'characterNormalView'],[10,'characterMetallicView'],[11,'characterRoughnessView'],[13,'labFloorView'],[14,'labWallView'],[15,'labCeilingView']].map(([b,k])=>[k,entries.get(b)]))};
      pro=await h.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,{maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,primaryTransmission:false,lineLighting:false,cloudTransport:false,globalRelief:true,
        pointSampleFusion:false,reliefDirectionalBounds:false,solarParentDirectionalBounds:false,progressiveCore:true,sceneBuffers,sceneTextures,pipelineCache,
        async onStage(label,work){stageLabel=label;const begin=performance.now(),value=await work();stages.push({label,ms:performance.now()-begin});return value;}});
      if(fullPro){
        await pro.requestCoreCompilation();await pro.whenCorePrepared();pro.publishCore();
        await pro.compileReflectionPasses({skipGlossy:true,skipIndirect:false,skipSpecular:false});
        demand=createIndirectTechniqueDemand({
          async prepare(){await pro.compilePass('indirect',{quiet:true});await pro.prepareIndirectContinuation({bodyRadius:metadata.radius,reconstruction:true,maxFrames:1});},
          setDemand:value=>pro.setIndirectContinuationDemand(value),publish:()=>pro.publishIndirectContinuation(),
          getRuntimeStatus:()=>pro.getIndirectContinuationStatus(),isClosed:()=>closing,
        });
        demand.beginFrame({real:true,requested:true,eligible:true});
        while(demand.getStatus().preparing)await new Promise(resolve=>setImmediate(resolve));
        assert.equal(demand.getStatus().failed,false,demand.getStatus().error??'Preparation failed');
      }else await pro.prepareIndirectContinuation({bodyRadius:metadata.radius,reconstruction:true,maxFrames:1});
      assert.ok(captured);assert.equal(pro.getIndirectContinuationStatus().prepared,true);assert.equal(pro.getIndirectContinuationStatus().ready,false);
      assert.equal(fullPro?demand.beginFrame({real:true,requested:true,eligible:true}):pro.publishIndirectContinuation(),true);
      assert.equal(pro.publishIndirectContinuation(),false);assert.equal(pro.getIndirectContinuationStatus().ready,true);
      await save('pro-canonical.wgsl',captured.canonical);
      if(!fullPro){reference=createWebGPUIndirectContinuation({...captured,maxFrames:1});await reference.prepare();}
      const primaryScene=pro.createSceneBindGroup(entries.get(0).buffer),primaryGroup=device.createBindGroup({layout:pro.pipelines.trace.getBindGroupLayout(1),entries:[0,1,2,3].map(binding=>({binding,resource:inputs.targets.get(binding).createView()}))});
      const width=512,height=320,pixels=width*height;
      // Execute the real target method's indirect branch in isolation, not the
      // unrelated unprepared progressive core or presentation/optics passes.
      dispatchContext={window:h.window,device,targetWidth:width,targetHeight:height,currentViewSlot:0,aerialComparison:null,
        directTransport:null,specularTransport:null,glossyTransport:null,fxTempTexture:inputs.targets.get(9),fxScratchTexture:inputs.targets.get(8),state:{}};
      const dispatcher=vm.runInNewContext(`({${method}})`,dispatchContext);dispatcher.getProBufferViews=()=>inputs.views;
      const selected=fullPro?pro:{...pro,getDispatchPlan:()=>({passes:['indirect'],atmosphereInput:null})};
      const groups=fullPro?pro.createProBufferBindGroups(inputs.views):{};
      const passOptions={viewWidth:width,viewHeight:height,...(fullPro?{skipGlossy:true,skipIndirect:false,skipSpecular:false}:{})};
      const plan=fullPro?pro.getDispatchPlan(passOptions):{passes:['indirect']};
      if(fullPro)assert.deepEqual(Array.from(plan.passes),['trace','direct','specular','glossyCopy','indirect','atmosphere','output']);
      await save('dispatch-plan.json',{mode,...plan});
      const queries=own(device.createQuerySet({type:'timestamp',count:18})),resolve=inputs.buffer(144,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),timeRead=inputs.buffer(144,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const read=()=>inputs.buffer(pixels*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),exactRead=read(),candidateRead=read(),sparseRead=read();
      const exactSceneRead=fullPro?read():null,candidateSceneRead=fullPro?read():null;
      const hitRead=inputs.buffer(pixels*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),coverageRead=inputs.buffer(pixels*4,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const candidateHitRead=fullPro?inputs.buffer(pixels*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ):null;
      const poison=inputs.buffer(new Uint16Array(pixels*4).fill(0x7e00),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST),hitPoison=inputs.buffer(new Uint32Array(pixels*4).fill(0x7fc0a111),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const readBytes=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
      const records=[];let priorHit=null;
      for(const [index,view]of frames.entries()){
        await save(view.name+'-frame.bin',view.frame);device.queue.writeBuffer(entries.get(0).buffer,0,view.frame);
        const args={uniforms:view.frame.subarray(0,124),renderOrigin:view.renderOrigin,geometry:inputs.geometry,sceneEntries:inputs.sceneEntries,views:inputs.views,width,height,targetWidth:width,targetHeight:height};
        encoder=device.createCommandEncoder();for(const b of [0,1,2,3])encoder.copyBufferToTexture({buffer:b===0?hitPoison:poison,bytesPerRow:width*(b===0?16:8)},{texture:inputs.targets.get(b)},[width,height]);
        const q=index*6;
        if(!fullPro){
          const primary=encoder.beginComputePass({timestampWrites:{querySet:queries,beginningOfPassWriteIndex:q,endOfPassWriteIndex:q+1}});
          primary.setPipeline(pro.pipelines.trace);primary.setBindGroup(0,primaryScene);primary.setBindGroup(1,primaryGroup);primary.dispatchWorkgroups(64,40);primary.end();
          encoder.copyTextureToBuffer({texture:inputs.targets.get(0)},{buffer:hitRead,bytesPerRow:width*16},[width,height]);
        }
        const mark=slot=>{const p=encoder.beginComputePass({timestampWrites:{querySet:queries,...slot}});p.end();};
        encoder.copyBufferToTexture({buffer:poison,bytesPerRow:width*8},{texture:inputs.targets.get(9)},[width,height]);
        if(fullPro){
          assert.equal(demand.beginFrame({real:true,requested:false,eligible:true}),true);
          for(const b of [4,5,6,7,8])encoder.copyBufferToTexture({buffer:poison,bytesPerRow:width*8},{texture:inputs.targets.get(b)},[width,height]);
        }
        mark({beginningOfPassWriteIndex:q+2});
        if(fullPro)dispatcher.dispatchProRender(encoder,selected,primaryScene,groups,passOptions);
        else assert.equal(reference.encode({...args,encoder}),true);
        mark({endOfPassWriteIndex:q+3});
        if(fullPro){
          encoder.copyTextureToBuffer({texture:inputs.targets.get(6)},{buffer:exactSceneRead,bytesPerRow:width*8},[width,height]);
          encoder.copyTextureToBuffer({texture:inputs.targets.get(0)},{buffer:hitRead,bytesPerRow:width*16},[width,height]);
        }
        encoder.copyTextureToBuffer({texture:inputs.targets.get(9)},{buffer:exactRead,bytesPerRow:width*8},[width,height]);
        encoder.copyBufferToTexture({buffer:poison,bytesPerRow:width*8},{texture:inputs.targets.get(9)},[width,height]);
        if(fullPro){
          assert.equal(demand.beginFrame({real:true,requested:true,eligible:true}),true);
          for(const b of [0,1,2,3])encoder.copyBufferToTexture({buffer:b===0?hitPoison:poison,bytesPerRow:width*(b===0?16:8)},{texture:inputs.targets.get(b)},[width,height]);
          for(const b of [4,5,6,7,8])encoder.copyBufferToTexture({buffer:poison,bytesPerRow:width*8},{texture:inputs.targets.get(b)},[width,height]);
        }
        mark({beginningOfPassWriteIndex:q+4});dispatcher.dispatchProRender(encoder,selected,primaryScene,groups,
          {...passOptions,indirectContinuation:{uniforms:args.uniforms,renderOrigin:view.renderOrigin}});mark({endOfPassWriteIndex:q+5});assert.ok(ticket);
        if(fullPro){
          encoder.copyTextureToBuffer({texture:inputs.targets.get(6)},{buffer:candidateSceneRead,bytesPerRow:width*8},[width,height]);
          encoder.copyTextureToBuffer({texture:inputs.targets.get(0)},{buffer:candidateHitRead,bytesPerRow:width*16},[width,height]);
        }
        encoder.copyTextureToBuffer({texture:inputs.targets.get(9)},{buffer:candidateRead,bytesPerRow:width*8},[width,height]);
        encoder.copyTextureToBuffer({texture:ticket.sparseTexture},{buffer:sparseRead,bytesPerRow:width*8},[width,height]);encoder.copyBufferToBuffer(ticket.coverageBuffer,0,coverageRead,0,pixels*4);
        device.queue.submit([encoder.finish()]);const jobs=[reference?.afterSubmit(encoder),pro.afterSkyIndirectSubmit(encoder)];encoder=null;await Promise.all(jobs);
        const hit=await readBytes(hitRead),exact=await readBytes(exactRead),candidate=await readBytes(candidateRead),sparse=await readBytes(sparseRead),coverage=await readBytes(coverageRead);
        const sceneResults={};
        if(fullPro){
          const candidateHit=await readBytes(candidateHitRead);await save(view.name+'-candidate-hit0.bin',candidateHit);
          assert.deepEqual(candidateHit,hit,'Candidate full trace must independently overwrite poison and match the same camera');
        }
        if(fullPro)for(const [name,buffer]of [['exact',exactSceneRead],['candidate',candidateSceneRead]]){
          const data=await readBytes(buffer);await save(view.name+'-scene-'+name+'.bin',data);
          sceneResults[name]=data;
          const image=new PNG({width,height});let energy=0;
          for(let i=0;i<pixels;i++)for(let c=0;c<4;c++){
            const value=decodeHalf(data.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(value)&&value>=0,'Complete Pro output must overwrite poison');
            if(c<3){energy+=value;const v=value/(1+value);image.data[i*4+c]=Math.round(255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055));}
            else image.data[i*4+c]=255;
          }
          assert.ok(energy>pixels*.01,'Full output must contain visible scene energy');await save(view.name+'-scene-'+name+'.png',PNG.sync.write(image));
        }
        if(priorHit)assert.notDeepEqual(hit,priorHit,'Fresh moving primary camera must not reuse frozen hit data');priorHit=hit;
        for(const [name,data]of [['hit0',hit],['exact',exact],['candidate',candidate],['sparse',sparse],['coverage',coverage]])await save(view.name+'-'+name+'.bin',data);
        const counts=[0,0,0,0];let sampled=0,filled=0;
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
          const i=y*width+x,code=coverage.readUInt32LE(i*4);assert.ok(code<=3);counts[code]++;
          for(let c=0;c<4;c++){const value=decodeHalf(candidate.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(value)&&value>=0);if(c===3)assert.equal(candidate.readUInt16LE(i*8+c*2),exact.readUInt16LE(i*8+c*2));}
          if(x%2===0&&y%2===0){
            if(fullPro){assertFullProSample(candidate,exact,i*8,2);assertFullProSample(sceneResults.candidate,sceneResults.exact,i*8,4);}
            else assert.deepEqual(sparse.subarray(i*8,i*8+8),exact.subarray(i*8,i*8+8));sampled++;}
          if(code===0){assert.deepEqual(candidate.subarray(i*8,i*8+8),exact.subarray(i*8,i*8+8));filled++;}
          if(hit.readFloatLE(i*16+12)>=80){assert.equal(code,3);assert.deepEqual(candidate.subarray(i*8,i*8+8),exact.subarray(i*8,i*8+8));}
        }
        let sceneMetrics=null;
        if(fullPro){
          let exactEnergy=0,candidateEnergy=0,l1=0,maxError=0;
          for(let i=0;i<pixels;i++)for(let c=0;c<3;c++){
            const a=decodeHalf(sceneResults.exact.readUInt16LE(i*8+c*2)),b=decodeHalf(sceneResults.candidate.readUInt16LE(i*8+c*2));
            exactEnergy+=a;candidateEnergy+=b;l1+=Math.abs(a-b);maxError=Math.max(maxError,Math.abs(a-b));
          }
          sceneMetrics={exactEnergy,candidateEnergy,relativeEnergyError:Math.abs(candidateEnergy-exactEnergy)/exactEnergy,relativeL1:l1/exactEnergy,maxError};
          assert.ok(sceneMetrics.relativeEnergyError<=.02,'Complete output global energy error exceeds the 2% structural budget; not a perceptual quality gate');
        }
        assert.equal(sampled,pixels/4);assert.ok(counts[2]>1000);records.push({name:view.name,query:q,serial:view.frame[123],counts,sampled,filled,...(fullPro?{sceneMetrics}:{})});ticket=null;
      }
      encoder=device.createCommandEncoder();encoder.resolveQuerySet(queries,0,18,resolve,0);encoder.copyBufferToBuffer(resolve,0,timeRead,0,144);device.queue.submit([encoder.finish()]);encoder=null;await device.queue.onSubmittedWorkDone();
      const timestamps=await readBytes(timeRead);await save('timestamps.bin',timestamps);
      for(const r of records)for(const [offset,name]of [...(fullPro?[]:[[0,'primaryMs']]),[2,'exactMs'],[4,'reconstructedMs']]){const begin=timestamps.readBigUInt64LE((r.query+offset)*8),end=timestamps.readBigUInt64LE((r.query+offset+1)*8);assert.ok(end>begin);r[name]=Number(end-begin)/1e6;}
      const before=pro.getIndirectContinuationStatus();await demand?.close();await reference?.dispose();await pro.stopCompilation();await pro.disposeSkyIndirect();const after=pro.getIndirectContinuationStatus();
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      result={executionPassed:true,mode,plan,records,before,after,stages,scope:fullPro
        ? 'Actual complete dry-Earth Pro scene graph, real dispatch plan and shared demand ON/OFF, three fresh cameras, direct/specular/indirect/atmosphere/output. No actor, lens/post/presentation, ordinary browser FPS, native or temporal-quality acceptance.'
        : 'Actual Pro central compiler/bank and actual target indirect branch selected in isolation; three fresh primary cameras with sparse/exact-fill checks. No full progressive core, actor, presentation, browser FPS, native or temporal-quality acceptance.'};
    }catch(error){
      primaryError=error;
      await save('failed-report.json',{mode,executionPassed:false,stage:stageLabel,error:String(error?.stack??error),compiles,stages,errors,
        scope:'Failed attempt only. No completed frame/quality/FPS acceptance; source snapshots are the executed generation.'});
      throw error;
    }
    finally{
      const failures=[];if(encoder)for(const owner of [reference,pro])try{owner?.discard?.(encoder);owner?.discardSkyIndirect?.(encoder);}catch(e){failures.push(e);}
      try{await device.queue.onSubmittedWorkDone();}catch(e){failures.push(e);closing=true;device.destroy();await lost;}
      try{await demand?.close();await reference?.dispose();}catch(e){failures.push(e);}try{await pro?.stopCompilation();await pro?.disposeSkyIndirect();}catch(e){failures.push(e);}
      for(const key of ['directTransport','specularTransport','glossyTransport'])try{dispatchContext?.[key]?.dispose();}catch(e){failures.push(e);}
      try{if(scoped){const e=await device.popErrorScope();await save('failed-validation.json',{message:e?.message??null,errors});}}catch(e){failures.push(e);}
      for(const r of owned.reverse())try{r.destroy();}catch(e){failures.push(e);}closing=true;device.destroy();await lost;clearTimeout(watchdog);device.removeEventListener('uncapturederror',listener);
      if(failures.length)throw new AggregateError(primaryError?[primaryError,...failures]:failures,'Pro motion cleanup failed',{cause:primaryError??failures[0]});
    }
  });
  assert.deepEqual(errors,[]);await save('report.json',{...result,compiles,errors,pins});return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
