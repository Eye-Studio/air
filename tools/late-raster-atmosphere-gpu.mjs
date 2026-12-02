import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {createLateRasterAtmospherePass} from '../rhi/late-raster-atmosphere.mjs';
import {createLateRasterAtmosphereWGSL} from '../shaders/webgpu/late-raster-atmosphere.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {decodeHalf} from './helpers/half-float.mjs';

// canonical.wgsl = dynamically assembled atmosphere transport; executed.wgsl = late-raster wrapper on that source (pins, not fixture edits).

export async function run([dawn,output]){
 assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,b)=>{b=typeof b==='string'?Buffer.from(b):Buffer.from(b.buffer??b,b.byteOffset??0,b.byteLength??b.length);await writeFile(join(output,name),b,{flag:'wx'});pins[name]={bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
 const h=await loadRayTransport('glass'),root=h.window;
 vm.runInNewContext(await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),{window:root});
 const options={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,lineLighting:false,globalRelief:false,cloudTransport:false,pruneStageFunctions:false,primarySkyDeferred:false};
 const canonical=h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),'atmosphere',options);
 await save('canonical.wgsl',canonical);await save('executed.wgsl',createLateRasterAtmosphereWGSL(canonical,root.EngineWgslModuleSelector));
 for(const name of ['rhi/late-raster-atmosphere.mjs','shaders/webgpu/late-raster-atmosphere.mjs','tools/late-raster-atmosphere-gpu.mjs'])await save('source-'+name.replaceAll('/','__'),await readFile(new URL('../'+name,import.meta.url)));
 const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
 const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({forceFallbackAdapter:false});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:6}}),owned=[],errors=[];let owner,closing=false,scoped=false,result,failure;
  const own=x=>(owned.push(x),x),onError=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',onError);
  device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
  try{
   device.pushErrorScope('validation');scoped=true;
   const started=performance.now();owner=await createLateRasterAtmospherePass(device,{root,maxSpheres:32});const compileMs=performance.now()-started;
   const contract=root.EngineWebGPUProPipelines.getProResourceContracts(),sceneLayout=device.createBindGroupLayout({entries:contract.sceneLayout}),targetLayout=device.createBindGroupLayout({entries:contract.layouts.atmosphere});
   const uniform=own(device.createBuffer({size:512,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
   const dummy=own(device.createBuffer({size:1024*1024,usage:GPUBufferUsage.STORAGE}));
   const white=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING})),sampler=device.createSampler();
   const scene=device.createBindGroup({layout:sceneLayout,entries:contract.sceneLayout.map(e=>({binding:e.binding,resource:e.buffer?{buffer:e.binding===0?uniform:dummy}:e.sampler?sampler:white.createView()}))});
   const W=128,H=8,viewW=61,viewH=7,offset=64;
   const usage=GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC;
   const textures=new Map(contract.layouts.atmosphere.map(e=>[e.binding,own(device.createTexture({size:[W,H],format:e.storageTexture.format,usage}))]));
   const targets=device.createBindGroup({layout:targetLayout,entries:[...textures].map(([binding,t])=>({binding,resource:t.createView()}))});
   const hit=new Float32Array(W*H*4);for(let i=0;i<W*H;i++)hit.set([0,1,0,200],i*4);
   const mat=new Uint16Array(W*H*4),base=new Uint16Array(W*H*4),poison=new Uint16Array(W*H*4).fill(0x7e00);
   for(let i=0;i<W*H;i++){base.set([0x3000,0x3400,0x3800,0x4500],i*4);mat[i*4+2]=i%2===0?0x5500:0;}
   device.queue.writeTexture({texture:textures.get(0)},hit,{bytesPerRow:W*16},[W,H]);
   device.queue.writeTexture({texture:textures.get(2)},mat,{bytesPerRow:W*8},[W,H]);
   device.queue.writeTexture({texture:textures.get(9)},base,{bytesPerRow:W*8},[W,H]);
   const f=new Float32Array(128);f.set([viewW,viewH,offset,0]);f[7]=60;f.set([0,1,0,8],40);f.set([1,.00465,1,1],44);f[48]=1;f.set([0,-6371100,0,100],56);f.set([0,0,1],72);f.set([1,0,0],76);f.set([0,1,0],80);f[89]=6371000;f[119]=-1;
   const raw={};
   for(const enabled of [false,true]){
    f[46]=enabled?1:0;device.queue.writeBuffer(uniform,0,f);device.queue.writeTexture({texture:textures.get(5)},poison,{bytesPerRow:W*8},[W,H]);
    const encoder=device.createCommandEncoder();owner.encode(encoder,{sceneGroup:scene,targetGroup:targets,width:viewW,height:viewH});
    const read=own(device.createBuffer({size:W*H*8,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));encoder.copyTextureToBuffer({texture:textures.get(5)},{buffer:read,bytesPerRow:W*8},[W,H]);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
    try{raw[String(enabled)]=Buffer.from(read.getMappedRange().slice(0));}finally{read.unmap();}await save(enabled?'enabled.bin':'disabled.bin',raw[String(enabled)]);await save(enabled?'enabled-frame.bin':'disabled-frame.bin',f);
   }
   let late=0,untouched=0,changed=0;
   for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=y*W+x,active=x>=offset&&x<offset+viewW&&y<viewH&&i%2===0;
    for(let c=0;c<4;c++){
     const off=raw.false.readUInt16LE(i*8+c*2),on=raw.true.readUInt16LE(i*8+c*2);
     if(!active){assert.equal(off,0x7e00);assert.equal(on,0x7e00);continue;}
     assert.equal(off,base[i*4+c]);assert.ok(Number.isFinite(decodeHalf(on)));if(c===3)assert.equal(on,base[i*4+c]);
    }
    if(active){late++;if(!raw.false.subarray(i*8,i*8+6).equals(raw.true.subarray(i*8,i*8+6)))changed++;}else untouched++;
   }
   assert.ok(late>0&&changed===late&&untouched>0);assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
   result={executionPassed:true,adapter:adapter.info.description,width:W,height:H,viewWidth:viewW,viewHeight:viewH,eyeOffset:offset,late,untouched,changed,compileMs,errors,ordinaryAccepted:false,performanceAccepted:false};
  }catch(e){failure=e;}
  const cleanup=[];try{await device.queue.onSubmittedWorkDone();}catch(e){cleanup.push(String(e));}
  if(scoped)try{const e=await device.popErrorScope();if(e)cleanup.push(String(e.message));}catch(e){cleanup.push(String(e));}
  owner?.dispose();for(const r of owned)r.destroy();closing=true;device.destroy();await device.lost;device.removeEventListener('uncapturederror',onError);
  await save('errors.json',JSON.stringify({errors,failure:failure?String(failure.stack):null,cleanup},null,2));
  if(failure||cleanup.length)throw new AggregateError([failure,...cleanup].filter(Boolean),'Late atmosphere GPU failed');assert.deepEqual(errors,[]);return result;
 });
 await save('report.json',JSON.stringify({...report,pins},null,2));return report;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)run(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
