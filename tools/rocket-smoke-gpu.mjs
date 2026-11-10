import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PNG} from 'pngjs';
import {createRocketPlumePass} from '../rhi/rocket-plume-pass.mjs';
import {createRocketPlumeWGSL} from '../shaders/webgpu/rocket-plume.mjs';
import {createRocketPlumeKernel} from '../engine/effects/rocket-plume-kernel.mjs';
import init,{RocketPlumeState} from '../assets/physics/rocket-flight/rocket-flight.js';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {decodeHalf} from './helpers/half-float.mjs';
const [dawn,destination]=process.argv.slice(2),out=resolve(destination),W=128,H=128;
await mkdir(out,{recursive:true});await init({module_or_path:await readFile(new URL('../assets/physics/rocket-flight/rocket-flight_bg.wasm',import.meta.url))});
await writeFile(join(out,'executed.wgsl'),createRocketPlumeWGSL({litSmoke:true}));
const R=6371000,origin=[0,R+2.5,-10],s=new Float64Array(20);s[0]=1;s[2]=R+25;s[8]=1;s[11]=100;s[13]=1;s[14]=1;
const attitude={forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}};
const kernel=createRocketPlumeKernel(RocketPlumeState,{nozzles:[[0,-22.5,0]],nominalThrustN:100,persistentSmoke:true});
kernel.advance(.1,{snapshot:s,attitude,groundRadius:R});
const smoke=kernel.particles([0,0,0]).filter(p=>p.kind==='smoke'),lights=kernel.lights([0,0,0],R);
const night={enableSun:1,sunIntensity:36,sunDir:{x:0,y:-1,z:0}};
const cases=[{name:'night-burning',particles:kernel.shadeParticles(smoke,lights,origin,R,night)},
 {name:'night-cutoff',particles:kernel.shadeParticles(smoke,[],origin,R,night)},
 {name:'day-cutoff',particles:kernel.shadeParticles(smoke,[],origin,R,{...night,sunDir:{x:0,y:1,z:0}})}];
const cloud={...smoke[0],position:[0,R+2000,0],radius:2,opacity:.9};
const angle=-Math.PI/180,dawnFrame={enableSun:1,sunIntensity:36,
 sunDir:{x:Math.cos(angle),y:Math.sin(angle),z:0},enableAtmosphere:1,atmosphereDensity:1,atmosphereThickness:1};
const cloudEye=[0,R+2000,-10];
cases.push({name:'dawn-unattenuated',particles:kernel.shadeParticles([cloud],[],cloudEye,R,{...dawnFrame,enableAtmosphere:0})},
 {name:'dawn-air',particles:kernel.shadeParticles([cloud],[],cloudEye,R,dawnFrame)});
kernel.dispose();await writeFile(join(out,'particles.json'),JSON.stringify(cases,null,2));
const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
 const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
 const device=await adapter.requestDevice(),owned=[],errors=[];let pass;
 const error=e=>errors.push(e.error.message);device.addEventListener('uncapturederror',error);
 try{
  device.pushErrorScope('validation');const start=performance.now();
  pass=await createRocketPlumePass(device,{litSmoke:true});const compileMs=performance.now()-start;
  const color=device.createTexture({size:[W,H],format:'rgba16float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});owned.push(color);
  const depth=device.createTexture({size:[W,H],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT});owned.push(depth);
  const read=device.createBuffer({size:W*H*8,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});owned.push(read);
  const vp=new Float32Array([.3,0,0,0,0,.3,0,0,0,0,.01,0,0,0,0,1]);const records=[];
  for(const c of cases){
   pass.beginFrame();const encoder=device.createCommandEncoder();
   const clear=encoder.beginRenderPass({colorAttachments:[{view:color.createView(),loadOp:'clear',storeOp:'store',clearValue:{r:.08,g:.08,b:.08,a:1}}],
    depthStencilAttachment:{view:depth.createView(),depthLoadOp:'clear',depthStoreOp:'store',depthClearValue:1}});clear.end();
   pass.encode(encoder,{colorView:color.createView(),depthView:depth.createView(),viewProjection:vp,
    cameraRight:[1,0,0],cameraUp:[0,1,0],particles:c.particles});
   encoder.copyTextureToBuffer({texture:color},{buffer:read,bytesPerRow:W*8},{width:W,height:H});device.queue.submit([encoder.finish()]);
   await read.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();
   const png=new PNG({width:W,height:H}),center=[];
   for(let i=0;i<W*H;i++)for(let k=0;k<4;k++){
    const value=decodeHalf(bytes.readUInt16LE(i*8+k*2));assert.ok(Number.isFinite(value));
    if(k<3)png.data[i*4+k]=Math.round(255*Math.pow(Math.max(0,value)/(1+Math.max(0,value)),1/2.2));else png.data[i*4+k]=255;
    if(i===64*W+64)center.push(value);
   }
   await writeFile(join(out,c.name+'.bin'),bytes);await writeFile(join(out,c.name+'.png'),PNG.sync.write(png));records.push({name:c.name,center});
  }
  assert.ok(records[0].center[0]>records[1].center[0]+.01);assert.ok(records[0].center[0]>records[0].center[2]);
  assert.ok(records[1].center[0]<.04);assert.equal(records[1].center[0],records[1].center[2]);
  assert.ok(records[2].center[0]>records[1].center[0]+.01);
  assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
  return {scope:'Actual shared-WASM smoke colors and production plume draw; isolated128x128, not game/FPS/volumetric-shadow acceptance',compileMs,records,errors};
 }finally{await device.queue.onSubmittedWorkDone();pass?.dispose();for(const r of owned)r.destroy();device.destroy();await device.lost;device.removeEventListener('uncapturederror',error);}
});
await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
