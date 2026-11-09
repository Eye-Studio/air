import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createWebGPULocalFog} from '../rhi/webgpu-local-fog.mjs';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
import {createLocalFogVolume,localFogTransmittance} from '../engine/world/local-fog-volume.mjs';
import {fogScatterReference} from '../tests/helpers/local-fog-scatter-reference.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const xyz=a=>({x:a[0],y:a[1],z:a[2]});
const median=a=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)];
const halfAt=(bytes,offset)=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getFloat16(offset,true);

/** Actual production fog owners only, not primary transport or game FPS. */
export async function run([dawn,output]){
 assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,value)=>{
  const bytes=Buffer.isBuffer(value)?value:Buffer.from(typeof value==='string'?value:JSON.stringify(value,null,2));
  await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};
 };
 for(const file of ['rhi/webgpu-local-fog.mjs','shaders/webgpu/local-fog-ray.mjs','shaders/webgpu/local-fog-volume.mjs',
  'shaders/webgpu/local-fog-compose.mjs','shaders/webgpu/local-fog-lighting.mjs','tools/local-fog-prepared-gpu.mjs',
  'engine/render/local-fog-frame.mjs','engine/world/local-fog-volume.mjs','tests/helpers/local-fog-scatter-reference.mjs'])
  await save('source-'+file.replaceAll('/','__'),await readFile(new URL('../'+file,import.meta.url)));
 const W=640,H=360,N=W*H,origin=[0,2,0],sun=[.6,.8,0];
 const cases=[{name:'inside',camera:origin},{name:'outside',camera:[0,2,-300]},
  {name:'boundary',camera:[0,2,-249]},{name:'miss',camera:[0,170,0]},
  {name:'core-zero',camera:origin,core:0},{name:'partial',camera:origin,distance:5},
  {name:'night',camera:origin,sun:false},{name:'below-horizon',camera:origin,sun:[.6,-.8,0]},
  {name:'clear',camera:origin,clear:true},{name:'source',camera:origin,source:[.03,.07,.11]},
  {name:'shadow',camera:origin,shadows:true},{name:'shadow-disabled',camera:origin,shadows:true,disabled:true}];
 await save('fixture.json',{W,H,cases,sun});
 const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
 const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  assert.ok(adapter.features.has('timestamp-query'));const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']});
  const errors=[],owned=[],owners=[],captures={},samples=[],compile=[],jobs=[];let closing=false,failure,scoped=false,pending;
  const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
  const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
  const timer=setTimeout(()=>{errors.push('Prepared fog GPU deadline');closing=true;device.destroy();},90000);
  const own=x=>(owned.push(x),x),buffer=(size,usage)=>own(device.createBuffer({size,usage}));
  const read=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
  try{
   device.pushErrorScope('validation');scoped=true;
   const color=own(device.createTexture({size:[W,H],format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC}));
   const depth=own(device.createTexture({size:[W,H],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
   const map=own(device.createTexture({size:[64,64],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}));
   const init=device.createCommandEncoder();init.beginRenderPass({colorAttachments:[],depthStencilAttachment:{view:map.createView(),depthClearValue:.4,depthLoadOp:'clear',depthStoreOp:'store'}}).end();device.queue.submit([init.finish()]);
   for(const shadows of [false,true])for(const prepared of [false,true]){
    const start=performance.now(),owner=await createWebGPULocalFog(device,{staticSunShadows:shadows,cascadedSunShadows:shadows,preparedView:prepared});owners.push(owner);
    compile.push({shadows,prepared,ms:performance.now()-start});
    await save(`shader-${shadows}-${prepared}.wgsl`,createLocalFogComposeWGSL({staticSunShadows:shadows,cascadedSunShadows:shadows,preparedView:prepared}));
   }
   const rgba=new Uint16Array(N*4),hits=new Float32Array(N*4);
   for(let i=0;i<N;i++){rgba.set([0x3800,0x3c00,0x4000,0xbc00],i*4);hits[i*4+3]=i%7===0?-1:5+(i%200);}
   await save('input-color.bin',Buffer.from(rgba.buffer));await save('input-depth.bin',Buffer.from(hits.buffer));
   const q=own(device.createQuerySet({type:'timestamp',count:2})),resolve=buffer(16,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC);
   const packet=new Float32Array(56),matrix=[.8,0,0,0,0,.8,0,0,0,0,.2,0,0,0,.5,1];packet.set(matrix);packet.set([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],16);packet.set([1,0,0,0],32);packet.set(matrix,36);packet.set([1,0,.1,.1],52);
   // Submit alternating roles without CPU image processing between timed samples.
   for(let round=0;round<4;round++)for(const c of cases)for(const prepared of (round%2?[true,false]:[false,true])){
    const id=`${round}-${c.name}-${prepared}`,owner=owners[(c.shadows?2:0)+(prepared?1:0)];
    let volume=createLocalFogVolume({center:[0,20,0],radii:[250,160,250],coreRadius:c.core??.7,visibilityMeters:c.shadows?400:40,visibilityTransmission:.01});
    if(c.clear)volume={...volume,extinction:0};
    const direction=Array.isArray(c.sun)?c.sun:sun,frame={fov:80,enableSun:c.sun===false?0:1,sunDir:xyz(direction),sunIntensity:8};
    const view={renderOrigin:xyz([0,0,0]),camPos:xyz(c.camera),camForward:xyz([0,0,1]),camRight:xyz([1,0,0]),camUp:xyz([0,1,0])};
    device.queue.writeTexture({texture:color},rgba,{bytesPerRow:W*8},[W,H]);
    const inputHits=c.distance?hits.map((v,i)=>i%4===3?c.distance:v):hits;
    device.queue.writeTexture({texture:depth},inputHits,{bytesPerRow:W*16},[W,H]);
    const receiver=packet.slice();if(c.disabled){receiver[32]=0;receiver[52]=0;}
    owner.beginFrame();const real=device.createCommandEncoder(),encoder=new Proxy(real,{get(target,key){
     if(key==='beginComputePass')return desc=>target.beginComputePass({...desc,timestampWrites:{querySet:q,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}});
     const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
    }});
    pending={owner,encoder};owner.encode({encoder,color,depth,viewport:{x:0,y:0,width:W,height:H},view,frame,volume,
     sourceRadiance:c.source??[0,0,0],sunShadow:c.shadows?{receiver,view:map.createView(),nearView:map.createView()}:undefined});
    real.resolveQuerySet(q,0,2,resolve,0);const timing=buffer(16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);real.copyBufferToBuffer(resolve,0,timing,0,16);
    const image=round===0?buffer(N*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ):null;
    if(image)real.copyTextureToBuffer({texture:color},{buffer:image,bytesPerRow:W*8},[W,H]);
    device.queue.submit([real.finish()]);jobs.push(owner.afterSubmit(encoder));pending=null;samples.push({id,c,prepared,round,timing,image,volume,frame,view});
   }
   await Promise.all(jobs);await device.queue.onSubmittedWorkDone();
   for(const sample of samples){
    const raw=await read(sample.timing),begin=raw.readBigUInt64LE(0),end=raw.readBigUInt64LE(8);assert.ok(end>=begin);
    sample.ms=Number(end-begin)/1e6;await save(sample.id+'-timing.bin',raw);
    if(sample.image){const bytes=await read(sample.image);await save(sample.id+'-color.bin',bytes);captures[`${sample.c.name}-${sample.prepared}`]=bytes;}
   }
   const differences=[];
   for(const c of cases){
    const before=captures[`${c.name}-false`],after=captures[`${c.name}-true`];let maximum=0,changed=0;
    for(let i=0;i<N;i++)for(let k=0;k<4;k++){
     const offset=i*8+k*2,a=halfAt(before,offset),b=halfAt(after,offset);assert.ok(Number.isFinite(a)&&Number.isFinite(b));
     if(k===3){assert.equal(a,-1,'Every pixel must have been written');assert.equal(a,b,'HDR metric/log-depth alpha must be unchanged');}
     maximum=Math.max(maximum,Math.abs(a-b));if(a!==b)changed++;assert.ok(Math.abs(a-b)<=.002*Math.max(1,Math.abs(a)),`${c.name} HDR parity ${a}/${b}`);
    }
    differences.push({name:c.name,maximum,changed});
    if(!c.shadows)for(const i of [0,355,Math.floor(N/2),N-1]){
     const x=i%W,y=Math.floor(i/W),scale=Math.tan(80*Math.PI/360),v=[(x+.5-W*.5)/H*scale,-(y+.5-H*.5)/H*scale,1],length=Math.hypot(...v),d=v.map(a=>a/length);
     const s=samples.find(s=>s.c.name===c.name&&s.round===0&&!s.prepared),distance=c.distance??(hits[i*4+3]>0?hits[i*4+3]:1e7);
     const t=localFogTransmittance(s.volume,c.camera,d,distance),scatter=fogScatterReference(s.volume,c.camera,d,distance,Array.isArray(c.sun)?c.sun:sun,c.sun===false?0:8);
     for(let k=0;k<3;k++){const expected=[.5,1,2][k]*t+(c.source?.[k]??0)*(1-t)+scatter[k];
      assert.ok(Math.abs(halfAt(after,i*8+k*2)-expected)<.003*Math.max(1,expected),'Independent fog oracle');}
    }
   }
   assert.notDeepEqual(captures['shadow-true'],captures['shadow-disabled-true'],'Shadow control must affect scattering');
   assert.deepEqual(captures['clear-true'],Buffer.from(rgba.buffer),'Clear medium identity');
   const timing=cases.map(c=>({name:c.name,...Object.fromEntries([false,true].map(prepared=>[prepared?'preparedMs':'baselineMs',median(samples.filter(s=>s.c.name===c.name&&s.prepared===prepared&&s.round>0).map(s=>s.ms))]))}));
   assert.equal(await device.popErrorScope(),null);scoped=false;
   const result={executionPassed:true,adapter:adapter.info.description,compile,differences,timing,
    ordinaryAccepted:false,performanceAccepted:false,scope:'Actual production fog owners, analytic/media oracle, synthetic cascaded depth maps and alternating isolated timestamps. Not real forest/astronaut image, whole-frame FPS or Mac/native acceptance.'};
   await save('measurements.json',result);return result;
  }catch(error){failure=error;throw error;}
  finally{
   if(pending)pending.owner.discard(pending.encoder);
   await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));
   if(scoped){const e=await device.popErrorScope();if(e)errors.push(e.message);}
   for(const owner of owners)await owner.dispose().catch(e=>errors.push(String(e)));
   for(const resource of owned.reverse())resource.destroy();closing=true;device.destroy();await lost;clearTimeout(timer);device.removeEventListener('uncapturederror',listener);
   await save('errors.json',errors);if(!failure)assert.deepEqual(errors,[]);
  }
 });
 await save('report.json',report);await writeFile(join(output,'index.json'),JSON.stringify({pins},null,2),{flag:'wx'});return report;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
 run(process.argv.slice(2)).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e);process.exitCode=1;});
