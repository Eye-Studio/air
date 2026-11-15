import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {buildViewLodRayFixture} from './helpers/view-lod-ray-fixture.mjs';
import {createRebasedStaticSurface} from '../rhi/rebased-static-surface.mjs';
import {createRigidPrimaryWGSL} from '../shaders/webgpu/rigid-primary.mjs';
import {RAY_ALIGNED_TRIANGLE_CANDIDATE} from './helpers/ray-aligned-triangle-candidate.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

export async function rasterFrame(f){
  const scope={window:{}};vm.runInNewContext(await readFile(new URL('../engine/character/math.js',import.meta.url),'utf8'),scope);
  const v=f.metadata.view,xyz=a=>({x:a[0],y:a[1],z:a[2]}),frame=new Float32Array(104);
  scope.window.EngineCharacterMath.mat4ViewProjRayMatch(frame,xyz(v.right),xyz(v.up),xyz(v.forward),v.fov,v.width/v.height,1,.1,10000);
  const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];frame.set(identity,16);frame.set(identity,32);
  frame.set(f.tile.frame.anchor.map((value,k)=>value-f.input[k]),28);frame.set(frame.slice(16,32),32);
  frame.set(frame.slice(0,16),64);frame.set(frame.slice(16,32),80);return frame;
}
export function checkViewLodRaster(f,bytes,shift){
  const {width,height}=f.metadata.view,stride=Math.ceil(width*16/256)*256;assert.equal(bytes.length,stride*height);
  let hits=0,misses=0,maxError=0,minError=Infinity,addedCoverage=0,removedCoverage=0,baselineHits=0;
  for(let i=0;i<f.count;i++){
    const r=f.metadata.references[i],offset=Math.floor(r.py)*stride+Math.floor(r.px)*16+12,t=bytes.readFloatLE(offset);
    assert.ok(Number.isFinite(t));
    if(r.t<=0){if(!shift)assert.equal(t,-1,'Unexpected raster coverage');if(t>0)addedCoverage++;misses++;continue;}
    baselineHits++;
    if(shift&&t<=0){removedCoverage++;continue;}
    assert.ok(t>0,'Missing raster coverage');hits++;const error=Math.abs(t-f.input[i*12+8]);
    maxError=Math.max(maxError,error);minError=Math.min(minError,error);
  }
  return {hits,misses,addedCoverage,removedCoverage,maxError,minError,
    gatePassed:shift?hits>=Math.ceil(baselineHits*.9)&&minError>.5:maxError<.002,ordinaryAccepted:false};
}
async function run(dawn,out){
  await mkdir(out);const f=await buildViewLodRayFixture(),frame=await rasterFrame(f),v=f.metadata.view;
  const save=(n,data)=>writeFile(join(out,n),typeof data==='string'||ArrayBuffer.isView(data)?data:JSON.stringify(data,null,2),{flag:'wx'});
  await save('frame.bin',frame);await save('rays.bin',f.input);await save('metadata.json',f.metadata);
  await save('raster.wgsl',createRigidPrimaryWGSL({planetMaterial:true,rayPlaneDepth:true}));
  for(const k of ['positions','normals','uvs','indices'])await save(k+'.bin',f.tile.mesh[k]);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);let report;const errors=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[];let surface,closing=false,pending=null;
    const lost=device.lost.then(info=>{if(!closing)errors.push(info.message);});device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const own=x=>(owned.push(x),x);device.pushErrorScope('validation');
    try{
      const map=own(device.createTexture({size:[1,1],format:'rgba8unorm-srgb',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
      device.queue.writeTexture({texture:map},new Uint8Array([128,128,128,255]),{bytesPerRow:4},[1,1]);
      surface=await createRebasedStaticSurface(device,{geometry:{meshes:[{...f.tile.mesh,materialIndex:0}],...f.tile.frame,queryOrigin:f.tile.frame.anchor},
        materials:[{colorView:map.createView(),sampler:device.createSampler()}],triangleSource:RAY_ALIGNED_TRIANGLE_CANDIDATE,
        planetMaterial:true,rayPlaneDepth:true,maxRays:1,maxBatches:1});
      const usage=GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST;
      const texture=format=>own(device.createTexture({size:[v.width,v.height],format,usage}));
      const hit=texture('rgba32float'),world=texture('rgba32float'),albedo=texture('rgba16float'),material=texture('rgba16float');
      const depth=own(device.createTexture({size:[v.width,v.height],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT}));
      const baseline=new Float32Array(v.width*v.height*4);for(let i=0;i<v.width*v.height;i++)baseline[i*4+3]=-1;
      device.queue.writeTexture({texture:world},baseline,{bytesPerRow:v.width*16},[v.width,v.height]);
      const stride=Math.ceil(v.width*16/256)*256,records=[];
      for(const shift of [0,1]){
        device.queue.writeTexture({texture:hit},baseline,{bytesPerRow:v.width*16},[v.width,v.height]);
        const words=frame.slice();for(let k=0;k<3;k++)words[28+k]+=shift*f.tile.frame.axes[1][k];
        const rb=own(device.createBuffer({size:stride*v.height,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
        surface.beginFrame();const encoder=device.createCommandEncoder();pending=encoder;
        surface.encodeRaster(encoder,0,{frame:words,viewport:{x:0,y:0,width:v.width,height:v.height},clearDepth:true,
          hitView:hit.createView(),albedoView:albedo.createView(),materialView:material.createView(),sceneHitView:world.createView(),depthView:depth.createView(),
          primaryMaterial:{roughness:.8,reflectivity:.04,emission:0}});
        encoder.copyTextureToBuffer({texture:hit},{buffer:rb,bytesPerRow:stride},[v.width,v.height]);
        device.queue.submit([encoder.finish()]);surface.afterSubmit(encoder);pending=null;
        await rb.mapAsync(GPUMapMode.READ);let bytes;try{bytes=Buffer.from(rb.getMappedRange().slice(0));}finally{rb.unmap();}
        await save('shift-'+shift+'.bin',bytes);records.push(checkViewLodRaster(f,bytes,shift));
      }
      report={records,adapter:adapter.info.description,errors,accepted:records.every(r=>r.gatePassed),ordinaryAccepted:false};
    }finally{
      const error=await device.popErrorScope();if(error)errors.push(error.message);
      if(pending)surface?.discard(pending);await device.queue.onSubmittedWorkDone();await surface?.dispose();
      for(const r of owned.reverse())r.destroy();closing=true;device.destroy();await lost;
    }
  });
  await save('report.json',report);assert.deepEqual(errors,[]);assert.equal(report.accepted,true);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const[dawn,destination,child]=process.argv.slice(2);assert.ok(dawn&&destination);
  if(child==='child')await run(resolve(dawn),resolve(destination));
  else{const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
      {deadlineMs:90000,onOutput:(name,data)=>logs[name].push(data)});
    for(const[n,parts]of Object.entries(logs))await writeFile(join(out,n+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}
