import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildAtmosphereShadowMapFixture} from './helpers/atmosphere-shadow-map-fixture.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import vm from 'node:vm';
import {createAtmosphereShadowMapPass} from '../rhi/atmosphere-shadow-map-pass.mjs';

export async function run([dawn,out,mode='constant']){
  assert.ok(['constant','runtime','owned'].includes(mode),'Explicit physical-input mode');
  await mkdir(out);const fixture=await buildAtmosphereShadowMapFixture({runtimeInputs:mode!=='constant'});
  await writeFile(join(out,'probe.wgsl'),fixture.source);
  await writeFile(join(out,'fixture.json'),JSON.stringify({roles:fixture.roles,expected:fixture.expected,metadata:fixture.metadata},null,2));
  for(const path of ['shaders/webgpu/atmosphere-shadow-map.mjs','shaders/webgpu/static-sun-shadow.mjs','tools/helpers/atmosphere-shadow-map-fixture.mjs',
    ...(mode==='owned'?['rhi/atmosphere-shadow-map-pass.mjs','rhi/gpu-buffer-retirement.mjs']:[])])
    await writeFile(join(out,'source-'+path.replaceAll('/','__')),await readFile(path));
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  return withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),resources=[],errors=[],records=[],failures=[];let closing=false,owner=null,pendingEncoder=null;
    const equal=(a,b,name)=>{if(a!==b)failures.push({name,actual:a,expected:b});};
    const own=r=>(resources.push(r),r),buffer=(size,usage)=>own(device.createBuffer({size,usage}));
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    device.lost.then(i=>{if(!closing)errors.push('device lost: '+i.message);});
    const timer=setTimeout(()=>device.destroy(),30000);
    try{
      device.pushErrorScope('validation');
      const depthSource=`@group(0) @binding(0) var<storage,read> depths:array<f32>;
@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));return vec4f(p[i],0,1);}
@fragment fn fs(@builtin(position) p:vec4f)->@builtin(frag_depth) f32{return depths[u32(p.y)*2u+u32(p.x)];}`;
      const depthModule=device.createShaderModule({code:depthSource});
      const depthPipeline=await device.createRenderPipelineAsync({layout:'auto',vertex:{module:depthModule,entryPoint:'vs'},
        fragment:{module:depthModule,entryPoint:'fs',targets:[]},primitive:{topology:'triangle-list',cullMode:'none'},
        depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'always'}});
      const map=own(device.createTexture({size:[2,2],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}));
      const depths=buffer(16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
      const depthGroup=device.createBindGroup({layout:depthPipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:depths}}]});
      let pipeline,sceneLayout,atmosphereLayout;
      if(mode==='owned'){
        sceneLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:16}},
          {binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:80}}]});
        atmosphereLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'storage',minBindingSize:128}}]});
        const scope={window:{}};vm.runInNewContext(await readFile('shaders/webgpu/wgsl-module-selector.js','utf8'),scope);
        owner=await createAtmosphereShadowMapPass(device,{source:fixture.stageSource,entrySource:fixture.entrySource,
          selector:scope.window.EngineWgslModuleSelector,entryPoint:fixture.entryPoint,sceneLayout,atmosphereLayout});
      }else{
        const module=device.createShaderModule({code:fixture.source});
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:fixture.entryPoint}});
        sceneLayout=pipeline.getBindGroupLayout(0);atmosphereLayout=pipeline.getBindGroupLayout(1);
      }
      const caseBuffer=buffer(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      const physical=mode!=='constant'?buffer(80,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST):null;
      const frame=buffer(144,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      const sentinel=new Uint32Array(40).fill(0xdecafbad);
      const output=buffer(160,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
      const read=buffer(160,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const groups=[device.createBindGroup({layout:sceneLayout,entries:[{binding:0,resource:{buffer:caseBuffer}},
        ...(physical?[{binding:1,resource:{buffer:physical}}]:[])]}),
        device.createBindGroup({layout:atmosphereLayout,entries:[{binding:0,resource:{buffer:output}}]}),
        ...(!owner?[device.createBindGroup({layout:pipeline.getBindGroupLayout(2),entries:[{binding:0,resource:{buffer:frame}},{binding:1,resource:map.createView()}]})]:[])];
      for(const [i,input]of fixture.inputs.entries()){
        device.queue.writeBuffer(caseBuffer,0,input.caseUniform);device.queue.writeBuffer(frame,0,input.shadowFrame);
        if(physical)device.queue.writeBuffer(physical,0,input.physicalUniform);
        device.queue.writeBuffer(depths,0,input.shadowDepths);device.queue.writeBuffer(output,0,sentinel);
        const encoder=device.createCommandEncoder();
        const raster=encoder.beginRenderPass({colorAttachments:[],depthStencilAttachment:{view:map.createView(),depthLoadOp:'clear',depthStoreOp:'store',depthClearValue:1}});
        raster.setPipeline(depthPipeline);raster.setBindGroup(0,depthGroup);raster.draw(3);raster.end();
        if(owner){owner.beginFrame();pendingEncoder=encoder;owner.encode(encoder,{sceneBindGroup:groups[0],atmosphereBindGroup:groups[1],
          receiver:input.shadowFrame,shadowView:map.createView(),dispatch:[1,1,1]});}
        else{const pass=encoder.beginComputePass();pass.setPipeline(pipeline);groups.forEach((g,j)=>pass.setBindGroup(j,g));pass.dispatchWorkgroups(1);pass.end();}
        encoder.copyBufferToBuffer(output,0,read,0,160);device.queue.submit([encoder.finish()]);
        const completion=owner?.afterSubmit(encoder);pendingEncoder=null;
        await read.mapAsync(GPUMapMode.READ);await completion;
        let raw;try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
        await writeFile(join(out,input.name+'.bin'),raw);
        const f=k=>raw.readFloatLE(k*4),u=k=>raw.readUInt32LE(k*4),expected=fixture.expected[i];
        assert.equal(u(28),0x41534d46);assert.equal(u(29),i);
        for(let k=32;k<40;k++)assert.equal(u(k),0xdecafbad);
        for(let k=0;k<3;k++){
          assert.ok(f(k)>0&&Number.isFinite(f(k)));
          equal(u(4+k),u(12+k),input.name+':canonical-transmission-'+k);
          equal(u(4+k),u(20+k),input.name+':mapped-transmission-'+k);
          if(expected.canonicalScatterZero)equal(f(8+k),0,input.name+':canonical-blocked-'+k);
          if(expected.fallbackEqual)equal(u(8+k),u(16+k),input.name+':fallback-scatter-'+k);
          if(expected.mappedScatterToReferenceRatio!==null){
            const target=f(k)*expected.mappedScatterToReferenceRatio;
            if(!(Math.abs(f(16+k)-target)<=Math.abs(f(k))*2e-6))failures.push({name:input.name+':scatter-ratio-'+k,actual:f(16+k),expected:target});
          }
        }
        equal(f(25),expected.probeVisibility,input.name+':probe-visibility');
        records.push({name:input.name,referenceScatter:[0,1,2].map(f),mappedScatter:[16,17,18].map(f),transmission:[4,5,6].map(f),mappedTransmission:[20,21,22].map(f),expected});
      }
      await device.queue.onSubmittedWorkDone();const validation=await device.popErrorScope();if(validation)errors.push(validation.message);assert.deepEqual(errors,[]);
      const report={mode,passed:failures.length===0,executionPassed:true,failures,adapter:adapter.info.device,records,errors,scope:'Synthetic geometry, real RGB12x4 transport. Not caster completeness, ordinary rendering or performance.'};
      await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));return report;
    }finally{try{if(pendingEncoder)owner?.discard(pendingEncoder);await device.queue.onSubmittedWorkDone();await owner?.dispose();}
      finally{closing=true;resources.reverse().forEach(r=>r.destroy());device.destroy();clearTimeout(timer);}}
  });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv.slice(2)).then(r=>{console.log(JSON.stringify(r));if(!r.passed)process.exitCode=1;}).catch(e=>{console.error(e);process.exitCode=1;});
