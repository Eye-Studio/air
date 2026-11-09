import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {createWebGPUFrameSkyField} from '../rhi/webgpu-frame-sky-field.mjs';
import {createDiffuseSkyFieldWGSL} from '../shaders/webgpu/diffuse-sky-field.mjs';
import {createPhaseFactoredSkyConsumerWGSL} from '../shaders/webgpu/phase-factored-sky-field.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export async function loadSceneSkyBakeFixture(){
  const load=async(path,max)=>gunzipSync(await readFile(new URL('../docs/evidence/'+path,import.meta.url)),{maxOutputLength:max});
  const relief=await load('relief-texture-20261106/textureProbe.bin.gz',21*1024*1024);
  assert.equal(sha(relief),'1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b');
  const frameBytes=await load('relief-query-counters-20261106/scene-uniform.bin.gz',512);
  assert.equal(frameBytes.length,496);const frame=new Float32Array(128);
  frame.set(new Float32Array(frameBytes.buffer,frameBytes.byteOffset,124));
  const origin=Array.from(frame.slice(60,63)),body=Array.from(frame.slice(56,59));
  const length=Math.hypot(...body),up=body.map(x=>-x/length),rawEast=[up[2],0,-up[0]],eastLength=Math.hypot(...rawEast);
  const east=rawEast.map(x=>x/eastLength),north=[up[1]*east[2]-up[2]*east[1],up[2]*east[0]-up[0]*east[2],up[0]*east[1]-up[1]*east[0]];
  const anchor=origin.map((x,i)=>x+up[i]*8),descriptor={enabled:true,indirectEnabled:true,atmosphereEnabled:true,sunEnabled:true,
    bodyId:'captured-earth',modelRevision:'scene-space-relief-v1',bodyCenter:origin.map((x,i)=>x+body[i]),radius:frame[89],
    anchor,east,up,north,sunDirection:Array.from(frame.slice(40,43)),sunIntensity:frame[43],
    atmosphereDensity:frame[47],atmosphereThickness:frame[48],resolution:[64,32]};
  const config=new Float32Array(16);config.set(anchor.map((x,i)=>x-origin[i]));config.set(east,4);config.set(up,8);config.set(north,12);
  return {relief,frameBytes,frame,origin,descriptor,config};
}
export async function run([dawn,output,mode='relief']){
  assert.ok(['relief','spherical'].includes(mode));const globalRelief=mode==='relief';
  assert.ok([dawn,output].every(isAbsolute));await mkdir(output);
  const pins={},save=async(name,input)=>{const bytes=typeof input==='string'?Buffer.from(input):Buffer.from(input);
    await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};};
  const {relief,frameBytes,frame,origin,descriptor,config}=await loadSceneSkyBakeFixture();
  const h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
  const canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{maxSpheres:1,worldGeometry:true,globalRelief,
    orbitalGeometry:false,primaryWater:false,cloudTransport:false,lineLighting:false,pruneStageFunctions:false});
  const nodeDirection=selector.functionRange(createDiffuseSkyFieldWGSL(),'diffuseSkyFieldDirection').text.replaceAll('diffuseSkyFieldDirection','sceneSkyNodeDirection');
  const probe=`struct SceneSkyConfig{origin:vec4f,east:vec4f,up:vec4f,north:vec4f}
@group(1) @binding(10) var<uniform> sceneSkyConfig:SceneSkyConfig;
@group(1) @binding(11) var<storage,read_write> sceneSkyOutput:array<vec4f>;
@compute @workgroup_size(32) fn sceneSkyMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=2048u){return;}
 let rd=sceneSkyNodeDirection(vec2u(id.x%64u,id.x/64u),vec2u(64u,32u),sceneSkyConfig.east.xyz,sceneSkyConfig.up.xyz,sceneSkyConfig.north.xyz);
 sceneSkyOutput[id.x]=vec4f(getDiffuseSkyColorAt(sceneSkyConfig.origin.xyz,rd),1.0);
}`;
  const select=(code,entry)=>{
    code=selector.selectStageModuleSource(code,entry);
    for(const [declaration,name]of [...code.matchAll(/^@group\(1\) @binding\(\d+\) var (\w+): texture_storage_2d<[^;]+;\r?\n/gm)]){
      assert.ok(['gbufHit0','gbufHit1','gbufHit2','gbufHit3','litColor','fxScratch','fxTemp'].includes(name));
      assert.equal((code.match(new RegExp('\\b'+name+'\\b','g'))??[]).length,1);code=code.replace(declaration,'');
    }return code;
  };
  const probeSource=canonical+'\n'+nodeDirection+'\n'+probe;
  const exact=select(probeSource,'sceneSkyMain');
  const lookup=createPhaseFactoredSkyConsumerWGSL({canonical:probeSource,functionRange:selector.functionRange,selectStageModuleSource:select,entryPoint:'sceneSkyMain'});
  await save('exact.wgsl',exact);await save('lookup.wgsl',lookup);await save('frame.bin',Buffer.from(frame.buffer));
  await save('config.bin',Buffer.from(config.buffer));await save('descriptor.json',JSON.stringify(descriptor));
  await save('source-reference.json',JSON.stringify({relief:{path:'relief-texture-20261106/textureProbe.bin.gz',bytes:relief.length,sha256:sha(relief)},
    frame:{path:'relief-query-counters-20261106/scene-uniform.bin.gz',sha256:sha(frameBytes),padding:'16 trailing zero ABI bytes'},residentTerrain:'explicitly absent; no mixed-frame terrain substitution'}));
  await save('source-rhi__webgpu-frame-sky-field.mjs',await readFile(new URL('../rhi/webgpu-frame-sky-field.mjs',import.meta.url)));
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],errors=[];let owner,closed=false,scope=false,liveEncoder=null,ticket=null;
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    const lost=device.lost.then(info=>{if(!closed||info.reason!=='destroyed')errors.push(String(info.message));});
    const own=r=>(owned.push(r),r),buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
      if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    try{
      device.pushErrorScope('validation');scope=true;
      const g0=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:512}},
        ...[16,18].map(binding=>({binding,visibility:4,buffer:{type:'read-only-storage',minBindingSize:512}}))]});
      const scene=device.createBindGroup({layout:g0,entries:[{binding:0,resource:{buffer:buffer(frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST)}},
        {binding:16,resource:{buffer:buffer(new Float32Array(128),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST)}},
        {binding:18,resource:{buffer:buffer(relief,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST)}}]});
      const compile=async request=>{await writeFile(join(output,'compile-stage.json'),JSON.stringify({entryPoint:request.entryPoint,state:'started'}));
        const module=device.createShaderModule({code:request.code});
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:request.layout,compute:{module,entryPoint:request.entryPoint}});
        await writeFile(join(output,'compile-stage.json'),JSON.stringify({entryPoint:request.entryPoint,state:'completed'}));return pipeline;};
      owner=createWebGPUFrameSkyField({device,canonical,sceneLayout:g0,revision:descriptor.modelRevision,
        capabilities:{worldGeometry:true,globalRelief,cloudTransport:false},representation:'phase-factored',
        functionRange:selector.functionRange,selectStageModuleSource:selector.selectStageModuleSource,
        compile:async request=>{await save('bake.wgsl',request.code);return compile(request);}});
      await owner.prepare();ticket=owner.stage({descriptor,renderOrigin:origin,maxDistance:32,sceneGroup:scene});assert.ok(ticket);
      const configBuffer=buffer(config,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),g1=device.createBindGroupLayout({entries:[
        {binding:10,visibility:4,buffer:{type:'uniform',minBindingSize:64}},{binding:11,visibility:4,buffer:{type:'storage'}}]});
      const outputs={},pipelines={};
      for(const [name,code]of [['exact',exact],['lookup',lookup]]){
        const out=buffer(2048*16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
        outputs[name]={out,read:buffer(2048*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),
          group:device.createBindGroup({layout:g1,entries:[{binding:10,resource:{buffer:configBuffer}},{binding:11,resource:{buffer:out}}]})};
        pipelines[name]=await compile({code,layout:device.createPipelineLayout({bindGroupLayouts:[g0,g1,...(name==='lookup'?[owner.consumerLayout]:[])]}),entryPoint:'sceneSkyMain'});
      }
      liveEncoder=device.createCommandEncoder();ticket.encode(liveEncoder);
      for(const name of ['exact','lookup']){
        const pass=liveEncoder.beginComputePass();pass.setPipeline(pipelines[name]);pass.setBindGroup(0,scene);pass.setBindGroup(1,outputs[name].group);
        if(name==='lookup')pass.setBindGroup(2,ticket.bindGroup);pass.dispatchWorkgroups(64);pass.end();
        liveEncoder.copyBufferToBuffer(outputs[name].out,0,outputs[name].read,0,2048*16);
      }
      device.queue.submit([liveEncoder.finish()]);liveEncoder=null;await ticket.submitted();ticket=null;
      const raw={};for(const name of ['exact','lookup']){await outputs[name].read.mapAsync(GPUMapMode.READ);
        raw[name]=Buffer.from(outputs[name].read.getMappedRange().slice(0));outputs[name].read.unmap();await save(name+'.bin',raw[name]);}
      let maxRelative=0,energy=0,difference=0,nonzero=0;
      for(let i=0;i<raw.exact.length;i+=4){const a=raw.exact.readFloatLE(i),b=raw.lookup.readFloatLE(i);assert.ok(Number.isFinite(a)&&Number.isFinite(b));
        if(i%16===12){assert.equal(a,1);assert.equal(b,1);continue;}if(a!==0)nonzero++;
        maxRelative=Math.max(maxRelative,Math.abs(a-b)/Math.max(Math.abs(a),1e-6));energy+=Math.abs(a);difference+=Math.abs(a-b);}
      assert.ok(energy>0);await owner.dispose();const retired=owner.status();owner=null;
      assert.equal(await device.popErrorScope(),null);scope=false;assert.deepEqual(errors,[]);
      return {executionPassed:true,mode,errors,nonzero,maxRelative,relativeL1:difference/energy,retired,
        scope:'Borrowed current-frame bindings, source capability '+mode+'; absent resident terrain; table-node comparison only, not spatial/cloud/native/FPS qualification.'};
    }finally{
      if(ticket?.state==='staged')ticket.abort();
      else if(ticket&&liveEncoder)ticket.abort({discardedEncoder:liveEncoder});
      await device.queue.onSubmittedWorkDone().catch(()=>{});await owner?.dispose();
      if(scope)await device.popErrorScope();for(const r of owned.reverse())r.destroy();closed=true;device.destroy();await lost;
      device.removeEventListener('uncapturederror',listener);
    }
  });
  await save('report.json',JSON.stringify({...result,pins},null,2));console.log(JSON.stringify(result));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
