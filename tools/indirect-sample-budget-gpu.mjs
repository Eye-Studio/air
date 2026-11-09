import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildIndirectPrimaryFrameFixture} from './helpers/indirect-primary-frame-fixture.mjs';
import {createRetainedIndirectGpuInputs} from './helpers/retained-indirect-gpu-inputs.mjs';
import {createWebGPUBudgetedIndirect} from '../rhi/webgpu-budgeted-indirect.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {verifyIndirectSampleReference} from './helpers/indirect-sample-reference.mjs';

/** Fixed real-primary estimator cost and exact four-stratum partition check.
 * No denoising, scene/default activation, or ordinary game FPS acceptance. */
export async function run([dawn,output,mode='budget']){
  assert.ok(['budget','coherent','overhead'].includes(mode));
  assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
  const pins={},save=async(name,value)=>{const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    if(name==='input-8.bin')for(let i=0;i<bytes.length;i+=8){for(let c=0;c<3;c++)assert.equal(bytes.readUInt16LE(i+c*2),0);assert.equal(decodeHalf(bytes.readUInt16LE(i+6)),7.25);}
    await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};};
  for(const path of ['tools/indirect-sample-budget-gpu.mjs','rhi/webgpu-budgeted-indirect.mjs','shaders/webgpu/indirect-sample-budget.mjs',
    'engine/render/indirect-sample-budget.mjs','rhi/webgpu-indirect-continuation.mjs','tools/helpers/indirect-sample-reference.mjs',
    'shaders/webgpu/indirect-lane-order.mjs'])await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const fixture=await buildIndirectPrimaryFrameFixture({width:512,height:320}),{frame,program:p,scene}=fixture;
  await save('frame.bin',frame);await save('fixture.json',fixture.metadata);
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const errors=[],compiles=[],cache=new Map();let result;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query'],requiredLimits:{maxStorageTexturesPerShaderStage:6}});
    const owned=[],own=r=>(owned.push(r),r),owners={};let active=null,encoder=null,closing=false,scoped=false,primaryError=null;
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
    const watchdog=setTimeout(()=>{errors.push('Indirect sampling device deadline');closing=true;device.destroy();},100000);
    try{
      await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      device.pushErrorScope('validation');scoped=true;
      const inputs=await createRetainedIndirectGpuInputs({device,program:p,frame,primaryFrame:frame.slice(),sourceScene:scene,own,save});
      const compile=(role,stratum)=>async request=>{
        let code=request.code;
        if(stratum!==undefined&&request.entryPoint==='indirectSkyClassifyMain'){
          const fn=p.selector.functionRange(code,'budgetStratum').text;
          code=code.replace(fn,`fn budgetStratum(pixel:vec2i,tick:u32,lane:u32)->u32 { return ${stratum}u; }`);
        }
        const label=role+'-'+request.label,key=code+request.entryPoint+JSON.stringify(request.bindGroups);
        await save(label+'.wgsl',code);await save(label+'-request.json',{entryPoint:request.entryPoint,bindGroups:request.bindGroups});
        if(cache.has(key)){compiles.push({label,reused:true});return cache.get(key);}
        await writeFile(join(output,'progress.json'),JSON.stringify({phase:'compile',label}));
        const start=performance.now(),module=device.createShaderModule({code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:request.layout,compute:{module,entryPoint:request.entryPoint}});
        compiles.push({label,reused:false,ms:performance.now()-start});cache.set(key,pipeline);return pipeline;
      };
      const common={device,canonical:p.canonical,selector:p.selector,bodyRadius:scene.metadata.radius,maxFrames:1,
        sceneLayoutDescriptor:{entries:p.contracts.sceneLayout},indirectLayoutDescriptor:{entries:p.contracts.layouts.indirect}};
      const configurations=mode==='overhead'?[['four',4],['disabled',4]]:mode==='coherent'?[['four',4],['coherent',4]]:
        [['four',4],['one',1],['two',2],...Array.from({length:4},(_,i)=>['partition'+i,1,i])];
      for(const [role,count,stratum]of configurations){
        owners[role]=createWebGPUBudgetedIndirect({...common,sampleCount:count,laneOrder:role==='coherent'?'sample':'pixel',compile:compile(role,stratum)});await owners[role].prepare();
      }
      const roles=mode==='overhead'?['four','disabled']:mode==='coherent'?['four','coherent']:['four','one','two'];
      const width=512,height=320,pixels=width*height,samples=6,queryCount=roles.length*samples*2,queryBytes=queryCount*8;
      const queries=own(device.createQuerySet({type:'timestamp',count:queryCount}));
      const times=inputs.buffer(queryBytes,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),timeRead=inputs.buffer(queryBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const poison=inputs.buffer(new Uint16Array(pixels*4).fill(0x7e00),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST),read=inputs.buffer(pixels*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const args={uniforms:frame.subarray(0,124),renderOrigin:scene.metadata.origin,geometry:inputs.geometry,sceneEntries:inputs.sceneEntries,views:inputs.views,width,height,targetWidth:width,targetHeight:height};
      const first={},records=[];let query=0;
      const encode=async(role,pair)=>{
        active=owners[role];encoder=device.createCommandEncoder();encoder.copyBufferToTexture({buffer:poison,bytesPerRow:width*8},{texture:inputs.targets.get(9)},[width,height]);
        const q=query;if(pair>=0){const pass=encoder.beginComputePass({timestampWrites:{querySet:queries,beginningOfPassWriteIndex:query++}});pass.end();}
        const uniforms=role==='disabled'?args.uniforms.slice():args.uniforms;
        if(role==='disabled')uniforms[63]=0;
        assert.equal(active.encode({...args,uniforms,encoder}),true);
        if(pair>=0){const pass=encoder.beginComputePass({timestampWrites:{querySet:queries,endOfPassWriteIndex:query++}});pass.end();}
        encoder.copyTextureToBuffer({texture:inputs.targets.get(9)},{buffer:read,bytesPerRow:width*8},[width,height]);device.queue.submit([encoder.finish()]);
        const done=active.afterSubmit(encoder);encoder=null;await done;await read.mapAsync(GPUMapMode.READ);
        let bytes;try{bytes=Buffer.from(read.getMappedRange().slice(0));}finally{read.unmap();}
        for(let i=0;i<pixels*4;i++){const value=decodeHalf(bytes.readUInt16LE(i*2));assert.ok(Number.isFinite(value)&&value>=0);if(i%4===3)assert.equal(value,7.25);}
        if(first[role])assert.deepEqual(bytes,first[role]);else first[role]=bytes;
        await save(role+'-'+pair+'.bin',bytes);if(pair>=0)records.push({role,pair,query:q});return bytes;
      };
      for(let pair=-1;pair<samples;pair++)for(const role of pair%2?[...roles].reverse():roles)await encode(role,pair);
      let oracle;
      if(mode==='overhead'){assert.deepEqual(first.disabled,await readFile(join(output,'input-8.bin')));oracle={disabledMatchesBase:true};}
      else if(mode==='coherent'){assert.deepEqual(first.coherent,first.four);oracle={exactBitmatch:true};}
      else{
        const partitions=[];for(let i=0;i<4;i++)partitions.push(await encode('partition'+i,-1));
        assert.equal(frame[107],0,'CPU sample oracle excludes coverage jitter');
        const tick=frame[123]>=1?frame[123]-1:Math.max(Math.floor(frame[3]*60),0);
        oracle=verifyIndirectSampleReference({four:first.four,one:first.one,two:first.two,partitions,width,height,tick});assert.ok(oracle.changed>1000);
      }
      encoder=device.createCommandEncoder();encoder.resolveQuerySet(queries,0,queryCount,times,0);encoder.copyBufferToBuffer(times,0,timeRead,0,queryBytes);device.queue.submit([encoder.finish()]);encoder=null;await device.queue.onSubmittedWorkDone();
      await timeRead.mapAsync(GPUMapMode.READ);let rawTimes;try{rawTimes=Buffer.from(timeRead.getMappedRange().slice(0));}finally{timeRead.unmap();}await save('timestamps.bin',rawTimes);
      for(const r of records){const a=rawTimes.readBigUInt64LE(r.query*8),b=rawTimes.readBigUInt64LE((r.query+1)*8);assert.ok(b>a);r.gpuMs=Number(b-a)/1e6;}
      const median=role=>{const v=records.filter(r=>r.role===role).map(r=>r.gpuMs).sort((a,b)=>a-b);return(v[2]+v[3])/2;};
      const statuses={};for(const [role,owner]of Object.entries(owners)){await owner.dispose();statuses[role]=owner.status();}
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      result={executionPassed:true,mode,...oracle,width,height,samples,records,timing:Object.fromEntries(roles.map(role=>[role,median(role)])),statuses,
        scope:'Fixed real Earth primary inputs, exact per-ray transport, reduced sample estimator and four fixed-stratum partition. No temporal denoise, ordinary FPS, moving-camera image, scene/default/native acceptance.'};
    }catch(error){primaryError=error;throw error;}
    finally{
      const failures=[];
      try{if(encoder)active?.discard(encoder);}catch(e){failures.push(e);}
      try{await device.queue.onSubmittedWorkDone();}catch(e){failures.push(e);closing=true;device.destroy();await lost;}
      for(const owner of Object.values(owners))try{await owner.dispose();}catch(e){failures.push(e);}
      try{if(scoped){const error=await device.popErrorScope();await save('failed-validation.json',{message:error?.message??null,errors});}}catch(e){failures.push(e);}
      for(const r of owned.reverse())try{r.destroy();}catch(e){failures.push(e);}
      closing=true;device.destroy();await lost;clearTimeout(watchdog);device.removeEventListener('uncapturederror',listener);
      if(failures.length)throw new AggregateError(primaryError?[primaryError,...failures]:failures,'Indirect sampling cleanup failed',{cause:primaryError??failures[0]});
    }
  });
  assert.deepEqual(errors,[]);await save('report.json',{...result,compiles,errors,pins});return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
