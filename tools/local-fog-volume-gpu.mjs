import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createLocalFogVolume,fogRayLocal,localFogOpticalDepth} from '../engine/world/local-fog-volume.mjs';
import {createLocalFogVolumeWGSL} from '../shaders/webgpu/local-fog-volume.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn,output]){
  assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
  let state=813;const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  const cases=[],input=new Float32Array(512*12);
  for(let i=0;i<512;i++){
    const offset=[random()*400-200,random()*100-50,random()*400-200];
    const raw=i%2?offset.map(v=>-v):[random()-.5,random()-.5,random()-.5],length=Math.hypot(...raw),direction=raw.map(v=>v/length);
    const center=i%3?[0,0,0]:[1e9,6.4e6,-2e9],origin=offset.map((v,c)=>v+center[c]),distance=i%17?500:0;
    const volume=createLocalFogVolume({center,radii:[100,30,120],coreRadius:i%4?.7:0});
    const local=fogRayLocal(volume,origin,direction),tau=localFogOpticalDepth(volume,origin,direction,distance);
    input.set([...local.origin,0,...local.direction,0,distance,volume.coreRadius,volume.extinction,0],i*12);
    cases.push({origin,direction,distance,center,coreRadius:volume.coreRadius,expectedTau:tau});
  }
  const source=createLocalFogVolumeWGSL()+`
struct Probe { origin:vec4f, direction:vec4f, settings:vec4f, };
@group(0) @binding(0) var<storage,read> probes:array<Probe>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=512u){return;}let p=probes[gid.x];
 let tau=localFogOpticalDepth(p.origin.xyz,p.direction.xyz,p.settings.x,p.settings.y,p.settings.z);
 results[gid.x]=vec4f(tau,exp(-tau),f32(gid.x),1.0);
}`;
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],errors=[];let closed=false;
    const onError=e=>errors.push(e.error.message);device.addEventListener('uncapturederror',onError);
    device.lost.then(info=>{if(!closed||info.reason!=='destroyed')errors.push(info.message);});
    const own=b=>(owned.push(b),b);let scoped=false;
    try{
      device.pushErrorScope('validation');scoped=true;
      const module=device.createShaderModule({code:source});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error').map(m=>m.message),[]);
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
      const sourceBuffer=own(device.createBuffer({size:input.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(sourceBuffer,0,input);
      const target=own(device.createBuffer({size:512*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(target,0,new Float32Array(512*4).fill(-9876));
      const read=own(device.createBuffer({size:512*16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:sourceBuffer}},{binding:1,resource:{buffer:target}}]});
      const encoder=device.createCommandEncoder(),p=encoder.beginComputePass();p.setPipeline(pipeline);p.setBindGroup(0,group);p.dispatchWorkgroups(8);p.end();encoder.copyBufferToBuffer(target,0,read,0,512*16);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      await read.mapAsync(GPUMapMode.READ);const raw=Buffer.from(new Uint8Array(read.getMappedRange()));read.unmap();
      let maxTauError=0,maxTransmissionError=0;
      for(let i=0;i<512;i++){
        const tau=raw.readFloatLE(i*16),t=raw.readFloatLE(i*16+4),a=Math.abs(tau-cases[i].expectedTau),b=Math.abs(t-Math.exp(-cases[i].expectedTau));
        assert.ok(Number.isFinite(tau)&&tau>=0&&a<.0004&&b<.00002,`${i}: ${a}, ${b}`);
        assert.equal(raw.readFloatLE(i*16+8),i);assert.equal(raw.readFloatLE(i*16+12),1);
        maxTauError=Math.max(maxTauError,a);maxTransmissionError=Math.max(maxTransmissionError,b);
      }
      const artifacts={'executed.wgsl':Buffer.from(source),'inputs.bin':Buffer.from(input.buffer),'outputs.bin':raw,'cases.json':Buffer.from(JSON.stringify(cases))},pins={};
      for(const [name,b]of Object.entries(artifacts)){await writeFile(join(output,name),b,{flag:'wx'});pins[name]={bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};}
      return {executionPassed:true,cases:512,maxTauError,maxTransmissionError,errors,pins,adapter:adapter.info.description,
        scope:'Isolated local extinction function only; no forest scene, in-scattering, renderer integration, native execution or FPS acceptance.'};
    }finally{await device.queue.onSubmittedWorkDone();if(scoped)await device.popErrorScope();for(const b of owned.reverse())b.destroy();closed=true;device.destroy();device.removeEventListener('uncapturederror',onError);}
  });
  await writeFile(join(output,'report.json'),JSON.stringify(result,null,2),{flag:'wx'});return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
