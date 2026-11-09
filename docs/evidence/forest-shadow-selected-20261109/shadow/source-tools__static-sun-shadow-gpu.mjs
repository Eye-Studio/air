import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {gzipSync} from 'node:zlib';
import {PNG} from 'pngjs';
import {createForestScene} from '../engine/game/forest-scene.mjs';
import {createStaticSunShadowFrame} from '../engine/render/static-sun-shadow-frame.mjs';
import {packStaticSunShadowReceiver} from '../engine/render/static-sun-shadow-receiver.mjs';
import {createStaticSunShadowPass} from '../rhi/static-sun-shadow-pass.mjs';
import {createRigidProPass} from '../rhi/rigid-pro-pass.mjs';
import {createWebGPULocalFog} from '../rhi/webgpu-local-fog.mjs';
import {createStaticSunShadowReceiverWGSL,staticSunShadowReceiverEntries} from '../shaders/webgpu/static-sun-shadow.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {createStaticWorldLayer} from '../engine/render/static-world-layer.mjs';
import {decodeHalf} from './helpers/half-float.mjs';

const W=128,N=W*W;
const source=createStaticSunShadowReceiverWGSL(0)+`
@group(1) @binding(0) var<storage,read> positions:array<vec4f>;
@group(1) @binding(1) var<storage,read_write> visibility:array<f32>;
@compute @workgroup_size(64) fn probe(@builtin(global_invocation_id) id:vec3u){
 if(id.x<arrayLength(&positions)){visibility[id.x]=staticSunVisibility(positions[id.x].xyz);}
}`;
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
function occluded(mesh,origin,direction){
 const p=mesh.positions,ix=mesh.indices;
 for(let i=0;i<ix.length;i+=3){
  const a=Array.from(p.subarray(ix[i]*3,ix[i]*3+3)),b=Array.from(p.subarray(ix[i+1]*3,ix[i+1]*3+3)),c=Array.from(p.subarray(ix[i+2]*3,ix[i+2]*3+3));
  const e1=sub(b,a),e2=sub(c,a),h=cross(direction,e2),det=dot(e1,h);
  if(Math.abs(det)<1e-10)continue;
  const s=sub(origin,a),u=dot(s,h)/det;if(u<0||u>1)continue;
  const q=cross(s,e1),v=dot(direction,q)/det;if(v<0||u+v>1)continue;
  if(dot(e2,q)/det>.1)return true;
 }
 return false;
}
export async function run([dawn,output]){
 assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,value)=>{const bytes=typeof value==='string'?Buffer.from(value):Buffer.from(value.buffer??value,value.byteOffset??0,value.byteLength??value.length);
  await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};};
 const scope={window:{}};
 for(const name of ['engine/world.js','engine/scene.js','engine/terrain/runtime-patch.js','engine/character/math.js'])vm.runInNewContext(await readFile(new URL('../'+name,import.meta.url),'utf8'),scope);
 const apis=scope.window,{forest}=createForestScene({apis,bodyCenter:{x:0,y:0,z:0},bodyRadius:6371000,normalize3:apis.EngineWorld.normalize3,sceneSeed:42});
 const axes=forest.axes,anchor=forest.anchor;
 const sun=[-.35,.8,-.45].map(v=>v/Math.hypot(.35,.8,.45));
 const worldSun=axes[0].map((_,i)=>axes.reduce((s,a,k)=>s+a[i]*sun[k],0));
 const bounds={min:forest.mesh.bounds.min.map((v,i)=>Math.min(v,forest.ground.groundMesh.bounds.min[i])),max:forest.mesh.bounds.max.map((v,i)=>Math.max(v,forest.ground.groundMesh.bounds.max[i]))};
 const frame=createStaticSunShadowFrame({bounds,axes,worldSun});
 const positions=new Float32Array(N*4);
 for(let y=0;y<W;y++)for(let x=0;x<W;x++){
  const px=(x+.5-W/2)*.9,pz=(y+.5-W/2)*.9,i=(y*W+x)*4;
  positions.set([px,forest.ground.sampleHeight(px,-pz)+.04,pz,1],i);
 }
 const fixture={width:W,bounds,axes,anchor,worldSun,localSun:sun,triangles:forest.mesh.indices.length/3,scope:'Actual forest indexed geometry; receiver-grid and fog controls, not a normal browser frame/FPS/native acceptance.'};
 await save('fixture.json',JSON.stringify(fixture,null,2));await save('positions.bin',positions);await save('probe.wgsl',source);
 await save('mesh-positions.bin.gz',gzipSync(Buffer.from(forest.mesh.positions.buffer)));await save('mesh-indices.bin.gz',gzipSync(Buffer.from(forest.mesh.indices.buffer)));
 for(const name of ['tools/static-sun-shadow-gpu.mjs','rhi/static-sun-shadow-pass.mjs','rhi/rigid-pro-pass.mjs','rhi/webgpu-local-fog.mjs','shaders/webgpu/static-sun-shadow.mjs','shaders/webgpu/rigid-pro-surface.mjs','shaders/webgpu/local-fog-compose.mjs','shaders/webgpu/local-fog-lighting.mjs','engine/render/static-sun-shadow-receiver.mjs','engine/render/static-sun-shadow-frame.mjs','engine/game/forest-scene.mjs','engine/game/forest-ground.mjs'])await save('source-'+name.replaceAll('/','__'),await readFile(new URL('../'+name,import.meta.url)));
 const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
 const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({forceFallbackAdapter:false});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const timestamps=adapter.features.has('timestamp-query');
  const device=await adapter.requestDevice({requiredFeatures:timestamps?['timestamp-query']:[]}),owned=[],errors=[];let rigid,fog,shadow,encoder,pending=false,scoped=false,closing=false;
  const onError=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',onError);
  device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
  const own=x=>(owned.push(x),x),buffer=(label,size,usage)=>own(device.createBuffer({label,size,usage}));
  let result,failure;
  try{
   device.pushErrorScope('validation');scoped=true;
   const start=performance.now();rigid=await createRigidProPass(device,{staticSunShadows:true});fog=await createWebGPULocalFog(device,{staticSunShadows:true});shadow=await createStaticSunShadowPass(device);
   const compileMs=performance.now()-start;
   const white=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));device.queue.writeTexture({texture:white},new Uint8Array([255,255,255,255]),{},[1,1]);
   const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
   const ground=rigid.upload(forest.ground.groundMesh,white.createView(),sampler),trees=rigid.upload(forest.mesh,white.createView(),sampler);
   const geometry=[ground,trees].map(m=>rigid.shadowGeometry(m));
   const pointBuffer=buffer('probe-positions',positions.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);device.queue.writeBuffer(pointBuffer,0,positions);
   const outputBuffer=buffer('probe-output',N*4,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
   const shadowLayout=device.createBindGroupLayout({entries:staticSunShadowReceiverEntries(4)});
   const pointLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'read-only-storage'}},{binding:1,visibility:4,buffer:{type:'storage'}}]});
   const module=device.createShaderModule({code:source});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
   const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[shadowLayout,pointLayout]}),compute:{module,entryPoint:'probe'}});
   const points=device.createBindGroup({layout:pointLayout,entries:[{binding:0,resource:{buffer:pointBuffer}},{binding:1,resource:{buffer:outputBuffer}}]});
   const receivers=[],reads={};
   for(const mode of ['full','omitted','disabled']){
    shadow.beginFrame();encoder=device.createCommandEncoder();
    const snapshot=shadow.encode(encoder,{geometry:mode==='omitted'?[geometry[0]]:geometry,frame:{...frame,enabled:mode!=='disabled'}});pending=true;
    const packet=packStaticSunShadowReceiver({shadow:snapshot,axes,anchor,inputOrigin:anchor,inputBasis:axes});
    const uniform=buffer(mode+'-receiver',144,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);device.queue.writeBuffer(uniform,0,packet);receivers.push(packet);
    const group=device.createBindGroup({layout:shadowLayout,entries:[{binding:0,resource:{buffer:uniform}},{binding:1,resource:snapshot.view}]});
    device.queue.writeBuffer(outputBuffer,0,new Float32Array(N).fill(NaN));
    const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.setBindGroup(1,points);pass.dispatchWorkgroups(N/64);pass.end();
    const read=buffer(mode+'-read',N*4,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);encoder.copyBufferToBuffer(outputBuffer,0,read,0,N*4);
    device.queue.submit([encoder.finish()]);pending=false;await shadow.afterSubmit(encoder);
    await read.mapAsync(GPUMapMode.READ);try{reads[mode]=new Float32Array(read.getMappedRange().slice(0));}finally{read.unmap();}
    await save(mode+'.bin',reads[mode]);await save(mode+'-receiver.bin',packet);
   }
   let blocked=0,lit=0,omittedLit=0;const witnesses=[];
   for(let i=0;i<N;i++){
    for(const values of Object.values(reads))assert.ok(Number.isFinite(values[i])&&values[i]>=0&&values[i]<=1.00001);
    assert.equal(reads.disabled[i],1);if(reads.full[i]<.1)blocked++;if(reads.full[i]>.99)lit++;if(reads.omitted[i]>.99)omittedLit++;
    if(i%251===0){const origin=Array.from(positions.subarray(i*4,i*4+3)),truth=occluded(forest.mesh,origin,sun);witnesses.push({i,origin,occluded:truth,visibility:reads.full[i],withoutTrees:reads.omitted[i]});}
   }
   const clear=witnesses.filter(p=>!p.occluded&&p.visibility>.99),dark=witnesses.filter(p=>p.occluded&&p.visibility<.1),mismatches=witnesses.filter(p=>p.occluded?p.visibility>.9:p.visibility<.1);
   assert.ok(blocked>100&&lit>100&&omittedLit>N*.99,'Nonempty real-tree shadows and ground-only lit control required');
   assert.ok(clear.length>5&&dark.length>5&&mismatches.length<witnesses.length*.1,'CPU triangle rays must agree away from PCF boundaries');
   await save('cpu-witnesses.json',JSON.stringify(witnesses,null,2));
   const png=new PNG({width:W,height:W});for(let i=0;i<N;i++){const v=Math.round(255*reads.full[i]);png.data.set([v,v,v,255],i*4);}await save('visibility.png',PNG.sync.write(png));
   // Exercise the real rigid and fog consumers, not just the lookup function.
   const texture=(label,format,usage)=>own(device.createTexture({label,size:[W,W],format,usage}));
   const usage=GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST;
   const color=texture('forest-color','rgba16float',usage),hit=texture('forest-hit','rgba32float',usage),material=texture('forest-material','rgba16float',usage);
   const emptyHit=texture('forest-empty-depth','rgba32float',GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST);
   const depth=texture('forest-raster-depth','depth32float',GPUTextureUsage.RENDER_ATTACHMENT);
   const xyz=v=>Object.fromEntries(['x','y','z'].map((k,i)=>[k,v[i]]));
   const world=v=>axes[0].map((_,i)=>axes.reduce((s,a,k)=>s+a[i]*v[k],0));
   const angle=.12,view={renderOrigin:{...anchor},camPos:xyz(world([0,2,0])),camForward:xyz(world([0,-Math.sin(angle),Math.cos(angle)])),camRight:xyz(axes[0]),camUp:xyz(world([0,Math.cos(angle),Math.sin(angle)])),width:W,height:W,x:0,y:0,viewId:'mono'};
   const renderFrame={fov:80,renderWidth:W,renderHeight:W,resetMotionBlur:true,enableSun:true,sunIntensity:8,sunDir:xyz(worldSun)};
   const layer=createStaticWorldLayer({mesh:ground,anchor:['x','y','z'].map(k=>anchor[k]),axes,makeViewProjection:(v,fov,aspect)=>apis.EngineCharacterMath.mat4ViewProjRayMatch(new Float32Array(16),v.camRight,v.camUp,v.camForward,fov,aspect,1)});
   const images={};
   for(const mode of ['shadowed','unshadowed','fog-only','night-shadowed','night-unshadowed']){
    const sunOn=!mode.startsWith('night'),active=!mode.endsWith('unshadowed'),f={...renderFrame,enableSun:sunOn,sunIntensity:sunOn?8:0};
    const ticket=layer.captureFrame();const [draw]=ticket.createForView(view,f);
    device.queue.writeTexture({texture:color},new Uint8Array(N*8),{bytesPerRow:W*8},[W,W]);
    device.queue.writeTexture({texture:hit},new Uint8Array(N*16),{bytesPerRow:W*16},[W,W]);
    device.queue.writeTexture({texture:material},new Uint8Array(N*8),{bytesPerRow:W*8},[W,W]);
    shadow.beginFrame();rigid.beginFrame();fog.beginFrame();encoder=device.createCommandEncoder();
    const snapshot=shadow.encode(encoder,{geometry,frame});pending=true;
    const surfaceReceiver=packStaticSunShadowReceiver({shadow:snapshot,anchor,axes,inputOrigin:view.renderOrigin,inputOffset:view.camPos,enabled:active&&sunOn&&mode!=='fog-only'});
    const raster={frame:draw.frame,viewport:{x:0,y:0,width:W,height:W},colorView:color.createView(),hitView:hit.createView(),materialView:material.createView(),sceneHitView:emptyHit.createView(),depthView:depth.createView(),sunShadow:{view:snapshot.view,receiver:surfaceReceiver}};
    rigid.encode(encoder,ground,{...raster,clearDepth:true});rigid.encode(encoder,trees,raster);
    const before=buffer(mode+'-before-fog',N*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);encoder.copyTextureToBuffer({texture:color},{buffer:before,bytesPerRow:W*8},[W,W]);
    const fogReceiver=packStaticSunShadowReceiver({shadow:snapshot,anchor,axes,inputOrigin:forest.fog.center,inputBasis:forest.fog.axes.map((a,i)=>a.map(v=>v*forest.fog.radii[i])),enabled:active&&sunOn});
    fog.encode({encoder,color,depth:hit,viewport:raster.viewport,view,frame:f,volume:forest.fog,sourceRadiance:[0,0,0],sunShadow:{view:snapshot.view,receiver:fogReceiver}});
    const after=buffer(mode+'-after-fog',N*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);encoder.copyTextureToBuffer({texture:color},{buffer:after,bytesPerRow:W*8},[W,W]);
    device.queue.submit([encoder.finish()]);pending=false;ticket.commit();await shadow.afterSubmit(encoder);await fog.afterSubmit(encoder);
    for(const [label,b] of [['before',before],['after',after]]){await b.mapAsync(GPUMapMode.READ);try{images[mode+'-'+label]=Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}await save(mode+'-'+label+'.bin',images[mode+'-'+label]);}
    const png=new PNG({width:W,height:W}),raw=images[mode+'-after'];for(let i=0;i<N;i++){for(let c=0;c<3;c++){const v=Math.max(0,decodeHalf(raw.readUInt16LE(i*8+c*2)));png.data[i*4+c]=Math.round(255*Math.pow(v/(1+v),.4545));}png.data[i*4+3]=255;}await save(mode+'.png',PNG.sync.write(png));
   }
   layer.dispose();
   assert.deepEqual(images['night-shadowed-before'],images['night-unshadowed-before'],'Shadow map must not multiply ambient');
   assert.deepEqual(images['night-shadowed-after'],images['night-unshadowed-after'],'Shadow map must not multiply non-solar fog');
   assert.deepEqual(images['fog-only-before'],images['unshadowed-before'],'Fog-only control must keep incident surface radiance identical');
   let surfaceChanges=0,fogChanges=0,maxFogChange=0;
   for(let i=0;i<N;i++)for(let c=0;c<3;c++){
    const values=['shadowed-before','unshadowed-before','shadowed-after','unshadowed-after'].map(k=>decodeHalf(images[k].readUInt16LE(i*8+c*2)));
    assert.ok(values.every(v=>Number.isFinite(v)&&v>=0));
    assert.ok(values[0]<=values[1]+.00001&&values[2]<=values[3]+.00001,'Occlusion must not add energy');
    const fogOnly=decodeHalf(images['fog-only-after'].readUInt16LE(i*8+c*2));
    assert.ok(Number.isFinite(fogOnly)&&fogOnly>=0&&fogOnly<=values[3]+.00001);
    // Deep dense fog already extinguishes most direct Sun. Retain its real
    // small nonzero shadow response rather than thinning the production medium.
    const fogDelta=values[3]-fogOnly;maxFogChange=Math.max(maxFogChange,fogDelta);
    if(values[1]-values[0]>.001)surfaceChanges++;if(fogDelta>0)fogChanges++;
   }
   assert.ok(surfaceChanges>100&&fogChanges>100&&maxFogChange>=2**-14,'Real rigid/fog consumers need nonempty shadow witnesses');
   const mapGpuMs=[];
   if(timestamps){
    const query=own(device.createQuerySet({type:'timestamp',count:2}));
    const resolve=buffer('map-query-resolve',16,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),read=buffer('map-query-read',16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
    for(let i=0;i<8;i++){
     shadow.beginFrame();const real=device.createCommandEncoder();
     encoder=new Proxy(real,{get(target,key){if(key==='beginRenderPass')return descriptor=>target.beginRenderPass({...descriptor,timestampWrites:{querySet:query,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}});const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;}});
     shadow.encode(encoder,{geometry,frame});pending=true;real.resolveQuerySet(query,0,2,resolve,0);real.copyBufferToBuffer(resolve,0,read,0,16);
     device.queue.submit([real.finish()]);pending=false;await shadow.afterSubmit(encoder);await read.mapAsync(GPUMapMode.READ);
     try{const bytes=Buffer.from(read.getMappedRange().slice(0));await save('map-timestamps-'+i+'.bin',bytes);const ms=Number(bytes.readBigUInt64LE(8)-bytes.readBigUInt64LE(0))/1e6;assert.ok(Number.isFinite(ms)&&ms>0);mapGpuMs.push(ms);}finally{read.unmap();}
    }
   }
   assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
   result={executionPassed:true,adapter:adapter.info.description,compileMs,blocked,lit,omittedLit,cpuWitnesses:witnesses.length,clear:clear.length,dark:dark.length,mismatches:mismatches.length,surfaceChanges,fogChanges,maxFogChange,mapGpuMs,mapGpuMedianMs:mapGpuMs.length?mapGpuMs.slice(2).sort((a,b)=>a-b)[3]:null,errors,ordinaryAccepted:false,performanceAccepted:false,nativeAccepted:false};
  }catch(e){failure=e;}
  const cleanup=[];
  if(pending)try{shadow.discard(encoder);}catch(e){cleanup.push(e);}
  try{await device.queue.onSubmittedWorkDone();}catch(e){cleanup.push(e);}
  if(scoped)try{const e=await device.popErrorScope();if(e)cleanup.push(Error(String(e.message)));}catch(e){cleanup.push(e);}
  for(const close of [()=>shadow?.dispose(),()=>fog?.dispose(),()=>rigid?.dispose(),...owned.map(r=>()=>r.destroy())])try{await close();}catch(e){cleanup.push(e);}
  closing=true;device.destroy();await device.lost;device.removeEventListener('uncapturederror',onError);
  await save('errors.json',JSON.stringify({errors,failure:failure?String(failure.stack):null,cleanup:cleanup.map(String)},null,2));
  if(failure||cleanup.length)throw new AggregateError([...(failure?[failure]:[]),...cleanup],'Static Sun GPU failed');assert.deepEqual(errors,[]);return result;
 });
 await save('report.json',JSON.stringify({...report,pins},null,2));return report;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)run(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
