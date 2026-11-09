import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PNG} from 'pngjs';
import {buildIndirectPrimaryFrameFixture} from './helpers/indirect-primary-frame-fixture.mjs';
import {summarizeIndirectFrameTiming,summarizeIndirectStageTiming,INDIRECT_PROFILE_STAGES} from './helpers/indirect-frame-timing.mjs';
import {packControlledSceneGeometry} from './helpers/controlled-scene-buffers.mjs';
import {createWebGPUIndirectContinuation} from '../rhi/webgpu-indirect-continuation.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {summarizeIndirectPrimaryWitnesses} from './helpers/indirect-primary-witnesses.mjs';

/** Current primary-ray camera + exact tiled GI. No synthetic G-buffer values,
 * no atmosphere cache, and no inference about ordinary game FPS. */
export async function run([dawn,output]){
  assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
  const pins={},save=async(name,value)=>{
    const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)?
      Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(output,name),bytes,{flag:'wx'});
    pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  for(const path of ['tools/indirect-primary-frame-gpu.mjs','tools/helpers/indirect-primary-frame-fixture.mjs',
    'tools/helpers/indirect-frame-timing.mjs','tools/helpers/indirect-primary-witnesses.mjs','rhi/webgpu-indirect-continuation.mjs',
    'engine/render/indirect-continuation-plan.mjs','shaders/webgpu/indirect-sky-continuation.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const fixture=await buildIndirectPrimaryFrameFixture({width:512,height:320}),{scene,frame,metadata,program:p}=fixture;
  const width=frame[0],height=frame[1],pixels=width*height,samples=6;
  assert.equal(width*8%256,0);assert.equal(width*16%256,0);
  await save('fixture.json',metadata);await save('geometry.json',scene.geometry);await save('frame.bin',frame);await save('contracts.json',p.contracts);
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const errors=[],compiles=[];let result;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});
    assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    assert.ok(adapter.features.has('timestamp-query'),'Hardware timestamps required');
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query'],requiredLimits:{maxStorageTexturesPerShaderStage:6}});
    const owned=[],own=x=>(owned.push(x),x);let owner=null,encoder=null,closing=false,scoped=false,primaryError=null;
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
    const buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
      if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    const compile=async request=>{
      const label=request.label;await save(label+'.wgsl',request.code);
      await save(label+'-request.json',{entryPoint:request.entryPoint,bindGroups:request.bindGroups});
      await writeFile(join(output,'progress.json'),JSON.stringify({phase:'compile',label}));
      const start=performance.now(),module=device.createShaderModule({code:request.code});
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout:request.layout,compute:{module,entryPoint:request.entryPoint}});
      compiles.push({label,ms:performance.now()-start});await writeFile(join(output,'completed.json'),JSON.stringify(compiles));return pipeline;
    };
    try{
      await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      device.pushErrorScope('validation');scoped=true;
      const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
      const {spheres,boxes}=packControlledSceneGeometry(scene.geometry),resources=new Map([[0,buffer(frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST)]]);
      for(const [binding,data] of [[1,spheres],[6,boxes],[16,scene.terrain],[18,scene.relief],...[7,12,17].map(b=>[b,new Float32Array(128)])]){
        resources.set(binding,buffer(data,storage));await save('scene-'+binding+'.bin',data);
      }
      const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
      const texel=new Uint8Array([90,105,65,255]);device.queue.writeTexture({texture:dummy},texel,{bytesPerRow:4},[1,1]);await save('material-placeholder.bin',texel);
      const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'}),entries=p.contracts.sceneLayout.map(e=>({binding:e.binding,
        resource:e.buffer?{buffer:resources.get(e.binding)}:e.binding===2?sampler:dummy.createView()}));
      assert.ok(entries.every(e=>e.resource&&!('buffer'in e.resource)||e.resource?.buffer));
      const geometry={terrain:{buffer:resources.get(16),epoch:Object.freeze({})},relief:{buffer:resources.get(18),epoch:Object.freeze({})}};
      const targets=new Map();
      for(const b of p.contracts.bindings.indirect)targets.set(b,own(device.createTexture({size:[width,height],format:b===0?'rgba32float':'rgba16float',
        usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST})));
      const names={0:'gbufHit0View',1:'gbufHit1View',2:'gbufHit2View',3:'gbufHit3View',8:'fxScratchView',9:'fxTempView'};
      const views=Object.fromEntries(Object.entries(names).map(([b,k])=>[k,targets.get(Number(b)).createView()]));
      const sceneLayout=device.createBindGroupLayout({entries:p.contracts.sceneLayout}),primaryLayout=device.createBindGroupLayout({entries:p.contracts.layouts.primary});
      const primaryScene=device.createBindGroup({layout:sceneLayout,entries});
      const primaryGroup=device.createBindGroup({layout:primaryLayout,entries:p.contracts.bindings.primary.map(binding=>({binding,resource:targets.get(binding).createView()}))});
      const trace=await compile({label:'primary-trace',code:p.trace,entryPoint:'traceMain',bindGroups:[{entries:p.contracts.sceneLayout},{entries:p.contracts.layouts.primary}],
        layout:device.createPipelineLayout({bindGroupLayouts:[sceneLayout,primaryLayout]})});
      owner=createWebGPUIndirectContinuation({device,canonical:p.canonical,selector:p.selector,sceneLayoutDescriptor:{entries:p.contracts.sceneLayout},
        indirectLayoutDescriptor:{entries:p.contracts.layouts.indirect},bodyRadius:metadata.radius,maxFrames:1,compile});
      await owner.prepare();
      const zeroBase=new Uint16Array(pixels*4);for(let i=0;i<pixels;i++)zeroBase[i*4+3]=0x4740;
      device.queue.writeTexture({texture:targets.get(8)},zeroBase,{bytesPerRow:width*8},[width,height]);
      await save('base.bin',zeroBase);
      const queries=own(device.createQuerySet({type:'timestamp',count:samples*4}));
      const timingResolve=buffer(samples*32,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),timingRead=buffer(samples*32,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const poisonHalf=buffer(new Uint16Array(pixels*4).fill(0x7e00),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const poisonHit=buffer(new Uint32Array(pixels*4).fill(0x7fc0a111),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const sampleRead=buffer(pixels*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const cpu=[],sampleCoverage=[];let firstOutput=null;
      for(let sample=-2;sample<samples;sample++){
        await writeFile(join(output,'progress.json'),JSON.stringify({phase:sample<0?'warm':'timed',sample}));
        encoder=device.createCommandEncoder();
        for(const b of [0,1,2,3,9])encoder.copyBufferToTexture({buffer:b===0?poisonHit:poisonHalf,bytesPerRow:width*(b===0?16:8)},
          {texture:targets.get(b)},[width,height]);
        const timestampWrites=sample<0?undefined:{querySet:queries,beginningOfPassWriteIndex:sample*4,endOfPassWriteIndex:sample*4+1};
        const pass=encoder.beginComputePass(timestampWrites?{timestampWrites}:{});pass.setPipeline(trace);pass.setBindGroup(0,primaryScene);pass.setBindGroup(1,primaryGroup);
        pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));pass.end();
        if(sample>=0){const marker=encoder.beginComputePass({timestampWrites:{querySet:queries,beginningOfPassWriteIndex:sample*4+2}});marker.end();}
        const start=performance.now();
        assert.equal(owner.encode({encoder,uniforms:frame.subarray(0,124),renderOrigin:metadata.origin,sceneEntries:entries,geometry,views,width,height,targetWidth:width,targetHeight:height}),true);
        const encodeMs=performance.now()-start;
        if(sample>=0){const marker=encoder.beginComputePass({timestampWrites:{querySet:queries,endOfPassWriteIndex:sample*4+3}});marker.end();cpu.push(encodeMs);}
        if(sample>=0)encoder.copyTextureToBuffer({texture:targets.get(9)},{buffer:sampleRead,bytesPerRow:width*8},[width,height]);
        device.queue.submit([encoder.finish()]);const done=owner.afterSubmit(encoder);encoder=null;await done;
        if(sample>=0){
          await sampleRead.mapAsync(GPUMapMode.READ);let current;
          try{current=Buffer.from(sampleRead.getMappedRange().slice(0));}finally{sampleRead.unmap();}
          let positive=0;
          for(let i=0;i<pixels;i++){let lit=false;for(let c=0;c<4;c++){
            const value=decodeHalf(current.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(value));
            if(c===3)assert.equal(value,7.25);else{assert.ok(value>=0);if(value>1e-5)lit=true;}}
            if(lit)positive++;}
          assert.ok(positive>50);if(firstOutput)assert.deepEqual(current,firstOutput);else firstOutput=current;
          await save('sample-'+sample+'-output.bin',current);sampleCoverage.push({sample,positive,pixels,allFinite:true,alphaExact:true,equalFirst:true});
        }
      }
      // Diagnostic only: split the same dispatches into separately timestamped
      // passes without changing the production owner's ordinary timed path.
      const tiles=Math.ceil(width/64)*Math.ceil(height/64),stageQueries=tiles*INDIRECT_PROFILE_STAGES.length*2;
      const profileSet=own(device.createQuerySet({type:'timestamp',count:stageQueries}));
      const profileResolve=buffer(stageQueries*8,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),profileRead=buffer(stageQueries*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const profileEncoder=device.createCommandEncoder();let profileIndex=0;
      profileEncoder.copyBufferToTexture({buffer:poisonHalf,bytesPerRow:width*8},{texture:targets.get(9)},[width,height]);
      encoder={clearBuffer:(...args)=>profileEncoder.clearBuffer(...args),copyBufferToBuffer:(...args)=>profileEncoder.copyBufferToBuffer(...args),
        beginComputePass(){let pipeline,groups=new Map();return{
          setPipeline(value){pipeline=value;groups=new Map();},setBindGroup(index,group,offsets){groups.set(index,{group,offsets:[...offsets]});},
          dispatchWorkgroups(...args){const pass=profileEncoder.beginComputePass({timestampWrites:{querySet:profileSet,beginningOfPassWriteIndex:profileIndex++,endOfPassWriteIndex:profileIndex++}});
            pass.setPipeline(pipeline);for(const [index,{group,offsets}] of groups)pass.setBindGroup(index,group,offsets);pass.dispatchWorkgroups(...args);pass.end();},end(){}};}};
      assert.equal(owner.encode({encoder,uniforms:frame.subarray(0,124),renderOrigin:metadata.origin,sceneEntries:entries,geometry,views,width,height,targetWidth:width,targetHeight:height}),true);
      assert.equal(profileIndex,stageQueries);profileEncoder.resolveQuerySet(profileSet,0,stageQueries,profileResolve,0);profileEncoder.copyBufferToBuffer(profileResolve,0,profileRead,0,stageQueries*8);
      device.queue.submit([profileEncoder.finish()]);const profiled=owner.afterSubmit(encoder);encoder=null;await profiled;
      await profileRead.mapAsync(GPUMapMode.READ);let profileBytes;
      try{profileBytes=Buffer.from(profileRead.getMappedRange().slice(0));}finally{profileRead.unmap();}
      await save('stage-profile-timestamps.bin',profileBytes);
      const stageTiming=summarizeIndirectStageTiming(new BigUint64Array(profileBytes.buffer,profileBytes.byteOffset,profileBytes.length/8),tiles);
      encoder=device.createCommandEncoder();encoder.resolveQuerySet(queries,0,samples*4,timingResolve,0);encoder.copyBufferToBuffer(timingResolve,0,timingRead,0,samples*32);
      const reads=new Map();
      for(const b of [0,1,2,3,9]){const size=pixels*(b===0?16:8),read=buffer(size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);reads.set(b,read);
        encoder.copyTextureToBuffer({texture:targets.get(b)},{buffer:read,bytesPerRow:width*(b===0?16:8)},[width,height]);}
      device.queue.submit([encoder.finish()]);encoder=null;await device.queue.onSubmittedWorkDone();
      await timingRead.mapAsync(GPUMapMode.READ);let timingBytes;
      try{timingBytes=Buffer.from(timingRead.getMappedRange().slice(0));}finally{timingRead.unmap();}
      await save('timestamps.bin',timingBytes);const timing=summarizeIndirectFrameTiming(new BigUint64Array(timingBytes.buffer,timingBytes.byteOffset,timingBytes.length/8),samples);
      const bytes=new Map();for(const [b,read] of reads){await read.mapAsync(GPUMapMode.READ);try{bytes.set(b,Buffer.from(read.getMappedRange().slice(0)));}finally{read.unmap();}await save('target-'+b+'.bin',bytes.get(b));}
      assert.deepEqual(bytes.get(9),firstOutput,'Diagnostic pass splitting must preserve ordinary owner output');
      const witnesses=summarizeIndirectPrimaryWitnesses({frame,geometry:scene.geometry,hit:bytes.get(0),material:bytes.get(2),width,height});
      assert.equal(witnesses.passed,true,JSON.stringify(witnesses.errors));
      const hit=bytes.get(0),out=bytes.get(9),image=new PNG({width,height}),depths=new Set();let surfacePixels=0,skyPixels=0,positivePixels=0;
      for(let i=0;i<pixels;i++){
        const t=hit.readFloatLE(i*16+12);assert.ok(Number.isFinite(t));
        if(t>=0){surfacePixels++;depths.add(t);const normal=[0,1,2].map(c=>hit.readFloatLE(i*16+c*4));assert.ok(Math.abs(Math.hypot(...normal)-1)<.02);}
        else skyPixels++;
        let lit=false;for(let c=0;c<4;c++){const v=decodeHalf(out.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(v));
          if(c===3)assert.equal(v,7.25);else{assert.ok(v>=0);if(v>1e-5)lit=true;image.data[i*4+c]=Math.round(255*Math.pow(v/(1+v),1/2.2));}}
        if(lit)positivePixels++;image.data[i*4+3]=255;
      }
      assert.ok(surfacePixels>pixels/10&&depths.size>50&&positivePixels>50,'Nonvacuous primary scene and lit GI required');
      await save('indirect.png',PNG.sync.write(image));
      const before=owner.status();await owner.dispose();const after=owner.status();owner=null;
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      result={passed:true,width,height,samples,warmFrames:2,surfacePixels,skyPixels,distinctDepths:depths.size,positivePixels,witnesses,sampleCoverage,timing,stageTiming,profilePoisoned:true,cpuEncodeMs:cpu,before,after,
        scope:'Current Earth factory/ETOPO/global relief + primary GPU camera and exact tiled GI. Placeholder materials, no actor/direct/optics/post/presentation. Not ordinary game FPS or final image/numeric equivalence acceptance.'};
    }catch(error){primaryError=error;throw error;}
    finally{
      const failures=[];try{if(encoder)owner?.discard(encoder);}catch(e){failures.push(e);}
      try{await device.queue.onSubmittedWorkDone();}catch(e){failures.push(e);closing=true;device.destroy();await lost;}
      try{await owner?.dispose();}catch(e){failures.push(e);}
      try{if(scoped){const error=await device.popErrorScope();await save('failed-validation.json',{message:error?.message??null,errors});}}catch(e){failures.push(e);}
      for(const r of owned.reverse())try{r.destroy();}catch(e){failures.push(e);}
      closing=true;device.destroy();await lost;device.removeEventListener('uncapturederror',listener);
      if(failures.length)throw new AggregateError(primaryError?[primaryError,...failures]:failures,'Primary frame cleanup failed',{cause:primaryError??failures[0]});
    }
  });
  assert.deepEqual(errors,[]);await save('report.json',{...result,compiles,errors,pins});return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
