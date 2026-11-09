import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createWebGPULocalFog} from '../rhi/webgpu-local-fog.mjs';
import {createLocalFogVolume,localFogTransmittance} from '../engine/world/local-fog-volume.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn,output]){
 assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,data)=>{
  const bytes=typeof data==='string'?Buffer.from(data):Buffer.from(data);
  await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
 };
 for(const file of ['rhi/webgpu-local-fog.mjs','engine/render/local-fog-frame.mjs','shaders/webgpu/local-fog-compose.mjs',
  'shaders/webgpu/local-fog-lighting.mjs','shaders/webgpu/local-fog-volume.mjs','engine/world/local-fog-volume.mjs','tools/forest-night-fog-gpu.mjs'])
  await save('source-'+file.replaceAll('/','__'),await readFile(new URL('../'+file,import.meta.url)));
 const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
 const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({forceFallbackAdapter:false});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice(),owned=[],errors=[],results=[];
  let fog,scoped=false,closing=false,pending=null,failure;
  const onError=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',onError);
  const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
  const deadline=setTimeout(()=>{errors.push('Night fog GPU deadline');closing=true;device.destroy();},30000);
  const own=x=>(owned.push(x),x),W=8,H=8;
  try{
   device.pushErrorScope('validation');scoped=true;fog=await createWebGPULocalFog(device);
   const color=own(device.createTexture({size:[W,H],format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC}));
   const depth=own(device.createTexture({size:[W,H],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
   const stars=new Uint16Array(W*H*4),hits=new Float32Array(W*H*4);
   for(let i=0;i<W*H;i++){stars.set([0x5000,0x5000,0x5000,0xbc00],i*4);hits[i*4+3]=-1;}
   device.queue.writeTexture({texture:depth},hits,{bytesPerRow:W*16},[W,H]);
   const read=own(device.createBuffer({size:256*H,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
   const viewport={x:0,y:0,width:W,height:H},view={renderOrigin:{x:0,y:0,z:0},camPos:{x:0,y:2,z:0},
    camForward:{x:0,y:1,z:0},camRight:{x:1,y:0,z:0},camUp:{x:0,y:0,z:-1}};
   for(const control of [{name:'old-thin',height:40,sun:0},{name:'thick-night',height:160,sun:0},
    {name:'thick-sun-below-horizon',height:160,sun:1},{name:'clear-night',height:160,sun:0,clear:true}]){
    let volume=createLocalFogVolume({center:[0,20,0],radii:[250,control.height,250],coreRadius:.7,visibilityMeters:40,visibilityTransmission:.01});
    if(control.clear)volume={...volume,extinction:0};
    const frame={fov:1,enableSun:control.sun,sunDir:{x:0,y:-1,z:0},sunIntensity:36};
    device.queue.writeTexture({texture:color},stars,{bytesPerRow:W*8},[W,H]);
    fog.beginFrame();const encoder=device.createCommandEncoder();pending=encoder;
    fog.encode({encoder,color,depth,viewport,view,frame,volume,sourceRadiance:[0,0,0]});
    encoder.copyTextureToBuffer({texture:color},{buffer:read,bytesPerRow:256},[W,H]);device.queue.submit([encoder.finish()]);
    await fog.afterSubmit(encoder);pending=null;await read.mapAsync(GPUMapMode.READ);
    const padded=Buffer.from(read.getMappedRange().slice(0));read.unmap();
    const bytes=Buffer.concat(Array.from({length:H},(_,y)=>padded.subarray(y*256,y*256+W*8)));await save(control.name+'.bin',bytes);
    let maximum=0,maxError=0;
    const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),scale=Math.tan(Math.PI/360);
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
     const uv=[(x+.5-W*.5)/H,-(y+.5-H*.5)/H],raw=[uv[0]*scale,1,-uv[1]*scale],len=Math.hypot(...raw),direction=raw.map(v=>v/len);
     const expected=32*localFogTransmittance(volume,[0,2,0],direction,1e7);
     for(let c=0;c<3;c++){const value=data.getFloat16((y*W+x)*8+c*2,true);assert.ok(Number.isFinite(value));
      maximum=Math.max(maximum,value);maxError=Math.max(maxError,Math.abs(value-expected));assert.ok(Math.abs(value-expected)<1e-7+expected*.002);}
     assert.equal(data.getFloat16((y*W+x)*8+6,true),-1);
    }
    results.push({...control,maximum,maxError});await save(control.name+'.json',JSON.stringify({control,frame,view,volume}));
   }
   assert.ok(results[0].maximum>.05);assert.ok(results[1].maximum<1e-6);
   assert.equal(results[1].maximum,results[2].maximum);assert.equal(results[3].maximum,32);
   assert.equal(await device.popErrorScope(),null);scoped=false;
  }catch(error){failure=error;}
  if(pending)fog?.discard(pending);
  await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));
  if(scoped){const e=await device.popErrorScope();if(e)errors.push(e.message);}
  await fog?.dispose();for(const resource of owned)resource.destroy();closing=true;device.destroy();await lost;
  clearTimeout(deadline);device.removeEventListener('uncapturederror',onError);
  if(failure)throw failure;assert.deepEqual(errors,[]);
  return {passed:true,results,errors,ordinaryAccepted:false,performanceAccepted:false,
   scope:'Actual fog owner attenuates synthetic HDR32 stars looking upward. Not full browser image, exposure or FPS acceptance.'};
 });
 await save('report.json',JSON.stringify(report,null,2));await writeFile(join(output,'index.json'),JSON.stringify({pins},null,2),{flag:'wx'});return report;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
 run(process.argv.slice(2)).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e);process.exitCode=1;});
