import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {buildIndirectPrimaryFrameFixture} from './helpers/indirect-primary-frame-fixture.mjs';
import {packControlledSceneGeometry} from './helpers/controlled-scene-buffers.mjs';
import {summarizeIndirectPrimaryWitnesses} from './helpers/indirect-primary-witnesses.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

// Entire Direct graph, including the ordinary producer and both solar stages.
// Real primary-traced Earth inputs, placeholder materials, no actor or post.
export async function run([dawn, output]) {
  assert.ok(isAbsolute(dawn) && isAbsolute(output));
  await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const bytes = typeof value === 'string' ? Buffer.from(value) : ArrayBuffer.isView(value)
      ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : Buffer.from(JSON.stringify(value, null, 2));
    await writeFile(join(output, name), bytes, {flag:'wx'});
    pins[name] = {bytes:bytes.length, sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  const progress = value => writeFile(join(output, 'progress.json'), JSON.stringify(value));
  for (const path of ['tools/direct-shadow-frame-gpu.mjs', 'rhi/webgpu-glass-transport.js',
    'rhi/glass-transport-plan.js', 'shaders/webgpu/ray-direct-shadow-query-builder.js'])
    await save('source-' + path.replaceAll('/', '__'), await readFile(new URL('../' + path, import.meta.url)));
  const width=320, height=192, pixels=width*height;
  const fixture=await buildIndirectPrimaryFrameFixture({width,height}), {scene,frame,metadata,program:p}=fixture;
  frame[63]=0; // Direct only, no stochastic GI in this comparison.
  frame.set([...frame.slice(4,7),4],32); frame.set([1,.8,.6,0],36);
  frame.set([...frame.slice(72,75),.75],92);
  const h=await loadRayTransport('direct');
  const context={window:h.window, GPUBufferUsage:null, URLSearchParams};
  const params={...metadata.params,physicalIndirect:false,pointDiffuseSky:false,
    cooperativeAtmosphere:false,proPrimarySkyMiss:true,reliefDirectionalBounds:true,
    solarParentDirectionalBounds:true};
  const base=h.manifest.buildDirectTransportWGSL(h.ray,params);
  const candidate=h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base);
  const graphs={baseline:base,candidate};
  await save('direct-params.json',params);
  await save('fixture.json',metadata); await save('geometry.json',scene.geometry);
  await save('frame.bin',frame); await save('contracts.json',p.contracts);
  for(const [name,graph] of Object.entries(graphs))await save(name+'-manifest.json',graph.manifest);
  const api=await import(pathToFileURL(dawn).href); Object.assign(globalThis,api.globals);
  const errors=[],compiles=[],records=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});
    assert.ok(adapter&&!adapter.info.isFallbackAdapter&&adapter.features.has('timestamp-query'));
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query'],requiredLimits:{maxStorageTexturesPerShaderStage:8}});
    const owned=[],owners=[],own=x=>(owned.push(x),x);
    let closing=false,scoped=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    const buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,
      usage:usage|(typeof data==='number'?0:GPUBufferUsage.COPY_DST)}));
      if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    const readBuffer=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
    const compile=async(label,code,layout,entryPoint)=>{
      await save(label+'.wgsl',code);await progress({phase:'compile',label});
      const start=performance.now(),module=device.createShaderModule({code});
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout,compute:{module,entryPoint}});
      compiles.push({label,ms:performance.now()-start});
      await writeFile(join(output,'compiles.json'),JSON.stringify(compiles,null,2));return pipeline;
    };
    try{
      device.pushErrorScope('validation');scoped=true;
      await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
      const {spheres,boxes}=packControlledSceneGeometry(scene.geometry);
      const resources=new Map([[0,buffer(frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST)]]);
      for(const [binding,data] of [[1,spheres],[6,boxes],[16,scene.terrain],[18,scene.relief],
        ...[7,12,17].map(b=>[b,new Float32Array(128)])]){
        resources.set(binding,buffer(data,storage));await save('scene-'+binding+'.bin',data);
      }
      const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
      device.queue.writeTexture({texture:dummy},new Uint8Array([90,105,65,255]),{bytesPerRow:4},[1,1]);
      const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
      const sceneLayout=device.createBindGroupLayout({entries:p.contracts.sceneLayout});
      const sceneGroup=device.createBindGroup({layout:sceneLayout,entries:p.contracts.sceneLayout.map(e=>({binding:e.binding,
        resource:e.buffer?{buffer:resources.get(e.binding)}:e.binding===2?sampler:dummy.createView()}))});
      const targets=new Map();
      for(const b of p.contracts.bindings[p.contracts.passLayouts.direct])targets.set(b,own(device.createTexture({size:[width,height],format:b===0?'rgba32float':'rgba16float',
        usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST})));
      const primaryLayout=device.createBindGroupLayout({entries:p.contracts.layouts.primary});
      const primaryGroup=device.createBindGroup({layout:primaryLayout,entries:p.contracts.bindings.primary.map(binding=>({binding,resource:targets.get(binding).createView()}))});
      const trace=await compile('primary-trace',p.trace,device.createPipelineLayout({bindGroupLayouts:[sceneLayout,primaryLayout]}),'traceMain');
      const primaryEncoder=device.createCommandEncoder(),primaryPass=primaryEncoder.beginComputePass();
      primaryPass.setPipeline(trace);primaryPass.setBindGroup(0,sceneGroup);primaryPass.setBindGroup(1,primaryGroup);
      primaryPass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));primaryPass.end();
      device.queue.submit([primaryEncoder.finish()]);await device.queue.onSubmittedWorkDone();
      const primaryBytes=new Map();
      for(const binding of [0,1,2,3]){
        const row=width*(binding===0?16:8),read=buffer(row*height,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
        const encoder=device.createCommandEncoder();encoder.copyTextureToBuffer({texture:targets.get(binding)},{buffer:read,bytesPerRow:row},[width,height]);
        device.queue.submit([encoder.finish()]);const bytes=await readBuffer(read);primaryBytes.set(binding,bytes);await save('primary-'+binding+'.bin',bytes);
      }
      const witnesses=summarizeIndirectPrimaryWitnesses({frame,geometry:scene.geometry,hit:primaryBytes.get(0),material:primaryBytes.get(2),width,height});
      await save('witnesses.json',witnesses);assert.equal(witnesses.passed,true,JSON.stringify(witnesses));
      assert.ok(witnesses.skyPixels>0,'Sky-miss producer must execute');
      const effectsLayout=device.createBindGroupLayout({entries:p.contracts.layouts[p.contracts.passLayouts.direct]});
      const effectsGroup=device.createBindGroup({layout:effectsLayout,entries:p.contracts.bindings[p.contracts.passLayouts.direct].map(binding=>({binding,resource:targets.get(binding).createView()}))});
      const layouts=Object.fromEntries(['write','read'].map(key=>[key,device.createBindGroupLayout({entries:[
        {binding:0,visibility:4,buffer:{type:key==='read'?'read-only-storage':'storage'}},
        {binding:1,visibility:4,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:16}}]})]));
      context.GPUBufferUsage=GPUBufferUsage;
      for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js'])
        vm.runInNewContext(await readFile(new URL('../rhi/'+file,import.meta.url),'utf8'),context);
      const banks={};
      for(const [name,graph] of Object.entries(graphs)){
        const catalog=name==='candidate'?graph.manifest.stageCatalog:h.manifest.DIRECT_TRANSPORT_STAGES;
        const stages=name==='candidate'?h.window.EngineDirectShadowQueryBuilder.executionStages(graph):catalog;
        const pipelines={};
        for(const stage of catalog)pipelines[stage.id]=await compile(name+'-'+stage.id,graph.files[stage.file],
          device.createPipelineLayout({bindGroupLayouts:[sceneLayout,effectsLayout,layouts[stage.readonly?'read':'write']]}),'directMain');
        let scratch;
        const diagnosticDevice={limits:device.limits,createBindGroup:descriptor=>device.createBindGroup(descriptor),
          createBuffer(descriptor){const isScratch=descriptor.label==='direct-tile-scratch';
            const b=device.createBuffer(isScratch?{...descriptor,usage:descriptor.usage|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}:descriptor);
            if(isScratch)scratch=b;return b;}};
        const owner=h.window.EngineWebGPUGlassTransport.createWebGPUTransport({device:diagnosticDevice,layouts,
          recordStride:graph.manifest.bytesPerPixel,targetWidth:width,targetHeight:height,stages,label:'direct'});
        owners.push(owner);assert.ok(scratch);
        banks[name]={owner,pipelines,scratch,poison:buffer(new Uint32Array(scratch.size/4).fill(0x7fc01234),GPUBufferUsage.COPY_SRC),
          scratchRead:buffer(scratch.size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ)};
      }
      const outputTexture=targets.get(4),row=width*8;
      assert.ok(outputTexture,'Direct output binding4 required');
      const outputPoison=buffer(new Uint16Array(pixels*4).fill(0x7e00),GPUBufferUsage.COPY_SRC);
      const outputRead=buffer(row*height,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const queries=own(device.createQuerySet({type:'timestamp',count:2}));
      const timeResolve=buffer(256,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC);
      const timeRead=buffer(16,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      const modeOutputs=new Map();
      for(const mode of [0,2,3,-1]){
        frame[14]=Math.max(mode,0);frame[35]=mode===-1?0:4;device.queue.writeBuffer(resources.get(0),0,frame);
        await save('mode-'+mode+'-frame.bin',frame);
        let expected;
        for(let sample=-1;sample<4;sample++)for(const name of sample%2===0?['baseline','candidate']:['candidate','baseline']){
          const b=banks[name];b.owner.beginFrame();await progress({phase:'dispatch',name,mode,sample});
          const encoder=device.createCommandEncoder();
          encoder.copyBufferToTexture({buffer:outputPoison,bytesPerRow:row},{texture:outputTexture},[width,height]);
          encoder.copyBufferToBuffer(b.poison,0,b.scratch,0,b.scratch.size);
          let passes=0;
          const timedEncoder={beginComputePass(descriptor){passes++;return encoder.beginComputePass({...descriptor,
            timestampWrites:{querySet:queries,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}});}};
          const start=performance.now();b.owner.encode(timedEncoder,b.pipelines,sceneGroup,effectsGroup,width,height,0);
          const encodeMs=performance.now()-start;assert.equal(passes,1);
          encoder.copyTextureToBuffer({texture:outputTexture},{buffer:outputRead,bytesPerRow:row},[width,height]);
          encoder.copyBufferToBuffer(b.scratch,0,b.scratchRead,0,b.scratch.size);
          encoder.resolveQuerySet(queries,0,2,timeResolve,0);encoder.copyBufferToBuffer(timeResolve,0,timeRead,0,16);
          const submitStart=performance.now();device.queue.submit([encoder.finish()]);const submitMs=performance.now()-submitStart;
          const bytes=await readBuffer(outputRead),timestamps=await readBuffer(timeRead),scratchBytes=await readBuffer(b.scratchRead);
          const gpuMs=Number(timestamps.readBigUInt64LE(8)-timestamps.readBigUInt64LE(0))/1e6;
          assert.ok(Number.isFinite(gpuMs)&&gpuMs>0);
          let positive=0;
          for(let i=0;i<pixels;i++)for(let c=0;c<4;c++){
            const v=decodeHalf(bytes.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(v)&&v>=0);
            if(c===3)assert.equal(v,1);else if(v>1e-5)positive++;
          }
          assert.ok(positive>100);
          if(expected)assert.deepEqual(bytes,expected,'Every output word must match the canonical complete graph');else expected=bytes;
          if(name==='candidate')for(let i=0;i<64*height;i++){
            assert.equal(scratchBytes.readUInt32LE(i*240+16),1,'Headlamp schedule must finish');
            assert.equal(scratchBytes.readUInt32LE(i*240+28),0,'No unfinished/invalid query');
            assert.equal(scratchBytes.readUInt32LE(i*240+68),0,'Readiness must be consumed');
          }
          if(sample>=0){await save(`mode-${mode}-${name}-${sample}.bin`,bytes);
            await save(`mode-${mode}-${name}-${sample}-timestamps.bin`,timestamps);
            records.push({mode,name,sample,gpuMs,encodeMs,submitMs,positive,exact:true});
            await writeFile(join(output,'records.json'),JSON.stringify(records,null,2));}
        }
        modeOutputs.set(mode,expected);
      }
      const off=modeOutputs.get(-1);let headlampWitnessChannels=0;
      for(let i=0;i<pixels;i++)for(let c=0;c<3;c++)
        if(modeOutputs.get(0).readUInt16LE(i*8+c*2)!==off.readUInt16LE(i*8+c*2))headlampWitnessChannels++;
      assert.ok(headlampWitnessChannels>100,'Local source must actually affect the primary scene');
      await save('local-light-witness.json',{headlampWitnessChannels});
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
    }finally{
      await device.queue.onSubmittedWorkDone();for(const owner of owners)owner.dispose();
      if(scoped){const error=await device.popErrorScope();await save('failed-validation.json',{error:error?.message,errors});}
      for(const resource of owned.reverse())resource.destroy();closing=true;device.destroy();await lost;
    }
  });
  assert.deepEqual(errors,[]);
  await save('report.json',{scope:'Real Earth primary and complete Direct owner; placeholder materials, no actor/post/presentation; not game FPS',
    width,height,passed:true,errors,compiles,records,pins,diagnostics:'Scratch COPY_SRC/COPY_DST and poison/readback added outside measured owner pass'});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
