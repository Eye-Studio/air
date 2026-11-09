import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PNG} from 'pngjs';
import {buildIndirectPrimaryFrameFixture} from './helpers/indirect-primary-frame-fixture.mjs';
import {createRetainedIndirectGpuInputs} from './helpers/retained-indirect-gpu-inputs.mjs';
import {createWebGPUIndirectContinuation} from '../rhi/webgpu-indirect-continuation.mjs';
import {createWebGPUReconstructedIndirect} from '../rhi/webgpu-reconstructed-indirect.mjs';
import {runIndirectReconstructionControls} from './helpers/indirect-reconstruction-controls.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

/** Actual camera-preserving sparse GI and conservative reconstruction. Coverage
 * holes remain explicit; this is not a default renderer or temporal solution. */
export async function run([dawn,output,prior]){
  assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
  const pins={},save=async(name,value)=>{const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};};
  for(const path of ['tools/reconstructed-indirect-gpu.mjs','tools/helpers/indirect-reconstruction-controls.mjs',
    'rhi/webgpu-reconstructed-indirect.mjs','rhi/webgpu-indirect-continuation.mjs','shaders/webgpu/indirect-pixel-stride.mjs',
    'shaders/webgpu/indirect-reconstruction.mjs','engine/render/indirect-reconstruction.mjs','shaders/webgpu/indirect-coverage-fallback.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const fixture=await buildIndirectPrimaryFrameFixture({width:512,height:320}),{frame,program:p,scene}=fixture;
  await save('frame.bin',frame);await save('fixture.json',fixture.metadata);
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const errors=[],compiles=[],cache=new Map(),kernels=new Map();let result;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query'],requiredLimits:{maxStorageTexturesPerShaderStage:6}});
    const owned=[],own=r=>(owned.push(r),r),owners={};let encoder=null,active=null,closing=false,scoped=false,primaryError=null;
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
    const watchdog=setTimeout(()=>{errors.push('Reconstructed GI device deadline');closing=true;device.destroy();},100000);
    try{
      await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      device.pushErrorScope('validation');scoped=true;
      const inputs=await createRetainedIndirectGpuInputs({device,program:p,frame,primaryFrame:frame.slice(),sourceScene:scene,own,save});
      const compile=role=>async request=>{
        const label=role+'-'+request.label,key=request.code+request.entryPoint+JSON.stringify(request.bindGroups);
        await save(label+'.wgsl',request.code);await save(label+'-request.json',{entryPoint:request.entryPoint,bindGroups:request.bindGroups});
        if(cache.has(key)){compiles.push({label,reused:true});return cache.get(key);}
        await writeFile(join(output,'progress.json'),JSON.stringify({phase:'compile',label}));
        const start=performance.now(),module=device.createShaderModule({code:request.code});
        const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message,lineNum:m.lineNum,linePos:m.linePos}));
        await save(label+'-diagnostics.json',messages);assert.deepEqual(messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:request.layout,compute:{module,entryPoint:request.entryPoint}});
        compiles.push({label,reused:false,ms:performance.now()-start});cache.set(key,pipeline);kernels.set(request.entryPoint,pipeline);return pipeline;
      };
      const common={device,canonical:p.canonical,selector:p.selector,bodyRadius:scene.metadata.radius,maxFrames:1,
        sceneLayoutDescriptor:{entries:p.contracts.sceneLayout},indirectLayoutDescriptor:{entries:p.contracts.layouts.indirect}};
      owners.exact=createWebGPUIndirectContinuation({...common,compile:compile('exact')});await owners.exact.prepare();
      owners.reconstructed=createWebGPUReconstructedIndirect({...common,compile:compile('reconstructed')});await owners.reconstructed.prepare();
      const width=512,height=320,pixels=width*height,samples=6,queryCount=24,queries=own(device.createQuerySet({type:'timestamp',count:queryCount}));
      const times=inputs.buffer(192,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),timeRead=inputs.buffer(192,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const read=inputs.buffer(pixels*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),sparseRead=inputs.buffer(pixels*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),coverRead=inputs.buffer(pixels*4,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const poison=inputs.buffer(new Uint16Array(pixels*4).fill(0x7e00),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const args={uniforms:frame.subarray(0,124),renderOrigin:scene.metadata.origin,geometry:inputs.geometry,sceneEntries:inputs.sceneEntries,views:inputs.views,width,height,targetWidth:width,targetHeight:height};
      const first={},records=[];let query=0,firstSparse,firstCoverage;
      for(let pair=-1;pair<samples;pair++)for(const role of pair%2?['reconstructed','exact']:['exact','reconstructed']){
        active=owners[role];encoder=device.createCommandEncoder();encoder.copyBufferToTexture({buffer:poison,bytesPerRow:width*8},{texture:inputs.targets.get(9)},[width,height]);
        const q=query;if(pair>=0){const marker=encoder.beginComputePass({timestampWrites:{querySet:queries,beginningOfPassWriteIndex:query++}});marker.end();}
        const ticket=active.encode({...args,encoder});assert.ok(ticket);
        if(pair>=0){const marker=encoder.beginComputePass({timestampWrites:{querySet:queries,endOfPassWriteIndex:query++}});marker.end();}
        encoder.copyTextureToBuffer({texture:inputs.targets.get(9)},{buffer:read,bytesPerRow:width*8},[width,height]);
        if(role==='reconstructed'){
          encoder.copyTextureToBuffer({texture:ticket.sparseTexture},{buffer:sparseRead,bytesPerRow:width*8},[width,height]);
          encoder.copyBufferToBuffer(ticket.coverageBuffer,0,coverRead,0,pixels*4);
        }
        device.queue.submit([encoder.finish()]);const done=active.afterSubmit(encoder);encoder=null;await done;
        const mapped=[];for(const b of role==='exact'?[read]:[read,sparseRead,coverRead]){
          await b.mapAsync(GPUMapMode.READ);try{mapped.push(Buffer.from(b.getMappedRange().slice(0)));}finally{b.unmap();}
        }
        const bytes=mapped[0];for(let i=0;i<pixels*4;i++){const v=decodeHalf(bytes.readUInt16LE(i*2));assert.ok(Number.isFinite(v)&&v>=0);if(i%4===3)assert.equal(v,7.25);}
        if(first[role])assert.deepEqual(bytes,first[role]);else first[role]=bytes;
        if(role==='reconstructed'){
          if(firstSparse){assert.deepEqual(mapped[1],firstSparse);assert.deepEqual(mapped[2],firstCoverage);}else{firstSparse=mapped[1];firstCoverage=mapped[2];}
        }
        await save(role+'-'+pair+'.bin',bytes);if(pair>=0)records.push({role,pair,query:q});
      }
      await save('sparse.bin',firstSparse);await save('coverage.bin',firstCoverage);
      let previous,previousCoverage;
      if(prior){assert.ok(isAbsolute(prior));previous=await readFile(join(prior,'reconstructed-0.bin'));previousCoverage=await readFile(join(prior,'coverage.bin'));
        assert.equal(previous.length,pixels*8);assert.equal(previousCoverage.length,pixels*4);
        await save('prior-reconstructed.bin',previous);await save('prior-coverage.bin',previousCoverage);
      }
      const depths=await readFile(join(output,'input-0.bin'));
      const stableRange=(x,y)=>{
        if(depths.readFloatLE((y*width+x)*16+12)>=80)return false;
        const cx=Math.floor(x/2),cy=Math.floor(y/2);
        for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
          const sx=(cx+dx)*2,sy=(cy+dy)*2;
          if(sx>=0&&sx<width&&sy>=0&&sy<height&&depths.readFloatLE((sy*width+sx)*16+12)>=80)return false;
        }return true;
      };
      const counts=[0,0,0,0],groups=Object.fromEntries(['all','floor','house','other'].map(k=>[k,{pixels:0,energy:0,candidateEnergy:0,difference:0}]));
      let sampled=0,priorStablePixels=0,rangeBoundaryPixels=0,rangeBypassPixels=0;
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const i=y*width+x,code=firstCoverage.readUInt32LE(i*4);assert.ok(code<=3);counts[code]++;
        const rangeStable=stableRange(x,y);if(rangeStable)priorStablePixels++;else rangeBoundaryPixels++;
        if(depths.readFloatLE(i*16+12)>=80){assert.equal(code,3);assert.deepEqual(first.reconstructed.subarray(i*8,i*8+8),first.exact.subarray(i*8,i*8+8));rangeBypassPixels++;}
        if(previous&&rangeStable)assert.equal(code,previousCoverage.readUInt32LE(i*4),'Coverage changed outside the corrected 80m eligibility boundary');
        if(x%2===0&&y%2===0){assert.deepEqual(firstSparse.subarray(i*8,i*8+8),first.exact.subarray(i*8,i*8+8));sampled++;}
        if(code===0)assert.deepEqual(first.reconstructed.subarray(i*8,i*8+8),first.exact.subarray(i*8,i*8+8),'Uncovered pixel must receive exact full-resolution fallback');
        else if(previous&&rangeStable)assert.deepEqual(first.reconstructed.subarray(i*8,i*8+8),previous.subarray(i*8,i*8+8),'Fallback changed already reconstructed pixels outside the corrected range boundary');
        const flags=decodeHalf(inputs.material.readUInt16LE(i*8+4)),id=decodeHalf(inputs.material.readUInt16LE(i*8+6));
        const kind=(flags&1)?'floor':flags===0&&id<0?'house':'other';
        for(const key of ['all',kind]){groups[key].pixels++;for(let c=0;c<3;c++){
          const a=decodeHalf(first.exact.readUInt16LE(i*8+c*2)),b=decodeHalf(first.reconstructed.readUInt16LE(i*8+c*2));
          groups[key].energy+=a;groups[key].candidateEnergy+=b;groups[key].difference+=Math.abs(a-b);
        }}
      }
      assert.equal(sampled,pixels/4);assert.ok(counts[1]>1000&&counts[2]>1000,'Nonvacuous reconstruction required');
      assert.ok(priorStablePixels>pixels*.99);assert.ok(rangeBypassPixels>0,'Actual range cutoff control must be nonvacuous');
      for(const g of Object.values(groups)){g.relativeL1=g.difference/Math.max(g.energy,1e-6);g.relativeEnergy=Math.abs(g.candidateEnergy-g.energy)/Math.max(g.energy,1e-6);}
      for(const role of ['exact','reconstructed']){
        const png=new PNG({width,height});for(let i=0;i<pixels;i++){for(let c=0;c<3;c++){const v=decodeHalf(first[role].readUInt16LE(i*8+c*2));png.data[i*4+c]=Math.round(255*Math.pow(v/(1+v),1/2.2));}png.data[i*4+3]=255;}
        await save(role+'.png',PNG.sync.write(png));
      }
      encoder=device.createCommandEncoder();encoder.resolveQuerySet(queries,0,24,times,0);encoder.copyBufferToBuffer(times,0,timeRead,0,192);device.queue.submit([encoder.finish()]);encoder=null;await device.queue.onSubmittedWorkDone();
      await timeRead.mapAsync(GPUMapMode.READ);let rawTimes;try{rawTimes=Buffer.from(timeRead.getMappedRange().slice(0));}finally{timeRead.unmap();}await save('timestamps.bin',rawTimes);
      for(const r of records){const a=rawTimes.readBigUInt64LE(r.query*8),b=rawTimes.readBigUInt64LE((r.query+1)*8);assert.ok(b>a);r.gpuMs=Number(b-a)/1e6;}
      const median=role=>{const v=records.filter(r=>r.role===role).map(r=>r.gpuMs).sort((a,b)=>a-b);return(v[2]+v[3])/2;};
      const controls=await runIndirectReconstructionControls({device,pipeline:kernels.get('indirectReconstructMain'),save,own});
      const statuses={};for(const [role,owner]of Object.entries(owners)){await owner.dispose();statuses[role]=owner.status();}
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      result={executionPassed:true,sampledBitmatch:true,fallbackBitmatch:true,preservedPriorReconstruction:!!previous,
        priorStablePixels,rangeBoundaryPixels,rangeBypassPixels,qualityAccepted:false,width,height,samples,records,timing:{exact:median('exact'),reconstructed:median('reconstructed')},counts,groups,controls,statuses,
        scope:'Fixed real Earth primary image: exact even-pixel samples plus spatial reconstruction and explicit coverage holes. Controlled constant-radiance/depth/poison kernel cases. Not temporal, moving-camera, native, ordinary game FPS or default admission.'};
    }catch(error){primaryError=error;throw error;}
    finally{
      const failures=[];try{if(encoder)active?.discard(encoder);}catch(e){failures.push(e);}
      try{await device.queue.onSubmittedWorkDone();}catch(e){failures.push(e);closing=true;device.destroy();await lost;}
      for(const owner of Object.values(owners))try{await owner.dispose();}catch(e){failures.push(e);}
      try{if(scoped){const error=await device.popErrorScope();await save('failed-validation.json',{message:error?.message??null,errors});}}catch(e){failures.push(e);}
      for(const r of owned.reverse())try{r.destroy();}catch(e){failures.push(e);}
      closing=true;device.destroy();await lost;clearTimeout(watchdog);device.removeEventListener('uncapturederror',listener);
      if(failures.length)throw new AggregateError(primaryError?[primaryError,...failures]:failures,'Reconstructed GI cleanup failed',{cause:primaryError??failures[0]});
    }
  });
  assert.deepEqual(errors,[]);await save('report.json',{...result,compiles,errors,pins});return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
