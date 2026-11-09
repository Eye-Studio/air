import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {spawn} from 'node:child_process';
import {PNG} from 'pngjs';
import {createForestScene} from '../engine/game/forest-scene.mjs';
import {createStaticWorldLayer} from '../engine/render/static-world-layer.mjs';
import {createStaticSunShadowFrame} from '../engine/render/static-sun-shadow-frame.mjs';
import {createForestSunShadowFocusFrame} from '../engine/render/forest-sun-shadow-focus.mjs';
import {packCascadedSunShadowReceiver,disabledCascadedSunShadowReceiver} from '../engine/render/cascaded-sun-shadow-receiver.mjs';
import {createCascadedSunShadowPass} from '../rhi/cascaded-sun-shadow-pass.mjs';
import {createRigidProPass} from '../rhi/rigid-pro-pass.mjs';
import {createWebGPULocalFog} from '../rhi/webgpu-local-fog.mjs';
import {createForestGrassInstances} from '../engine/render/forest-grass-instances.mjs';
import {createForestGrassPass} from '../rhi/forest-grass-pass.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {decodeHalf} from './helpers/half-float.mjs';
import {createRepeatedPassEncoder} from './focused-sun-shadow-gpu.mjs';

const xyz=a=>({x:a[0],y:a[1],z:a[2]});
const sha=b=>createHash('sha256').update(b).digest('hex');
const cases=[{name:'far',near:false},{name:'near',near:true},{name:'no-shadows',near:true,shadows:false},
 {name:'no-trees',near:true,omitTrees:true},{name:'night-far',night:true},{name:'night-near',night:true,near:true},
 ...Array.from({length:8},(_,i)=>({name:'warm-'+i,near:!!(i%2)})),{name:'move',near:true,move:.03}];

export function decodeForestPassTimings(bytes,labels){
 assert.ok(Array.isArray(labels)&&labels.length>0&&labels.length<=8&&labels.every(v=>typeof v==='string'&&v.length>0));
 assert.equal(bytes.byteLength,labels.length*16);
 const raw=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength),passes=[];let previous=0n,totalNs=0n;
 for(let i=0;i<labels.length;i++){
  const begin=raw.readBigUInt64LE(i*16),end=raw.readBigUInt64LE(i*16+8);
  assert.ok(begin>=previous&&end>=begin,'GPU timestamp order');previous=end;
  totalNs+=end-begin;
  passes.push({label:labels[i],ms:Number(end-begin)/1e6,quantizedZero:end===begin});
 }
 const passTotalMs=Number(totalNs)/1e6;
 assert.ok(passTotalMs>0,'All-zero GPU timing is not a cost measurement');
 return {passes,passTotalMs,spanMs:Number(previous-raw.readBigUInt64LE(0))/1e6};
}

/** Actual forest casters + ground/grass/fog consumers. Not a whole-game frame. */
export async function run([dawn,output,mode='controls']){
 assert.ok(['controls','profile','profile-prepared','profile-dense'].includes(mode));
 const dense=mode==='profile-dense',grassProfile=dense?'dense':'standard';
 const preparedView=mode==='profile-prepared'||dense,profile=mode!=='controls',W=profile?1280:256,H=profile?720:160,N=W*H,REPEATS=profile?1:16;
 assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,data)=>{
  const bytes=typeof data==='string'?Buffer.from(data):Buffer.from(data.buffer??data,data.byteOffset??0,data.byteLength??data.length);
  await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};
 };
 const scope={window:{}};
 for(const path of ['engine/world.js','engine/scene.js','engine/terrain/runtime-patch.js','engine/character/math.js']){
  const source=await readFile(new URL('../'+path,import.meta.url),'utf8');vm.runInNewContext(source,scope);await save('source-'+path.replaceAll('/','__'),source);
 }
 const apis=scope.window,{forest}=createForestScene({apis,bodyCenter:{x:0,y:0,z:0},bodyRadius:6371000,normalize3:apis.EngineWorld.normalize3,sceneSeed:42});
 const axes=forest.axes,anchor=forest.anchor,world=a=>axes[0].map((_,i)=>axes.reduce((s,v,k)=>s+v[i]*a[k],0));
 const bounds={min:forest.mesh.bounds.min.map((v,i)=>Math.min(v,forest.ground.groundMesh.bounds.min[i])),
  max:forest.mesh.bounds.max.map((v,i)=>Math.max(v,forest.ground.groundMesh.bounds.max[i]))};
 const localSun=[-.35,.8,-.45].map(v=>v/Math.hypot(.35,.8,.45)),worldSun=world(localSun);
 const projection=createStaticSunShadowFrame({bounds,axes,worldSun});
 const pitch=.12,forward=[0,-Math.sin(pitch),Math.cos(pitch)],up=[0,Math.cos(pitch),Math.sin(pitch)];
 const baseView={renderOrigin:{...anchor},camPos:xyz(world([0,2,0])),camForward:xyz(world(forward)),camRight:xyz(axes[0]),camUp:xyz(world(up)),width:W,height:H,x:0,y:0,viewId:'mono'};
 const baseFrame={fov:80,renderWidth:W,renderHeight:H,resetMotionBlur:true,enableSun:1,sunIntensity:8,sunDir:xyz(worldSun),enableAtmosphere:1,atmosphereDensity:1};
 const atlas=PNG.sync.read(await readFile(new URL('../'+forest.textureURL,import.meta.url)));
 await save('fixture.json',JSON.stringify({W,H,bounds,axes,anchor,worldSun,baseView,baseFrame,fog:forest.fog,
  trees:forest.trees.length,treeTriangles:forest.mesh.indices.length/3,groundTriangles:forest.ground.groundMesh.indices.length/3,cases,preparedView,grassProfile},null,2));
 const sources=['tools/forest-cascade-gpu.mjs','tools/focused-sun-shadow-gpu.mjs','rhi/cascaded-sun-shadow-pass.mjs','rhi/static-sun-shadow-pass.mjs',
  'rhi/rigid-pro-pass.mjs','rhi/webgpu-local-fog.mjs','rhi/forest-grass-pass.mjs','engine/render/cascaded-sun-shadow-receiver.mjs',
  'engine/render/forest-sun-shadow-focus.mjs','engine/render/focused-sun-shadow-frame.mjs','engine/render/static-sun-shadow-frame.mjs',
  'engine/render/static-sun-shadow-receiver.mjs','engine/render/forest-grass-instances.mjs','engine/game/forest-scene.mjs','engine/game/forest-ground.mjs',
  'shaders/webgpu/cascaded-sun-shadow-receiver.mjs','shaders/webgpu/cascaded-sun-shadow.mjs','shaders/webgpu/static-sun-shadow.mjs',
  'shaders/webgpu/rigid-pro-surface.mjs','shaders/webgpu/local-fog-compose.mjs','shaders/webgpu/local-fog-lighting.mjs',
  'shaders/webgpu/local-fog-volume.mjs','shaders/webgpu/local-fog-ray.mjs','shaders/webgpu/forest-grass.mjs'];
 for(const path of sources)await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
 const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
 let telemetry=null,telemetryText='',telemetryError=null;const telemetryEvents=[];
 if(profile){
  telemetry=spawn('nvidia-smi',['--query-gpu=timestamp,clocks.current.graphics,clocks.current.sm,temperature.gpu,pstate,power.draw,utilization.gpu,memory.used','--format=csv','--loop-ms=100'],{windowsHide:true});
  telemetry.stdout.on('data',bytes=>{if(telemetryText.length<1024*1024)telemetryText+=bytes.toString();});
  telemetry.on('error',error=>{telemetryError=String(error);});
 }
 let report;
 try{report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const timed=adapter.features.has('timestamp-query'),device=await adapter.requestDevice({requiredFeatures:timed?['timestamp-query']:[]});
  const owned=[],errors=[],records=[],captures={};let rigid,fog,grass,cover,shadow,layer,ticket,encoder,pending=false,closing=false,scoped=false,failure,result;
  const own=x=>(owned.push(x),x),listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
  device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
  const maps=[];
  const shadowDevice=new Proxy(device,{get(target,key){
   if(key==='createTexture')return desc=>{const t=target.createTexture(desc.label==='static-sun-shadow-depth'?{...desc,usage:desc.usage|GPUTextureUsage.COPY_SRC}:desc);if(desc.label==='static-sun-shadow-depth')maps.push(t);return t;};
   const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;
  }});
  const buffer=(label,size,usage)=>own(device.createBuffer({label,size,usage}));
  const read=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
  try{
   device.pushErrorScope('validation');scoped=true;
   const start=performance.now();
   rigid=await createRigidProPass(device,{staticSunShadows:true,cascadedSunShadows:true});
   fog=await createWebGPULocalFog(device,{staticSunShadows:true,cascadedSunShadows:true,preparedView});
   grass=createForestGrassPass(device,{enabled:true,staticSunShadows:true,cascadedSunShadows:true,profile:grassProfile});await grass.prepare();
   shadow=await createCascadedSunShadowPass(shadowDevice);const compileMs=performance.now()-start;
   const usage=GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST;
   const texture=(label,format,use=usage)=>own(device.createTexture({label,size:[W,H],format,usage:use}));
   const color=texture('cascade-hdr','rgba16float'),hit=texture('cascade-hit','rgba32float'),material=texture('cascade-material','rgba16float');
   const sceneHit=texture('cascade-scene-hit','rgba32float'),depth=texture('cascade-raster-depth','depth32float',GPUTextureUsage.RENDER_ATTACHMENT);
   const atlasTexture=own(device.createTexture({size:[atlas.width,atlas.height],format:'rgba8unorm-srgb',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
   device.queue.writeTexture({texture:atlasTexture},atlas.data,{bytesPerRow:atlas.width*4},[atlas.width,atlas.height]);
   const colorMap=atlasTexture.createView(),sampler=device.createSampler({minFilter:'linear',magFilter:'linear',addressModeU:'repeat',addressModeV:'repeat'});
   const ground=rigid.upload(forest.ground.groundMesh,colorMap,sampler),trees=rigid.upload(forest.mesh,colorMap,sampler);
   const geometry=[ground,trees].map(m=>rigid.shadowGeometry(m));
   cover=createForestGrassInstances({patch:forest.ground.patch,enabled:true,profile:grassProfile});
   for(let i=0;i<48;i++){cover.beginFrame();cover.select({cameraLocal:[0,2,0],forwardLocal:forward,fovRadians:2*Math.atan(Math.tan(baseFrame.fov*Math.PI/360)*W/H)});}
   layer=createStaticWorldLayer({mesh:ground,anchor:['x','y','z'].map(k=>anchor[k]),axes,
    makeViewProjection:(v,fov,aspect)=>apis.EngineCharacterMath.mat4ViewProjRayMatch(new Float32Array(16),v.camRight,v.camUp,v.camForward,fov,aspect,1)});
   if(profile)assert.ok(timed,'Profile requires actual timestamp-query support');
   const query=timed?own(device.createQuerySet({type:'timestamp',count:profile?16:4})):null;
   const deferredSamples=[],completions=[];
   telemetryEvents.push({event:'dispatch-begin',time:Date.now()});
   for(const c of cases){
    const cameraLocal=[c.move??0,2,0],view={...baseView,camPos:xyz(world(cameraLocal))};
    const frame={...baseFrame,enableSun:c.night?0:1,sunIntensity:c.night?0:8};
    const nearFrame=c.near?createForestSunShadowFocusFrame({bounds,axes,worldSun,cameraLocal}):null;
    const enabled=!c.night&&c.shadows!==false;
    shadow.beginFrame();rigid.beginFrame();grass.beginFrame();cover.beginFrame();fog.beginFrame();
    const selection=cover.select({cameraLocal,forwardLocal:forward,fovRadians:2*Math.atan(Math.tan(frame.fov*Math.PI/360)*W/H)});
    const real=device.createCommandEncoder({label:'actual-forest-cascade-'+c.name});let mapPasses=0;const profileLabels=[];
    const repeated=createRepeatedPassEncoder(real,{querySet:query,repetitions:REPEATS});
    encoder=new Proxy(real,{get(target,key){
     if(key==='beginRenderPass'||profile&&key==='beginComputePass')return desc=>{
      if(profile&&['static-sun-shadow','rigid-pro-surface','forest-grass','local-fog-compose'].includes(desc.label)){
       const i=profileLabels.length*2;assert.ok(i+1<16);profileLabels.push(desc.label);
       if(desc.label==='static-sun-shadow')mapPasses++;
       return target[key]({...desc,timestampWrites:{querySet:query,beginningOfPassWriteIndex:i,endOfPassWriteIndex:i+1}});
      }
      if(desc.label==='static-sun-shadow'){
       mapPasses++;return repeated.encoder.beginRenderPass(desc);
      }
      return target.beginRenderPass(desc);
     };
     const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;
    }});
    const snapshot=enabled?shadow.encode(encoder,{geometry:c.omitTrees?[geometry[0]]:geometry,frame:projection,nearFrame}):null;pending=!!snapshot;
    const pack=(origin,offset,basis)=>snapshot?packCascadedSunShadowReceiver({shadow:snapshot,nearShadow:snapshot.near,anchor,axes,inputOrigin:origin,inputOffset:offset,inputBasis:basis}):disabledCascadedSunShadowReceiver();
    const surfacePacket=pack(view.renderOrigin,view.camPos),sunShadow={view:snapshot?.view??maps[0].createView(),nearView:snapshot?.near.view??maps[1].createView(),receiver:surfacePacket};
    await save(c.name+'-receiver.bin',surfacePacket);if(nearFrame)await save(c.name+'-near-matrix.bin',nearFrame.matrix);
    const clear=encoder.beginRenderPass({colorAttachments:[
     {view:color.createView(),loadOp:'clear',storeOp:'store',clearValue:[.2,.3,.45,0]},
     ...[hit,material].map(t=>({view:t.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]}))]});clear.end();
    ticket=layer.captureFrame();const [draw]=ticket.createForView(view,frame);
    const raster={frame:draw.frame,viewport:{x:0,y:0,width:W,height:H},colorView:color.createView(),hitView:hit.createView(),materialView:material.createView(),sceneHitView:sceneHit.createView(),depthView:depth.createView(),sunShadow};
    rigid.encode(encoder,ground,{...raster,clearDepth:true});rigid.encode(encoder,trees,raster);
    grass.encode(encoder,selection,{...raster,colorMap,sampler});
    const reads={},capture=(name,t,bpp,width=W,height=H)=>{
     const b=buffer(c.name+'-'+name,width*height*bpp,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
     encoder.copyTextureToBuffer({texture:t},{buffer:b,bytesPerRow:width*bpp},[width,height]);reads[name]=b;
    };
    capture('before',color,8);capture('hit',hit,16);capture('material',material,8);
    const fogPacket=pack(forest.fog.center,[0,0,0],forest.fog.axes.map((a,i)=>a.map(v=>v*forest.fog.radii[i])));
    fog.encode({encoder,color,depth:hit,viewport:raster.viewport,view,frame,volume:forest.fog,sourceRadiance:[0,0,0],sunShadow:{...sunShadow,receiver:fogPacket}});
    capture('after',color,8);
    if(c.name==='far'||c.name==='near')for(let i=0;i<maps.length;i++)if(i===0||c.near)capture(i?'near-depth':'far-depth',maps[i],4,maps[i].width,maps[i].height);
    let timing;
    const timingCount=profile?profileLabels.length:mapPasses;
    if(query&&timingCount){const size=timingCount*16,resolve=buffer('resolve',size,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC);timing=buffer('timestamps',size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);real.resolveQuerySet(query,0,timingCount*2,resolve,0);real.copyBufferToBuffer(resolve,0,timing,0,size);}
    device.queue.submit([real.finish()]);ticket.commit();ticket=null;
    const completion=pending?shadow.afterSubmit(encoder):Promise.resolve();pending=false;
    const submitted=Promise.all([completion,grass.afterSubmit(encoder),fog.afterSubmit(encoder)]);
    submitted.catch(()=>{});
    if(profile)completions.push(submitted);else await submitted;
    const finishSample=async()=>{
    const raw={};for(const[name,b]of Object.entries(reads)){raw[name]=await read(b);await save(c.name+'-'+name+'.bin',raw[name]);b.destroy();}
    const gpuMapMs=[];
    let profileTiming=null;
    if(timing){const bytes=await read(timing);await save(c.name+'-timestamps.bin',bytes);
     if(profile){profileTiming=decodeForestPassTimings(bytes,profileLabels);for(const p of profileTiming.passes)if(p.label==='static-sun-shadow')gpuMapMs.push(p.ms);}
     else for(let i=0;i<mapPasses;i++){const ns=bytes.readBigUInt64LE(i*16+8)-bytes.readBigUInt64LE(i*16);assert.ok(ns>0n);gpuMapMs.push(Number(ns)/1e6/REPEATS);}}
    assert.equal(mapPasses,enabled?(c.near?2:1):0);
    let surfacePixels=0;for(let i=0;i<N;i++){
     if(raw.hit.readFloatLE(i*16+12)>0)surfacePixels++;
     for(const name of ['before','after'])for(let k=0;k<3;k++){const v=decodeHalf(raw[name].readUInt16LE(i*8+k*2));assert.ok(Number.isFinite(v)&&v>=0);}
    }
    assert.ok(surfacePixels>N/3);
    captures[c.name]=raw;records.push({name:c.name,near:!!c.near,mapPasses,gpuMapMs,surfacePixels,grassInstances:selection.instances,...(profile?{profileTiming}:{} )});
    if(['far','near'].includes(c.name)){
     const png=new PNG({width:W,height:H});for(let i=0;i<N;i++){for(let k=0;k<3;k++){const v=decodeHalf(raw.before.readUInt16LE(i*8+k*2));png.data[i*4+k]=Math.round(255*Math.pow(v/(1+v),.4545));}png.data[i*4+3]=255;}await save(c.name+'.png',PNG.sync.write(png));
    }
    };
    if(profile)deferredSamples.push(finishSample);else await finishSample();
   }
   if(profile){await Promise.all(completions);telemetryEvents.push({event:'dispatch-complete',time:Date.now()});for(const finish of deferredSamples)await finish();}
   assert.deepEqual(captures.far.hit,captures.near.hit);assert.deepEqual(captures.far.material,captures.near.material);
   for(const attachment of ['before','after','hit','material'])assert.deepEqual(captures['night-far'][attachment],captures['night-near'][attachment]);
   let changed=0,darkened=0;
   for(let i=0;i<N;i++){
    if(!captures.far.before.subarray(i*8,i*8+6).equals(captures.near.before.subarray(i*8,i*8+6)))changed++;
    if(decodeHalf(captures['no-shadows'].before.readUInt16LE(i*8))>decodeHalf(captures.near.before.readUInt16LE(i*8))+.0001)darkened++;
   }
   assert.ok(changed>100&&darkened>100);assert.notDeepEqual(captures.near.before,captures['no-trees'].before);
   assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
   result={executionPassed:true,adapter:adapter.info.description,compileMs,changed,darkened,records,errors,mapMeasurementRepetitions:REPEATS,
    timestampScope:profile?'One actual pass each: maps, rigid ground/trees, grass and local fog; sum excludes copies, span includes diagnostic gaps. No primary ray/world-atmosphere/actor/post/browser FPS.':'Each map repeats complete clear+caster passes16x, stage-grouped normalized observations, NOT single-frame/FPS acceptance.',ordinaryAccepted:false,performanceAccepted:false,nativeAccepted:false,
    scope:'Actual full forest map producers, rigid/grass/fog consumers and MRT controls; no character, complete browser frame, FPS or native acceptance.'};
  }catch(error){failure=error;}
  const cleanup=[];
  if(ticket)try{ticket.discard();}catch(e){cleanup.push(e);}
  for(const owner of [shadow,grass,fog])try{owner?.discard?.(encoder);}catch(e){cleanup.push(e);}
  try{await device.queue.onSubmittedWorkDone();}catch(e){cleanup.push(e);}
  if(scoped)try{const e=await device.popErrorScope();if(e)cleanup.push(Error(e.message));}catch(e){cleanup.push(e);}
  for(const close of [()=>shadow?.dispose(),()=>grass?.dispose(),()=>cover?.dispose(),()=>fog?.dispose(),()=>rigid?.dispose(),()=>layer?.dispose(),...owned.map(r=>()=>r.destroy())])try{await close();}catch(e){cleanup.push(e);}
  closing=true;device.destroy();await device.lost;device.removeEventListener('uncapturederror',listener);
  await save('errors.json',JSON.stringify({errors,cleanup:cleanup.map(String),failure:failure?String(failure.stack):null},null,2));
  if(failure||cleanup.length)throw new AggregateError([...(failure?[failure]:[]),...cleanup],'Actual forest cascade failed');assert.deepEqual(errors,[]);return result;
 });}finally{
  if(telemetry){telemetry.kill();await save('nvidia-smi.csv',telemetryText);await save('telemetry-events.json',JSON.stringify({events:telemetryEvents,error:telemetryError},null,2));}
 }
 await save('report.json',JSON.stringify(report,null,2));await writeFile(join(output,'index.json'),JSON.stringify({pins},null,2),{flag:'wx'});return report;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)run(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
