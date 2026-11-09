import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createLocalFogVolume,fogRayLocal,localFogOpticalDepth} from '../engine/world/local-fog-volume.mjs';
import {createLocalFogVolumeWGSL} from '../shaders/webgpu/local-fog-volume.mjs';
import {createLocalFogLightingWGSL} from '../shaders/webgpu/local-fog-lighting.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {fogScatterReference} from '../tests/helpers/local-fog-scatter-reference.mjs';

export async function run([dawn,output]){
 assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,bytes)=>{bytes=Buffer.isBuffer(bytes)?bytes:Buffer.from(typeof bytes==='string'?bytes:JSON.stringify(bytes,null,2));
  await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};};
 const volume=createLocalFogVolume({radii:[100,30,100],visibilityMeters:40});
 const cases=[
  {name:'exterior-forward',origin:[-150,0,0],direction:[1,0,0],sun:[.8,.6,0]},
  {name:'exterior-back',origin:[-150,0,0],direction:[1,0,0],sun:[-.8,.6,0]},
  {name:'inside',origin:[0,0,0],direction:[1,0,0],sun:[.8,.6,0]},
  {name:'no-sun',origin:[-150,0,0],direction:[1,0,0],sun:[.8,.6,0],intensity:0},
  {name:'night',origin:[-150,0,0],direction:[1,0,0],sun:[.8,-.6,0]},
  {name:'miss',origin:[-150,100,0],direction:[1,0,0],sun:[.8,.6,0]},
  {name:'zero-density',origin:[-150,0,0],direction:[1,0,0],sun:[.8,.6,0],extinction:0},
  {name:'short-clear',origin:[-150,0,0],direction:[1,0,0],sun:[.8,.6,0],distance:10},
 ];
 const input=new Float32Array(cases.length*20);
 for(const [i,c]of cases.entries()){
  const local=fogRayLocal(volume,c.origin,c.direction),sun=fogRayLocal(volume,c.origin,c.sun).direction;
  c.intensity??=36;c.extinction??=volume.extinction;c.distance??=500;
  input.set([...local.origin,0,...local.direction,0,...sun,c.intensity,
   c.distance,volume.coreRadius,c.extinction,c.sun[1],c.direction.reduce((s,v,k)=>s+v*c.sun[k],0),0,0,0],i*20);
 }
 const source=createLocalFogVolumeWGSL()+createLocalFogLightingWGSL()+`
struct Probe { origin:vec4f, direction:vec4f, sun:vec4f, settings:vec4f, angle:vec4f, }
@group(0) @binding(0) var<storage,read> probes:array<Probe>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=arrayLength(&probes)){return;}let p=probes[gid.x];
 results[gid.x]=vec4f(localFogScatter(p.origin.xyz,p.direction.xyz,p.settings.x,p.settings.y,p.settings.z,
 p.sun.xyz,p.sun.w,p.settings.w,p.angle.x),1.0);
}`;
 await save('executed.wgsl',source);await save('inputs.bin',Buffer.from(input.buffer));await save('cases.json',cases);
 const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
 const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice(),owned=[],errors=[];let closing=false;
  const error=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',error);
  const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
  const timer=setTimeout(()=>{errors.push('Fog lighting deadline');closing=true;device.destroy();},30000);
  const own=r=>(owned.push(r),r);let scoped=false;
  try{
   device.pushErrorScope('validation');scoped=true;
   const start=performance.now(),module=device.createShaderModule({code:source});
   const diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
   await save('diagnostics.json',diagnostics);assert.deepEqual(diagnostics.filter(m=>m.type==='error'),[]);
   const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}}),compileMs=performance.now()-start;
   const buffer=(size,usage)=>own(device.createBuffer({size,usage}));
   const src=buffer(input.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
   const dst=buffer(cases.length*16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
   const read=buffer(cases.length*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
   device.queue.writeBuffer(src,0,input);device.queue.writeBuffer(dst,0,new Uint32Array(cases.length*4).fill(0x7fc0a111));
   const bind=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:src}},{binding:1,resource:{buffer:dst}}]});
   const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,bind);pass.dispatchWorkgroups(1);pass.end();
   encoder.copyBufferToBuffer(dst,0,read,0,cases.length*16);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
   await read.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();await save('outputs.bin',bytes);
   const results=cases.map((c,i)=>{
    const field={...volume,extinction:c.extinction},expected=fogScatterReference(field,c.origin,c.direction,c.distance,c.sun,c.intensity);
    const converged=fogScatterReference(field,c.origin,c.direction,c.distance,c.sun,c.intensity,{steps:256});
    const rgb=[0,1,2].map(k=>bytes.readFloatLE(i*16+4*k));
    for(let k=0;k<3;k++)assert.ok(Math.abs(rgb[k]-expected[k])<2e-5+2e-4*expected[k],c.name+' numerical oracle');
    return{name:c.name,rgb,expected,converged,maxMidpointError:Math.max(...rgb.map((v,k)=>Math.abs(v-converged[k])))};
   });
   for(let i=0;i<cases.length;i++){assert.equal(bytes.readFloatLE(i*16+12),1);assert.ok(results[i].rgb.every(v=>Number.isFinite(v)&&v>=0));}
   for(const i of [3,4,5,6,7])assert.deepEqual(results[i].rgb,[0,0,0],cases[i].name);
   assert.ok(results[0].rgb.every(v=>v>0),'Exterior medium must produce incoming radiance');
   assert.ok(results[0].rgb[0]>results[1].rgb[0],'Forward scattering must respond to Sun direction');
   assert.ok(results[2].rgb.every(v=>v>0),'Camera-inside and camera-outside paths both scatter');
   assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
   return{passed:true,compileMs,results,adapter:adapter.info.description,errors,
    scope:'Isolated shared single-scattering WGSL, exterior/inside/dark/clear controls. No tree shadows, ordinary image or FPS acceptance.'};
  }finally{
   await device.queue.onSubmittedWorkDone().catch(()=>{});if(scoped)await device.popErrorScope();
   for(const b of owned.reverse())b.destroy();closing=true;device.destroy();await lost;clearTimeout(timer);device.removeEventListener('uncapturederror',error);
  }
 });
 await save('report.json',{...report,pins});return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await run(process.argv.slice(2))));
