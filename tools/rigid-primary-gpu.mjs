import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {createRigidPrimaryPass} from '../rhi/rigid-primary-pass.mjs';
import {createRigidPrimaryWGSL,createRigidPrimaryHitDecodeWGSL} from '../shaders/webgpu/rigid-primary.mjs';
import {decodeRasterPrimaryPixel} from '../engine/render/raster-primary-material.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const materialA={roughness:.9,reflectivity:.04,emission:0},materialB={roughness:.25,reflectivity:.8,emission:3};
const quad=(z,r)=>({positions:[-r,-r,z,r,-r,z,r,r,z,-r,r,z],normals:[0,0,-1,0,0,-1,0,0,-1,0,0,-1],uvs:[0,0,1,0,1,1,0,1],indices:[0,2,1,0,3,2]});
const xyz=a=>({x:a[0],y:a[1],z:a[2]});
const linear=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;

/** Executes new unlit producer and its explicit Hit decoder, not game transport. */
export async function run([dawn,output,materialMode='static']){
 assert.ok(['static','planet'].includes(materialMode),'Explicit primary material mode');
 const planetMaterial=materialMode==='planet',flags=planetMaterial?129:128,albedoScale=planetMaterial?.68:1;
 assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,data)=>{
  const bytes=Buffer.isBuffer(data)?data:Buffer.from(typeof data==='string'?data:JSON.stringify(data,null,2));
  await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};
 };
 for(const path of ['rhi/rigid-primary-pass.mjs','rhi/rigid-pro-pass.mjs','shaders/webgpu/rigid-primary.mjs',
  'shaders/webgpu/rigid-pro-surface.mjs','engine/render/raster-primary-material.mjs','tools/rigid-primary-gpu.mjs'])
  await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
 const scope={window:{}};vm.runInNewContext(await readFile(new URL('../engine/character/math.js',import.meta.url),'utf8'),scope);
 const W=97,H=65,N=W*H,viewport={x:7,y:3,width:81,height:57},frame=new Float32Array(104),fov=80;
 scope.window.EngineCharacterMath.mat4ViewProjRayMatch(frame,xyz([1,0,0]),xyz([0,1,0]),xyz([0,0,1]),fov,viewport.width/viewport.height,1,.1,100);
 frame.set(identity,16);frame.set(identity,32);frame.set(frame.slice(0,16),64);frame.set(identity,80);
 const atlas=new Uint8Array([255,128,0,255,0,255,128,255,128,0,255,255,255,255,255,255]);
 const controls=[{name:'far',order:['far']},{name:'near',order:['far','near']},
  {name:'reverse',order:['near','far']},{name:'world-occlusion',order:['far','near'],occlusion:true},
  {name:'lights-do-not-shade',order:['far','near'],lights:true}];
 const canonical=await loadRayTransport('glass'),header=canonical.ray.createRayHeaderWGSL(32,true);
 const hitStruct=header.match(/struct Hit\s*\{[\s\S]*?\};/);assert.ok(hitStruct);
 const decode=hitStruct[0]+createRigidPrimaryHitDecodeWGSL()+`
@group(0) @binding(0) var hit0:texture_2d<f32>;
@group(0) @binding(1) var hit1:texture_2d<f32>;
@group(0) @binding(2) var hit2:texture_2d<f32>;
@group(0) @binding(3) var<storage,read_write> result:array<vec4f>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) gid:vec3u){
 let size=textureDimensions(hit0);if(any(gid.xy>=size)){return;}
 let p=vec2i(gid.xy);let i=(gid.y*size.x+gid.x)*3u;let a=textureLoad(hit0,p,0);let b=textureLoad(hit1,p,0);let c=textureLoad(hit2,p,0);
 if(!isStaticRasterPrimary(c.z)){result[i]=vec4f(-1.0);result[i+1u]=vec4f(-1.0);result[i+2u]=vec4f(-1.0);return;}
 let h=decodeStaticRasterPrimary(a,b,c);
 result[i]=vec4f(h.color,h.reflectivity);result[i+1u]=vec4f(h.normal,h.t);result[i+2u]=vec4f(h.roughness,h.emission,h.sphereId,1.0+h.isGravityBody);
}`;
 await save('material.wgsl',createRigidPrimaryWGSL({planetMaterial}));await save('decode.wgsl',decode);
 await save('fixture.json',{W,H,viewport,frame:Array.from(frame),controls,materialA,materialB,atlas:Array.from(atlas),fov});
 const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
 const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice(),owned=[],errors=[],records=[],captured={};let owner,closing=false,scoped=false,failure;
  const own=x=>(owned.push(x),x),listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
  const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
  const timer=setTimeout(()=>{errors.push('Rigid primary GPU deadline');closing=true;device.destroy();},30000);
  const read=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
  try{
   device.pushErrorScope('validation');scoped=true;const start=performance.now();owner=await createRigidPrimaryPass(device,{planetMaterial});
   const module=device.createShaderModule({code:decode});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
   const decodeLayout=device.createBindGroupLayout({entries:[0,1,2].map(binding=>({binding,visibility:4,texture:{sampleType:binding===0?'unfilterable-float':'float'}})).concat({binding:3,visibility:4,buffer:{type:'storage'}})});
   const decoder=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[decodeLayout]}),compute:{module,entryPoint:'main'}}),compileMs=performance.now()-start;
   const texture=(format,usage,size=[W,H])=>own(device.createTexture({size,format,usage}));
   const usage=GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC;
   const h0=texture('rgba32float',usage),h1=texture('rgba16float',usage),h2=texture('rgba16float',usage),world=texture('rgba32float',usage);
   const depth=texture('depth32float',GPUTextureUsage.RENDER_ATTACHMENT),map=texture('rgba8unorm-srgb',GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST,[2,2]);
   device.queue.writeTexture({texture:map},atlas,{bytesPerRow:8},[2,2]);const sampler=device.createSampler({minFilter:'nearest',magFilter:'nearest'});
   const meshes={far:owner.upload(quad(4,6),map.createView(),sampler),near:owner.upload(quad(2,3),map.createView(),sampler)};
   const buffer=(size,usage)=>own(device.createBuffer({size,usage}));
   const decoded=buffer(N*48,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
   const group=device.createBindGroup({layout:decodeLayout,entries:[h0,h1,h2].map((t,binding)=>({binding,resource:t.createView()})).concat({binding:3,resource:{buffer:decoded}})});
   const baselineHit=new Float32Array(N*4),baselineColor=new Uint16Array(N*4),baselineMaterial=new Uint16Array(N*4);
   for(let i=0;i<N;i++){baselineHit[i*4+3]=-1;baselineColor.set([0x3000,0x3400,0x3800,0x3a00],i*4);baselineMaterial.set([0,0,0,0xbc00],i*4);}
   for(const c of controls){
    device.queue.writeTexture({texture:h0},baselineHit,{bytesPerRow:W*16},[W,H]);device.queue.writeTexture({texture:h1},baselineColor,{bytesPerRow:W*8},[W,H]);device.queue.writeTexture({texture:h2},baselineMaterial,{bytesPerRow:W*8},[W,H]);
    const w=baselineHit.slice();if(c.occlusion)for(let y=0;y<H;y++)for(let x=44;x<54;x++)w[(y*W+x)*4+3]=1;
    device.queue.writeTexture({texture:world},w,{bytesPerRow:W*16},[W,H]);await save(c.name+'-world.bin',Buffer.from(w.buffer));
    device.queue.writeBuffer(decoded,0,new Uint32Array(N*12).fill(0x7fc0a111));owner.beginFrame();const encoder=device.createCommandEncoder();
    const f=frame.slice();if(c.lights){f.set([500,200,100],52);f.set([10000,20000,30000],56);f.set([4000,5000,6000],60);}
    for(const [i,name]of c.order.entries())owner.encode(encoder,meshes[name],{frame:f,viewport,albedoView:h1.createView(),hitView:h0.createView(),materialView:h2.createView(),
     sceneHitView:world.createView(),depthView:depth.createView(),clearDepth:i===0,primaryMaterial:name==='near'?materialB:materialA});
    const pass=encoder.beginComputePass();pass.setPipeline(decoder);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(W/8),Math.ceil(H/8));pass.end();
    const readback=buffer(N*48,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);encoder.copyBufferToBuffer(decoded,0,readback,0,N*48);
    const mrt=[h0,h1,h2].map((texture,i)=>{
     const stride=i===0?16:8,bytesPerRow=Math.ceil(W*stride/256)*256,readback=buffer(bytesPerRow*H,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
     encoder.copyTextureToBuffer({texture},{buffer:readback,bytesPerRow},[W,H]);return {readback,bytesPerRow,stride};
    });
    device.queue.submit([encoder.finish()]);
    const bytes=await read(readback);await save(c.name+'-decoded.bin',bytes);captured[c.name]=bytes;let surfaces=0,maxDistanceError=0;
    const raw=[];for(const [i,target]of mrt.entries()){
     const padded=await read(target.readback),tight=Buffer.concat(Array.from({length:H},(_,y)=>padded.subarray(y*target.bytesPerRow,y*target.bytesPerRow+W*target.stride)));
     raw.push(tight);await save(c.name+'-hit'+i+'.bin',tight);
    }
    const bases=[Buffer.from(baselineHit.buffer),Buffer.from(baselineColor.buffer),Buffer.from(baselineMaterial.buffer)];
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
     const i=y*W+x,offset=i*48,inside=x>=7&&x<88&&y>=3&&y<60&&!(c.occlusion&&x>=44&&x<54);
     if(!inside){
      for(let k=0;k<12;k++)assert.equal(bytes.readFloatLE(offset+k*4),-1);
      for(let k=0;k<3;k++){const stride=k===0?16:8;assert.deepEqual(raw[k].subarray(i*stride,(i+1)*stride),bases[k].subarray(i*stride,(i+1)*stride),'Occluded/outside MRT unchanged');}
      continue;
     }
     const z=c.name==='far'?4:2,dx=(x-7+.5-.5*81)/57*Math.tan(fov*Math.PI/360),dy=-(y-3+.5-.5*57)/57*Math.tan(fov*Math.PI/360),expectedDistance=z*Math.hypot(dx,dy,1);
     const color=[0,1,2].map(k=>bytes.readFloatLE(offset+k*4)),normal=[0,1,2].map(k=>bytes.readFloatLE(offset+16+k*4)),distance=bytes.readFloatLE(offset+28);
     const material=c.name==='far'?materialA:materialB,actual={roughness:bytes.readFloatLE(offset+32),emission:bytes.readFloatLE(offset+36),reflectivity:bytes.readFloatLE(offset+12)};
     const half=(target,channel)=>new DataView(raw[target].buffer,raw[target].byteOffset,raw[target].byteLength).getFloat16(i*8+channel*2,true);
     for(let k=0;k<3;k++){assert.equal(color[k],half(1,k));assert.equal(normal[k],raw[0].readFloatLE(i*16+k*4));}
     assert.equal(distance,raw[0].readFloatLE(i*16+12));assert.equal(actual.roughness,half(2,0));assert.equal(actual.emission,half(2,1));assert.equal(actual.reflectivity,half(1,3));
     assert.equal(half(2,2),flags);assert.equal(half(2,3),-1);
     decodeRasterPrimaryPixel([...normal,distance],[...color,actual.reflectivity],[actual.roughness,actual.emission,flags,-1]);
     // Exactly half-texel nearest ties may round to either adjacent texel.
     // Only the central UV row/column have this ambiguity; all others are exact.
     const xs=dx===0?[0,1]:[dx>0?1:0],ys=dy===0?[0,1]:[dy>0?1:0];
     assert.ok(ys.some(v=>xs.some(u=>color.every((value,k)=>Math.abs(value-linear(atlas[(v*2+u)*4+k]/255)*albedoScale)<.001))),`sRGB atlas/UV at ${x},${y}: ${color}`);
     assert.ok(Math.abs(distance-expectedDistance)<.00005,'Metric depth must match actual perspective ray');maxDistanceError=Math.max(maxDistanceError,Math.abs(distance-expectedDistance));
     assert.deepEqual(normal,[0,0,-1]);assert.ok(Math.abs(actual.roughness-material.roughness)<.001);assert.ok(Math.abs(actual.reflectivity-material.reflectivity)<.001);assert.equal(actual.emission,material.emission);
     assert.equal(bytes.readFloatLE(offset+40),-1);assert.equal(bytes.readFloatLE(offset+44),planetMaterial?2:1);surfaces++;
    }
    records.push({name:c.name,surfaces,maxDistanceError});
   }
   assert.deepEqual(captured.near,captured.reverse,'Nearest geometry is independent of draw order');
   assert.deepEqual(captured.near,captured['lights-do-not-shade'],'Primary material cannot depend on illumination');
   assert.equal(await device.popErrorScope(),null);scoped=false;
   return {executionPassed:true,materialMode,adapter:adapter.info.description,compileMs,records,ordinaryAccepted:false,performanceAccepted:false,
    scope:'Actual static unlit primary MRT owner and explicit Hit decoder, nearest ray occlusion, sRGB UV/material/metric probes and odd viewport controls. Not production transport/secondary visibility/native integration or game FPS.'};
  }catch(error){failure=error;throw error;}
  finally{
   await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));if(scoped){const e=await device.popErrorScope();if(e)errors.push(e.message);}
   owner?.dispose();for(const resource of owned.reverse())resource.destroy();closing=true;device.destroy();await lost;clearTimeout(timer);device.removeEventListener('uncapturederror',listener);
   await save('errors.json',errors);if(!failure)assert.deepEqual(errors,[]);
  }
 });
 await save('report.json',report);await writeFile(join(output,'index.json'),JSON.stringify({pins},null,2),{flag:'wx'});return report;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
 run(process.argv.slice(2)).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e);process.exitCode=1;});
