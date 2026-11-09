import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {decodeHalf} from './helpers/half-float.mjs';
import {createStaticSunShadowPass} from '../rhi/static-sun-shadow-pass.mjs';
import {createCascadedSunShadowPass} from '../rhi/cascaded-sun-shadow-pass.mjs';
import {createStaticSunShadowFrame} from '../engine/render/static-sun-shadow-frame.mjs';
import {createFocusedSunShadowFrame} from '../engine/render/focused-sun-shadow-frame.mjs';
import {packForestCharacterLighting,createForestCharacterShader} from '../engine/render/forest-character-lighting.mjs';
import {createLocalFogVolume,localFogTransmittance} from '../engine/world/local-fog-volume.mjs';

// Fixed-size isolated geometry witness, not astronaut/browser/forest acceptance.
const W=64,H=64,MAP=128;
const axes=[[1,0,0],[0,1,0],[0,0,1]],zero={x:0,y:0,z:0};
const identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const positions=new Float32Array([-1.5,-1.5,4,-1.5,1.5,4,1.5,1.5,4,1.5,-1.5,4]);
const normals=new Float32Array([0,0,-1,0,0,-1,0,0,-1,0,0,-1]);
const uvs=new Float32Array([0,0,0,1,1,1,1,0]),indices=new Uint32Array([0,1,2,0,2,3]);
const casterPositions=new Float32Array([-1.5,0,2,-1.5,3,2,-.1,3,2,-.1,0,2]);
const sunDir={x:0,y:.6,z:-.8},view={renderOrigin:zero,camPos:zero};
const projection=new Float32Array([.5,0,0,0,0,.5,0,0,0,0,.1,0,0,0,0,1]);
const volume=createLocalFogVolume({center:[0,0,4],radii:[6,6,6],visibilityMeters:5,visibilityTransmission:.2});
const cases=Object.freeze([
 {name:'direct',shadows:false,fog:false},
 {name:'shadow',shadows:true,fog:false},
 {name:'caster-omitted',shadows:true,fog:false,omitCaster:true},
 {name:'fog',shadows:false,fog:true},
 {name:'shadow-fog',shadows:true,fog:true},
 {name:'receiver-omitted',shadows:false,fog:false,omitReceiver:true},
]);
const sourcePaths=[
 'tools/forest-character-lighting-gpu.mjs','tools/dawn-runtime-owner.mjs','tools/helpers/half-float.mjs',
 'rhi/character-pass.js','rhi/static-sun-shadow-pass.mjs','rhi/gpu-buffer-retirement.mjs',
 'engine/render/forest-character-lighting.mjs','engine/render/static-sun-shadow-frame.mjs',
 'engine/render/static-sun-shadow-receiver.mjs','engine/world/local-fog-volume.mjs',
 'shaders/webgpu/ray-header.js','shaders/webgpu/character.js',
 'shaders/webgpu/static-sun-shadow.mjs','shaders/webgpu/local-fog-volume.mjs',
];

// Optional fourth arg 'cascaded': same six controls, far2048 + near1024 and
// 320B character packet. Default remains the original static128/240B fixture.
export async function run([dawnPath,output,backend='d3d12',mode='static']){
 assert.ok(typeof dawnPath==='string'&&isAbsolute(dawnPath),'Absolute Dawn index.js path required');
 assert.ok(typeof output==='string'&&isAbsolute(output),'Absolute NEW output directory required');
 assert.ok(['d3d12','vulkan'].includes(backend),'Backend must be d3d12 or vulkan');
 assert.ok(['static','cascaded'].includes(mode),'Mode must be static or cascaded');
 const cascadedSunShadows=mode==='cascaded',mapResolution=cascadedSunShadows?2048:MAP;
 await mkdir(output); // Refuse to overwrite an existing receipt directory.
 const pins={},save=async(name,value)=>{
  const bytes=typeof value==='string'?Buffer.from(value):Buffer.from(value.buffer??value,value.byteOffset??0,value.byteLength??value.length);
  await writeFile(join(output,name),bytes,{flag:'wx'});
  pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
 };
 const sources={};
 const optionalSources=cascadedSunShadows?['rhi/cascaded-sun-shadow-pass.mjs','engine/render/focused-sun-shadow-frame.mjs',
  'engine/render/cascaded-sun-shadow-receiver.mjs','shaders/webgpu/cascaded-sun-shadow.mjs']:[];
 for(const path of [...sourcePaths,...optionalSources]){sources[path]=await readFile(new URL('../'+path,import.meta.url),'utf8');await save('source-'+path.replaceAll('/','__'),sources[path]);}
 for(const [name,data] of Object.entries({positions,normals,uvs,indices,casterPositions,projection,identity}))await save(name+'.bin',data);
 await save('fixture.json',JSON.stringify({width:W,height:H,mapResolution,axes,sunDir,view,volume,cases,
  ...(cascadedSunShadows?{mode,nearResolution:1024,characterPacketBytes:320}:{}),
  bounds:{min:[-2,-2,1],max:[2,4,5]},frontFace:'cw',projection:'orthographic; input positions are world-axis camera-relative metres',
  scope:'Simple flat receiver and rectangular blocker, real character owner/solar variant. No astronaut, real tree, browser frame, sky irradiance or performance acceptance.'},null,2));
 const api=await import(pathToFileURL(dawnPath).href);Object.assign(globalThis,api.globals);
 try{
  const report=await withDawnRuntime(api.create([`backend=${backend}`]),async gpu=>{
   const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});
   assert.ok(adapter&&!adapter.info.isFallbackAdapter,'Non-fallback GPU adapter required');
   const device=await adapter.requestDevice(),resources=[],errors=[],diagnostics=[],raw={},uploads=[];
   let phase='setup';
   let character,mapOwner,pendingEncoder=null,scopeOpen=false,closing=false,failure,result;
   const track=resource=>(resources.push(resource),resource);
   const onError=e=>errors.push(String(e.error?.message??e.error));
   device.addEventListener('uncapturederror',onError);
   const loss=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(`Device lost: ${info.message}`);return info;});
   const ownerQueue=new Proxy(device.queue,{get(target,key){
    if(key==='writeBuffer')return(buffer,offset,data,dataOffset=0,size)=>{
     const element=ArrayBuffer.isView(data)?data.BYTES_PER_ELEMENT??1:1;
     const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);
     const start=dataOffset*element,end=size===undefined?bytes.length:start+size*element;
     uploads.push({phase,label:buffer.label,size:buffer.size,offset,bytes:Buffer.from(bytes.subarray(start,end))});
     target.writeBuffer(buffer,offset,data,dataOffset,size);
    };
    const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
   }});
   // Raw resources retain their WebGPU brands. Track ALL owner allocations too;
   // final destroy is deliberately idempotent, including partial setup failures.
   const ownerDevice=new Proxy(device,{get(target,key){
    if(key==='queue')return ownerQueue;
    if(key==='createBuffer'||key==='createTexture')return descriptor=>{
     // Test-only readback capability; map format/size/raster implementation stay
     // production-owned. Do not widen the production resource contract for QA.
     if(key==='createTexture'&&descriptor.label==='static-sun-shadow-depth')
      descriptor={...descriptor,usage:descriptor.usage|GPUTextureUsage.COPY_SRC};
     return track(target[key](descriptor));
    };
    if(key==='createShaderModule')return descriptor=>{
     const module=target.createShaderModule(descriptor);
     diagnostics.push({label:descriptor.label??'',module,code:descriptor.code});return module;
    };
    const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
   }});
   const texture=(label,format,width=W,height=H)=>track(device.createTexture({label,size:[width,height],format,
    usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST}));
   const uploadTexture=(label,rgba)=>{
    const t=texture(label,'rgba8unorm',1,1);device.queue.writeTexture({texture:t},new Uint8Array(rgba),{bytesPerRow:4},[1,1]);return t;
   };
   const capture=(encoder,texture,bpp,width=W,height=H,aspect='all')=>{
    const row=Math.ceil(width*bpp/256)*256;
    const buffer=track(device.createBuffer({size:row*height,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
    encoder.copyTextureToBuffer({texture,aspect},{buffer,bytesPerRow:row},[width,height]);
    return {buffer,row,width,height,bpp};
   };
   const readback=async record=>{
    await record.buffer.mapAsync(GPUMapMode.READ);
    try{
     const bytes=new Uint8Array(record.buffer.getMappedRange()),packed=Buffer.alloc(record.width*record.height*record.bpp);
     for(let y=0;y<record.height;y++)packed.set(bytes.subarray(y*record.row,y*record.row+record.width*record.bpp),y*record.width*record.bpp);
     return packed;
    }finally{record.buffer.unmap();}
   };
   const shadowGeometry=verts=>{
    const packed=new Float32Array(4*8);for(let i=0;i<4;i++)packed.set(verts.subarray(i*3,i*3+3),i*8);
    const vertexBuffer=track(device.createBuffer({size:packed.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST}));
    const indexBuffer=track(device.createBuffer({size:indices.byteLength,usage:GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST}));
    device.queue.writeBuffer(vertexBuffer,0,packed);device.queue.writeBuffer(indexBuffer,0,indices);
    return {vertexBuffer,indexBuffer,indexCount:indices.length};
   };
   try{
    device.pushErrorScope('validation');scopeOpen=true;
    const ctx={window:{EngineForestCharacterLighting:{shader:createForestCharacterShader}},
     Float32Array,Uint32Array,Uint16Array,console,GPUShaderStage,GPUBufferUsage,GPUTextureUsage};
    for(const path of ['shaders/webgpu/ray-header.js','shaders/webgpu/character.js','rhi/character-pass.js'])vm.runInNewContext(sources[path],ctx,{filename:path});
    await save('executed-character.wgsl',createForestCharacterShader(ctx.window.EngineCharacterShaders.surface,{cascadedSunShadows}));
    const color=texture('receiver-radiance','rgba16float'),hit=texture('receiver-hit','rgba32float'),material=texture('receiver-material','rgba16float');
    const depth=texture('receiver-depth','depth32float'),focus=texture('zero-focus','rgba16float',1,1),scene=texture('zero-scene','rgba16float',1,1);
    const colorMap=uploadTexture('opaque-white',[220,220,220,255]),normalMap=uploadTexture('flat-normal',[128,128,255,255]);
    const metallicMap=uploadTexture('nonmetal',[0,0,0,255]),roughnessMap=uploadTexture('rough-fabric',[255,255,255,255]);
    character=await ctx.window.EngineCharacterPass.createWebGPUPass(ownerDevice,'rgba16float',{proOnly:true});
    character.setTextureViews({color:colorMap.createView(),normal:normalMap.createView(),metallic:metallicMap.createView(),roughness:roughnessMap.createView()});
    // Prevent uploadMesh's implicit dummy allocations; all fixture inputs explicit.
    character.setSceneReflectionView(scene.createView());character.setSceneDepthView(focus.createView());
    await character.uploadMesh({vertexCount:4,indexCount:6,indices,staticUvs:true,uvs});
    const prepare=()=>cascadedSunShadows?character.prepareForestLighting({cascadedSunShadows:true}):character.prepareForestLighting();
    const preparation=prepare();assert.equal(prepare(),preparation);await preparation;
    mapOwner=cascadedSunShadows?await createCascadedSunShadowPass(ownerDevice):await createStaticSunShadowPass(ownerDevice,{resolution:MAP});
    const receiverGeometry=shadowGeometry(positions),casterGeometry=shadowGeometry(casterPositions);
    const shadowFrame=createStaticSunShadowFrame({axes,worldSun:sunDir,bounds:{min:[-2,-2,1],max:[2,4,5]}});
    assert.equal(shadowFrame.enabled,true);await save('shadow-matrix.bin',shadowFrame.matrix);
    const nearFrame=cascadedSunShadows?createFocusedSunShadowFrame({axes,worldSun:sunDir,
     bounds:{min:[-2,-2,1],max:[2,4,5]},receiverBounds:{min:[-1.6,-1.6,3.9],max:[1.6,1.6,4.1]},resolution:1024}):null;
    if(nearFrame){
     for(const i of [2,6,10,14])assert.equal(nearFrame.matrix[i],shadowFrame.matrix[i],'Full caster Z retained');
     await save('near-shadow-matrix.bin',nearFrame.matrix);
    }
    const targets={fxColorView:color.createView(),gbufHit0View:hit.createView(),gbufHit2View:material.createView(),characterDepthView:depth.createView()};
    const state={positions,normals,uvs,modelMatrix:identity,viewProjMatrix:projection,motionValid:false};
    for(const c of cases){
     phase=c.name;
     character.beginFrame();mapOwner.beginFrame();
     const encoder=device.createCommandEncoder({label:c.name});pendingEncoder=encoder;
     const clear=encoder.beginRenderPass({label:'poison-'+c.name,colorAttachments:[
      {view:targets.fxColorView,loadOp:'clear',storeOp:'store',clearValue:[6,5,4,3]},
      {view:targets.gbufHit0View,loadOp:'clear',storeOp:'store',clearValue:[9,8,7,-2]},
      {view:targets.gbufHit2View,loadOp:'clear',storeOp:'store',clearValue:[4,3,2,1]},
     ]});clear.end();
     let shadow;
     if(c.shadows)shadow=mapOwner.encode(encoder,{geometry:c.omitCaster?[receiverGeometry]:[receiverGeometry,casterGeometry],frame:shadowFrame,
      ...(cascadedSunShadows?{nearFrame}:{})});
     const packet=packForestCharacterLighting({shadow,anchor:zero,axes,view,volume,sunDir,shadows:c.shadows,fog:c.fog,
      ...(cascadedSunShadows?{nearShadow:shadow?.near,cascadedSunShadows:true}:{})});
     assert.equal(packet.byteLength,cascadedSunShadows?320:240);
     await save(c.name+'-packet.bin',packet);
     if(!c.omitReceiver)character.draw(encoder,scene.createView(),focus.createView(),state,{x:0,y:0,width:W,height:H},
      {sunDir,sunIntensity:0,rawDirectSun:12,sunShadow:1,ambient:0,exposure:1,sceneExposure:1},null,targets,targets.characterDepthView,null,
      {packet,view:shadow?.view,...(cascadedSunShadows?{nearView:shadow?.near.view}:{})});
     const reads={color:capture(encoder,color,8),hit:capture(encoder,hit,16),material:capture(encoder,material,8)};
     // The pass returns only a view; keep the real depth texture receipt via
     // tracked owner resources rather than substituting a synthetic lookup map.
     if(shadow){
      const mapTextures=resources.filter(r=>r.label==='static-sun-shadow-depth');assert.ok(mapTextures[0]);
      reads.shadow=capture(encoder,mapTextures[0],4,mapResolution,mapResolution,'depth-only');
      if(cascadedSunShadows){assert.equal(mapTextures.length,2);reads.nearShadow=capture(encoder,mapTextures[1],4,1024,1024,'depth-only');}
     }
     device.queue.submit([encoder.finish()]);pendingEncoder=null;
     if(shadow)await mapOwner.afterSubmit(encoder);character.afterSubmit(encoder);
     await device.queue.onSubmittedWorkDone();raw[c.name]={};
     for(const [name,record] of Object.entries(reads)){raw[c.name][name]=await readback(record);await save(c.name+'-'+name+'.bin',raw[c.name][name]);}
    }
    const compilation=[];
    for(let i=0;i<diagnostics.length;i++){
     const d=diagnostics[i],messages=(await d.module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message,line:m.lineNum,column:m.linePos}));
     compilation.push({label:d.label,messages});await save(`module-${i}.wgsl`,d.code);
    }
    await save('diagnostics.json',JSON.stringify(compilation,null,2));
    assert.ok(!compilation.some(d=>d.messages.some(m=>m.type==='error')),JSON.stringify(compilation));
    const validation=await device.popErrorScope();scopeOpen=false;
    assert.equal(validation,null,validation?.message);assert.deepEqual(errors,[]);
    result=checkReadbacks(raw,{cascadedSunShadows});
    await save('probes.json',JSON.stringify(result.probes,null,2));
    result={...result,backend,adapter:adapter.info.description,errors,caseCount:cases.length,
     ...(cascadedSunShadows?{mode,nearResolution:1024,farResolution:2048,characterPacketBytes:320}:{}),
     executionPassed:true,astronautAccepted:false,ordinaryBrowserAccepted:false,performanceAccepted:false,
     instrumentation:'COPY_SRC added only to static shadow texture for raw depth readback; raw WebGPU resource brands preserved.',
     scope:'Actual simple geometry receiver through real character owner, shadow-map raster and analytic direct-beam medium only. Scattered sky/fog irradiance and GI remain open.'};
   }catch(error){failure=error;}
   const cleanup=[];
   // Pipeline creation can reject before the normal receipt checkpoint. Retain
   // those exact modules and diagnostics as failure evidence, then still close.
   if(!pins['diagnostics.json'])try{
    const compilation=[];
    for(let i=0;i<diagnostics.length;i++){
     const d=diagnostics[i],messages=(await d.module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message,line:m.lineNum,column:m.linePos}));
     compilation.push({label:d.label,messages});
     if(!pins[`module-${i}.wgsl`])await save(`module-${i}.wgsl`,d.code);
    }
    await save('diagnostics.json',JSON.stringify(compilation,null,2));
   }catch(error){cleanup.push(error);}
   try{
    const uploadIndex=[];
    for(let i=0;i<uploads.length;i++){
     const {bytes,...metadata}=uploads[i],name=`upload-${String(i).padStart(3,'0')}.bin`;
     await save(name,bytes);uploadIndex.push({...metadata,file:name});
    }
    await save('uploads.json',JSON.stringify(uploadIndex,null,2));
   }catch(error){cleanup.push(error);}
   if(pendingEncoder)try{mapOwner?.discard(pendingEncoder);character?.abort(pendingEncoder);}catch(error){cleanup.push(error);}
   try{await device.queue.onSubmittedWorkDone();}catch(error){cleanup.push(error);}
   if(scopeOpen)try{const error=await device.popErrorScope();if(error)cleanup.push(Error(String(error.message)));}catch(error){cleanup.push(error);}
   for(const close of [()=>character?.dispose(),()=>mapOwner?.dispose(),...resources.map(r=>()=>r.destroy())])try{await close();}catch(error){cleanup.push(error);}
   closing=true;try{device.destroy();}catch(error){cleanup.push(error);}let timer;
   try{await Promise.race([loss,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Device destroy deadline')),2000);})]);}catch(error){cleanup.push(error);}finally{clearTimeout(timer);device.removeEventListener('uncapturederror',onError);}
   await save('cleanup.json',JSON.stringify({trackedAllocations:resources.length,destroyAttemptedForAllTracked:true,
    errors,cleanupErrors:cleanup.map(e=>String(e.stack??e)),note:'Explicit destroy accounting, not a GPU memory measurement.'},null,2));
   if(failure||cleanup.length||errors.length)throw new AggregateError([...(failure?[failure]:[]),...cleanup,...errors.map(e=>Error(e))],'Forest character GPU fixture failed');
   return result;
  });
  await writeFile(join(output,'report.json'),JSON.stringify({...report,pins},null,2),{flag:'wx'});return report;
 }catch(error){
  await writeFile(join(output,'failure.json'),JSON.stringify({executionPassed:false,error:String(error.stack??error),
   causes:error.errors?.map(e=>String(e.stack??e)),pins},null,2),{flag:'wx'});throw error;
 }
}

export function checkReadbacks(raw,{cascadedSunShadows=false}={}){
 const rgb=(name,i)=>[0,1,2].map(c=>decodeHalf(raw[name].color.readUInt16LE(i*8+c*2)));
 const probes=[];let receiverPixels=0,shadowWitnesses=0,litWitnesses=0,fogWitnesses=0,maxFogError=0;
 for(let i=0;i<W*H;i++){
  const x=i%W,y=Math.floor(i/W),hit=raw.direct.hit.readFloatLE(i*16+12);
  assert.ok(Number.isFinite(hit),'non-finite depth is not an untouched pixel');
  const empty=raw['receiver-omitted'];
  assert.deepEqual(rgb('receiver-omitted',i),[6,5,4],'omitted draw must retain poison');
  assert.equal(empty.hit.readFloatLE(i*16+12),-2);assert.equal(decodeHalf(empty.material.readUInt16LE(i*8+4)),2);
  if(!(hit>0)){
   for(const name of ['direct','shadow','caster-omitted','fog','shadow-fog'])for(const [target,bpp] of [['color',8],['hit',16],['material',8]])
    assert.deepEqual(raw[name][target].subarray(i*bpp,(i+1)*bpp),empty[target].subarray(i*bpp,(i+1)*bpp),'outside receiver must retain all poisoned MRT bytes');
   continue;
  }
  receiverPixels++;assert.equal(decodeHalf(raw.direct.material.readUInt16LE(i*8+4)),18);
  for(const name of ['shadow','caster-omitted','fog','shadow-fog']){
   assert.deepEqual(raw[name].hit.subarray(i*16,i*16+16),raw.direct.hit.subarray(i*16,i*16+16));
   assert.deepEqual(raw[name].material.subarray(i*8,i*8+8),raw.direct.material.subarray(i*8,i*8+8));
   assert.equal(raw[name].color.readUInt16LE(i*8+6),raw.direct.color.readUInt16LE(i*8+6),'radiance alpha/depth contract unchanged');
   assert.ok(rgb(name,i).every(v=>Number.isFinite(v)&&v>=0));
  }
  const base=rgb('direct',i);assert.ok(base.every(v=>Number.isFinite(v)&&v>0&&v<3));
  if(x%8!==4||y%8!==4||x<12||x>52||y<12||y>52)continue;
  const position=[4*(x+.5)/W-2,2-4*(y+.5)/H,4];
  assert.ok(Math.abs(hit-Math.hypot(...position))<1e-5,'actual metric depth must match receiver geometry');
  const transmission=localFogTransmittance(volume,position,[0,.6,-.8],1e9);
  const shadow=rgb('shadow',i),omitted=rgb('caster-omitted',i),fog=rgb('fog',i),both=rgb('shadow-fog',i);
  for(let c=0;c<3;c++){
   assert.ok(Math.abs(omitted[c]-base[c])<=.001,'omitted caster must restore direct illumination');
   const error=Math.abs(fog[c]-base[c]*transmission);maxFogError=Math.max(maxFogError,error);
   assert.ok(error<=.001+.003*base[c],'analytic CPU direct-fog oracle mismatch');
   assert.ok(Math.abs(both[c]-shadow[c]*transmission)<=.001+.003*base[c],'shadow and fog must multiply only direct beam');
  }
  assert.ok(fog[0]<base[0]*.9&&fog[0]>0,'fog-on witness must attenuate with geometry shadows off');fogWitnesses++;
  if(position[0]<-.3&&Math.abs(position[1])<1){assert.ok(shadow[0]<base[0]*.1,'left fragments must be shadowed');shadowWitnesses++;}
  if(position[0]>.3&&Math.abs(position[1])<1){assert.ok(Math.abs(shadow[0]-base[0])<.001,'right fragments must remain lit');litWitnesses++;}
  probes.push({x,y,position,base,shadow,omitted,fog,both,transmission});
 }
 assert.ok(receiverPixels>1024&&receiverPixels<W*H,'bounded receiver coverage and untouched border required');
 assert.ok(shadowWitnesses>=4&&litWitnesses>=4&&fogWitnesses>=16,'nonuniform lit/shadow and medium witnesses required');
 for(const name of ['shadow','caster-omitted','shadow-fog']){
  const maps=cascadedSunShadows?[['shadow',2048],['nearShadow',1024]]:[['shadow',MAP]];
  for(const [key,size]of maps){
   const map=raw[name][key];assert.equal(map.length,size*size*4);
   let written=0;for(let i=0;i<size*size;i++){const d=map.readFloatLE(i*4);assert.ok(Number.isFinite(d)&&d>=0&&d<=1);if(d<1)written++;}
   assert.ok(written>0&&written<size*size,'actual map draw and clear border required');
  }
 }
 assert.notDeepEqual(raw.shadow.shadow,raw['caster-omitted'].shadow,'caster omission must change actual map bytes');
 if(cascadedSunShadows)assert.notDeepEqual(raw.shadow.nearShadow,raw['caster-omitted'].nearShadow,'caster omission must change actual near map bytes');
 return {receiverPixels,shadowWitnesses,litWitnesses,fogWitnesses,maxFogError,probes};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
 run(process.argv.slice(2)).then(report=>console.log(JSON.stringify({...report,probes:undefined}))).catch(error=>{console.error(error);process.exitCode=1;});
