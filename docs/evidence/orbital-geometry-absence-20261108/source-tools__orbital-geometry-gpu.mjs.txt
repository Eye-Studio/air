import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const R=6371000,sha=b=>createHash('sha256').update(b).digest('hex');
const cases=[
 {name:'inside-orbital-tube',origin:[R+200000,0,0],direction:[0,-1,0]},
 {name:'planet-preserved',origin:[R+100,0,0],direction:[-1,0,0]},
 {name:'opaque-sphere-preserved',origin:[R+200000,0,0],direction:[1,0,0]},
];
const probe=`
struct OrbitalProbeRay { origin:vec4f, direction:vec4f }
@group(1) @binding(8) var<uniform> orbitalProbeConfig:vec4u;
@group(1) @binding(9) var<storage,read> orbitalProbeRays:array<OrbitalProbeRay>;
@group(1) @binding(10) var<storage,read_write> orbitalProbeResults:array<vec4f>;
@compute @workgroup_size(1) fn orbitalGeometryProbeMain(){
 let i=orbitalProbeConfig.x;
 if(i>=arrayLength(&orbitalProbeRays)||i*2u+1u>=arrayLength(&orbitalProbeResults)){return;}
 let ray=orbitalProbeRays[i];let hit=traceOpaqueSceneResult(ray.origin.xyz,ray.direction.xyz,0.0).hit;
 orbitalProbeResults[i*2u]=vec4f(hit.normal,hit.t);
 orbitalProbeResults[i*2u+1u]=vec4f(hit.sphereId,hit.isRing,hit.isGravityBody,hit.emission);
}`;

/** Actual canonical opaque trace closure; no stub intersections or lighting. */
export async function run([dawn,output]){
 assert.ok(typeof dawn==='string'&&isAbsolute(dawn)&&typeof output==='string'&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,value)=>{const b=typeof value==='string'?Buffer.from(value):Buffer.from(value.buffer??value,value.byteOffset??0,value.byteLength??value.length);
  await writeFile(join(output,name),b,{flag:'wx'});pins[name]={bytes:b.length,sha256:sha(b)};};
 for(const path of ['tools/orbital-geometry-gpu.mjs','shaders/webgpu/ray-scene.js','shaders/webgpu/ray-header.js',
  'shaders/webgpu/ray-intersections.js','shaders/webgpu/ray-pass-manifest.js','tests/helpers/ray-transport.mjs'])
  await save('source-'+path.replaceAll('/','__')+'.txt',await readFile(new URL('../'+path,import.meta.url)));
 const h=await loadRayTransport('glass'),params={maxSpheres:1,worldGeometry:true,primaryWater:false,cloudTransport:false,lineLighting:false};
 const source=orbitalGeometry=>h.manifest.buildRayPassWGSL(h.ray,'trace',{...params,...(orbitalGeometry===undefined?{}:{orbitalGeometry})});
 const legacy=source(true);assert.equal(source(undefined),legacy,'Default must be exact explicit true');
 const selector=h.window.EngineWgslModuleSelector;
 const modules={};
 for(const [label,enabled]of [['orbital',true],['absent',false]]){
  const canonical=enabled?legacy:source(false);await save(label+'-canonical-trace.wgsl',canonical);
  let code=selector.selectStageModuleSource(canonical+'\n'+probe,'orbitalGeometryProbeMain');
  // The selector deliberately retains global declarations. Remove only proven
  // unused primary MRTs; probe IO uses distinct noncontiguous bindings 8/9/10.
  for(const name of ['gbufHit0','gbufHit1','gbufHit2','gbufHit3']){
   assert.equal((code.match(new RegExp('\\b'+name+'\\b','g'))??[]).length,1,name);
   const declaration=new RegExp('^@group\\(1\\) @binding\\(\\d+\\) var '+name+':[^;]+;\\r?\\n','m');
   assert.ok(declaration.test(code),name);code=code.replace(declaration,'');
  }
  assert.doesNotMatch(code,/\bgbufHit[0-3]\b|\bfn traceMain\s*\(/);assert.equal((code.match(/@compute\b/g)??[]).length,1);
  assert.match(code,/fn traceOpaqueSceneResult\(/);modules[label]=code;await save(label+'-executed.wgsl',code);
 }
 const sphere=new Float32Array(16);sphere.set([R+201000,0,0,5]);sphere.set([.4,.5,.6,.2],4);sphere.set([.7,0],8);sphere.set([R+201000,0,0],12);
 const sceneData=new Map([[1,sphere],[6,new Float32Array(24)],[7,new Float32Array(16)],[12,new Float32Array(12)],
  [16,new Float32Array(128)],[17,new Float32Array(32)]]);
 const rays=new Float32Array(cases.length*8);cases.forEach((c,i)=>{rays.set(c.origin,i*8);rays.set(c.direction,i*8+4);});
 await save('rays.bin',rays);await save('cases.json',JSON.stringify(cases,null,2));
 for(const [binding,data]of sceneData)await save(`binding${binding}.bin`,data);
 const uniforms=cases.map(c=>{
  const u=new Float32Array(128);u.set([1,1,0,0]);u.set([...c.origin,60],4);u[11]=4;u[27]=1;
  u.set([0,1,0,0],40);u.set([0,0,0,Math.hypot(...c.origin)-R],56);
  u.set([1,0,0,0],72);u.set([0,0,1,0],76);u.set([0,1,0,0],80);
  u[83]=0;u[89]=R;u.set([1,0,Math.hypot(c.origin[0],c.origin[2])-(R+200000),c.origin[1]],100);
  u.set([0,24,3,0],104);assert.ok(u.every(Number.isFinite));return u;
 });
 for(let i=0;i<uniforms.length;i++)await save(`case${i}-uniform.bin`,uniforms[i]);
 const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
 const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice(),owned=[],errors=[];let scoped=false,closing=false,failure;
  const own=r=>(owned.push(r),r),onError=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',onError);
  const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));return info;});
  const buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
   if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
  try{
   device.pushErrorScope('validation');scoped=true;
   const storage=new Map([...sceneData].map(([binding,data])=>[binding,buffer(data,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST)]));
   const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
   device.queue.writeTexture({texture:dummy},new Uint8Array([128,128,128,255]),{bytesPerRow:4},[1,1]);
   await save('dummy-rgba8.bin',new Uint8Array([128,128,128,255]));
   const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'}),dummyView=dummy.createView();
   const g0=device.createBindGroupLayout({entries:Array.from({length:18},(_,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,
    ...(binding===0||storage.has(binding)?{buffer:{type:binding===0?'uniform':'read-only-storage'}}:
     binding===2?{sampler:{type:'filtering'}}:{texture:{sampleType:'float'}})}))});
   const scenes=uniforms.map(data=>{
    const uniform=buffer(data,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
    return device.createBindGroup({layout:g0,entries:Array.from({length:18},(_,binding)=>({binding,
     resource:binding===0?{buffer:uniform}:storage.has(binding)?{buffer:storage.get(binding)}:binding===2?sampler:dummyView}))});
   });
   const g1=device.createBindGroupLayout({entries:[
    {binding:8,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform',minBindingSize:16}},
    {binding:9,visibility:GPUShaderStage.COMPUTE,buffer:{type:'read-only-storage'}},
    {binding:10,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}},
   ]});
   const layout=device.createPipelineLayout({bindGroupLayouts:[g0,g1]}),rayBuffer=buffer(rays,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
   const controls=cases.map((_,i)=>buffer(new Uint32Array([i,0,0,0]),GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST));
   const outputs={},compileMs={},diagnostics={},readbacks={};const encoder=device.createCommandEncoder();
   for(const [label,code]of Object.entries(modules)){
    const started=performance.now(),module=device.createShaderModule({label:'orbital-'+label,code});
    const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:String(m.message),lineNum:m.lineNum}));
    diagnostics[label]=messages;assert.deepEqual(messages.filter(m=>m.type==='error'),[]);
    const pipeline=await device.createComputePipelineAsync({layout,compute:{module,entryPoint:'orbitalGeometryProbeMain'}});compileMs[label]=performance.now()-started;
    const outputBuffer=buffer(new Float32Array(cases.length*8).fill(NaN),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
    const read=buffer(cases.length*32,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);readbacks[label]=read;
    for(let i=0;i<cases.length;i++){
     const group=device.createBindGroup({layout:g1,entries:[{binding:8,resource:{buffer:controls[i]}},{binding:9,resource:{buffer:rayBuffer}},{binding:10,resource:{buffer:outputBuffer}}]});
     const p=encoder.beginComputePass({label:label+'/'+cases[i].name});p.setPipeline(pipeline);p.setBindGroup(0,scenes[i]);p.setBindGroup(1,group);p.dispatchWorkgroups(1);p.end();
    }
    encoder.copyBufferToBuffer(outputBuffer,0,read,0,cases.length*32);
   }
   device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
   const validation=await device.popErrorScope();scoped=false;assert.equal(validation,null,validation?.message);assert.deepEqual(errors,[]);
   for(const [label,read]of Object.entries(readbacks)){
    await read.mapAsync(GPUMapMode.READ);let raw;try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
    await save(label+'-results.bin',raw);outputs[label]=cases.map((_,i)=>Array.from({length:8},(_,c)=>raw.readFloatLE(i*32+c*4)));
    assert.ok(outputs[label].flat().every(Number.isFinite));
   }
   assert.ok(outputs.orbital[0][3]>0,'Real canonical orbital geometry must be hit');assert.equal(outputs.absent[0][3],-1);
   for(const label of ['orbital','absent']){assert.ok(Math.abs(outputs[label][1][3]-100)<.01);assert.equal(outputs[label][1][6],1);}
   assert.deepEqual(outputs.orbital[1],outputs.absent[1],'Planet query must remain identical');
   assert.ok(Math.abs(outputs.absent[2][3]-995)<.01);assert.equal(outputs.absent[2][4],0);assert.equal(outputs.absent[2][5],0);assert.equal(outputs.absent[2][6],0);
   return {executionPassed:true,params,cases:cases.length,variants:2,dispatches:6,outputStride:32,
    outputRows:['normal.xyz, t','sphereId, isRing, isGravityBody, emission'],outputs,compileMs,diagnostics,
    defaultEqualsTrue:true,errors,adapter:{vendor:adapter.info.vendor,device:adapter.info.device,description:adapter.info.description},
    ordinaryAccepted:false,qualityAccepted:false,performanceAccepted:false,
    scope:'Actual manifest opaque trace closure with orbital topology on/off; planet and opaque sphere preservation. No Glass pruning, image, browser/native runtime or FPS acceptance.'};
  }catch(error){failure=error;throw error;}
  finally{
   const cleanup=[];try{await device.queue.onSubmittedWorkDone();}catch(e){cleanup.push(e);}
   if(scoped)try{const error=await device.popErrorScope();if(error)cleanup.push(Error(String(error.message)));}catch(e){cleanup.push(e);}
   for(const resource of owned.reverse())try{resource.destroy();}catch(e){cleanup.push(e);}
   closing=true;device.destroy();let timer;
   try{await Promise.race([lost,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Device destruction deadline')),2000);})]);}
   catch(e){cleanup.push(e);}finally{clearTimeout(timer);device.removeEventListener('uncapturederror',onError);}
   if(cleanup.length)throw new AggregateError([...(failure?[failure]:[]),...cleanup],'Orbital fixture cleanup');
  }
 });
 assert.deepEqual(result.errors,[]);await writeFile(join(output,'report.json'),JSON.stringify({...result,resourcesAfterDispose:0,pins},null,2),{flag:'wx'});return result;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await run(process.argv.slice(2));
