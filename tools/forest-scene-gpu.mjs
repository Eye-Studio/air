import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {isAbsolute, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {PNG} from 'pngjs';
import {createForestScene} from '../engine/game/forest-scene.mjs';
import {createStaticWorldLayer} from '../engine/render/static-world-layer.mjs';
import {createRigidProPass} from '../rhi/rigid-pro-pass.mjs';
import {createWebGPULocalFog} from '../rhi/webgpu-local-fog.mjs';
import {RIGID_PRO_SURFACE_WGSL} from '../shaders/webgpu/rigid-pro-surface.mjs';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
import {localFogTransmittance} from '../engine/world/local-fog-volume.mjs';
import {decodeHalf} from './helpers/half-float.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {fogScatterReference} from '../tests/helpers/local-fog-scatter-reference.mjs';
import {createForestGrassInstances} from '../engine/render/forest-grass-instances.mjs';
import {createForestGrassPass} from '../rhi/forest-grass-pass.mjs';

const W=512,H=320,sha=b=>createHash('sha256').update(b).digest('hex');
const backgroundSource=`
struct Frame { size:vec4u, camera:vec4f, forward:vec4f, right:vec4f, up:vec4f, optics:vec4f, worldUp:vec4f };
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var colorOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(2) var hitOut:texture_storage_2d<rgba32float,write>;
@group(0) @binding(3) var materialOut:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn backgroundMain(@builtin(global_invocation_id) gid:vec3u){
 if(any(gid.xy>=frame.size.xy)){return;}
 let uv=(vec2f(gid.xy)+.5-.5*vec2f(frame.size.xy))/f32(frame.size.y)*vec2f(1,-1);
 let rd=normalize(frame.forward.xyz+frame.optics.x*(uv.x*frame.right.xyz+uv.y*frame.up.xyz));
 var distance=-1.0;var normal=vec3f(0);var rgb=mix(vec3f(.13,.16,.18),vec3f(.10,.16,.25),clamp(rd.y,0.0,1.0));
 if(rd.y<-.000001){let t=-frame.camera.y/rd.y;if(t>0){distance=t;normal=frame.worldUp.xyz;rgb=vec3f(.035,.045,.025);}}
 var alpha=-1.0;if(distance>0){alpha=log2(1+distance);}
 textureStore(colorOut,gid.xy,vec4f(rgb,alpha));textureStore(hitOut,gid.xy,vec4f(normal,distance));
 textureStore(materialOut,gid.xy,vec4f(0,0,0,-1));
}`;

/** Isolated actual tree mesh and fog, with a synthetic local plane/sky only. */
export async function run([dawn,output,mode]){
 assert.ok(mode===undefined||mode==='close-trunk'||mode==='dense-grass');
 assert.ok(typeof dawn==='string'&&isAbsolute(dawn)&&typeof output==='string'&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,value)=>{const b=typeof value==='string'?Buffer.from(value):Buffer.from(value.buffer??value,value.byteOffset??0,value.byteLength??value.length);
  await writeFile(join(output,name),b,{flag:'wx'});pins[name]={bytes:b.length,sha256:sha(b)};};
 const scope={window:{}};
 for(const name of ['engine/world.js','engine/scene.js','engine/terrain/runtime-patch.js','engine/character/math.js']){
  const source=await readFile(new URL('../'+name,import.meta.url),'utf8');await save('source-'+name.replaceAll('/','__')+'.txt',source);vm.runInNewContext(source,scope,{filename:name});
 }
 for(const name of ['tools/forest-scene-gpu.mjs','engine/game/forest-scene.mjs','engine/render/static-world-layer.mjs',
  'rhi/rigid-pro-pass.mjs','rhi/rigid-surface-pass.mjs','rhi/webgpu-local-fog.mjs','rhi/gpu-buffer-retirement.mjs',
  'shaders/webgpu/rigid-pro-surface.mjs','shaders/webgpu/local-fog-compose.mjs','shaders/webgpu/local-fog-volume.mjs','engine/world/local-fog-volume.mjs'])
  await save('source-'+name.replaceAll('/','__')+'.txt',await readFile(new URL('../'+name,import.meta.url)));
 const apis=scope.window,built=createForestScene({apis,bodyCenter:{x:0,y:0,z:0},bodyRadius:6371000,
  normalize3:apis.EngineWorld.normalize3,sceneSeed:42}),forest=built.forest,mesh=forest.mesh;
 const svg=await readFile(new URL('../assets/forest/palette.svg',import.meta.url),'utf8'),hex=[...svg.matchAll(/fill="#([a-fA-F0-9]{6})"/g)].map(m=>m[1]);assert.equal(hex.length,8);
 const atlasBytes=await readFile(new URL('../'+forest.textureURL,import.meta.url)),atlas=forest.textureURL.endsWith('.png')?PNG.sync.read(atlasBytes):{
  width:8,height:1,data:Uint8Array.from(hex.flatMap(v=>[parseInt(v.slice(0,2),16),parseInt(v.slice(2,4),16),parseInt(v.slice(4,6),16),255]))};
 const palette=atlas.data;await save('actual-atlas.bin',atlasBytes);
 await save('palette.svg',svg);await save('palette-rgba8.bin',palette);
 for(const key of ['positions','normals','uvs','indices'])await save('mesh-'+key+'.bin',mesh[key]);
 const axes=forest.axes,xyz=v=>({x:v[0],y:v[1],z:v[2]}),world=v=>axes[0].map((_,i)=>axes.reduce((s,a,k)=>s+a[i]*v[k],0));
 const pitch=5*Math.PI/180,localForward=[0,-Math.sin(pitch),Math.cos(pitch)],localUp=[0,Math.cos(pitch),Math.sin(pitch)];
 const nearest=forest.trees.reduce((a,b)=>Math.hypot(a.east,a.north)<Math.hypot(b.east,b.north)?a:b);
 const cameraLocal=mode==='close-trunk'?[nearest.east,nearest.groundHeight+2,-nearest.north-1.2]:[0,2,0];
 const view={renderOrigin:{...forest.anchor},camPos:xyz(world(cameraLocal)),camRight:xyz(axes[0]),camUp:xyz(world(localUp)),camForward:xyz(world(localForward)),width:W,height:H,x:0,y:0,viewId:'mono'};
 const sunRaw=world([-.35,.8,-.45]),sunLength=Math.hypot(...sunRaw),frame={fov:80,renderWidth:W,renderHeight:H,resetMotionBlur:true,enableSun:true,sunIntensity:8,sunDir:xyz(sunRaw.map(v=>v/sunLength))};
 if(mode==='dense-grass'){frame.enableAtmosphere=1;frame.atmosphereDensity=1;}
 const sourceRadiance=[0,0,0];
 await save('fixture.json',JSON.stringify({width:W,height:H,sceneSeed:42,anchor:forest.anchor,axes,fog:forest.fog,trees:forest.trees.length,
    vertices:mesh.positions.length/3,triangles:mesh.indices.length/3,view,frame,sourceRadiance,frontFace:'cw',paletteHex:hex,atlasWidth:atlas.width,atlasHeight:atlas.height,mode:mode??'wide'},null,2));
 await save('background.wgsl',backgroundSource);await save('rigid.wgsl',RIGID_PRO_SURFACE_WGSL);await save('fog.wgsl',createLocalFogComposeWGSL());
 const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
 const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice(),owned=[],errors=[];let fog,rigid,layer,ticket,submitted=false,closing=false,scoped=false,failure,result,fogPacket,grass,cover,grassSelection;
  const own=r=>(owned.push(r),r),listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
  device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
  const queueProxy=new Proxy(device.queue,{get(target,key){if(key==='writeBuffer')return(buffer,offset,data,...rest)=>{
   if(buffer.label==='local-fog-frame')fogPacket=Buffer.from(new Uint8Array(data.buffer??data,data.byteOffset??0,data.byteLength));
   return target.writeBuffer(buffer,offset,data,...rest);};const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;}});
  const fogDevice=new Proxy(device,{get(target,key){if(key==='queue')return queueProxy;const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;}});
  try{
   device.pushErrorScope('validation');scoped=true;
   const texture=(label,format,usage)=>own(device.createTexture({label,size:[W,H],format,usage}));
   const usage=GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST;
   const color=texture('forest-hdr','rgba16float',usage),hit=texture('forest-hit','rgba32float',usage),material=texture('forest-material','rgba16float',usage);
   const immutable=texture('background-metric','rgba32float',GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC);
   const emptySceneHit=texture('empty-raster-occlusion','rgba32float',GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST);
   const depth=texture('forest-depth','depth32float',GPUTextureUsage.RENDER_ATTACHMENT);
   const paletteTexture=own(device.createTexture({label:'forest-palette',size:[atlas.width,atlas.height],format:'rgba8unorm-srgb',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
   device.queue.writeTexture({texture:paletteTexture},palette,{bytesPerRow:atlas.width*4},[atlas.width,atlas.height]);
   const sampler=device.createSampler({minFilter:'linear',magFilter:'linear',mipmapFilter:'linear',addressModeU:'repeat',addressModeV:'repeat',maxAnisotropy:8});
   const module=device.createShaderModule({label:'synthetic-local-background',code:backgroundSource});
   const diagnostics=await module.getCompilationInfo();assert.deepEqual(diagnostics.messages.filter(m=>m.type==='error').map(m=>String(m.message)),[]);
   const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'backgroundMain'}});
   const bg=new Float32Array(28);new Uint32Array(bg.buffer).set([W,H,0,0]);bg.set([...cameraLocal,0],4);bg.set(localForward,8);bg.set([1,0,0],12);bg.set(localUp,16);bg[20]=Math.tan(frame.fov*Math.PI/360);bg.set(axes[1],24);
   await save('background-frame.bin',bg);
   const uniform=own(device.createBuffer({size:bg.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(uniform,0,bg);
   const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:uniform}},...([color,hit,material].map((t,i)=>({binding:i+1,resource:t.createView()})))]});
   rigid=await createRigidProPass(device);fog=await createWebGPULocalFog(fogDevice);
   if(mode==='dense-grass'){
    cover=createForestGrassInstances({patch:forest.ground.patch,enabled:true});
    for(let i=0;i<48;i++){cover.beginFrame();grassSelection=cover.select({cameraLocal,forwardLocal:localForward,fovRadians:2*Math.atan(Math.tan(frame.fov*Math.PI/360)*W/H)});}
    grass=createForestGrassPass(device,{enabled:true,staticSunShadows:false});await grass.prepare();
    await save('grass-selection.json',JSON.stringify({instances:grassSelection.instances,draws:grassSelection.tiles.length,triangles:grassSelection.triangles}));
   }
   layer=createStaticWorldLayer({mesh,anchor:['x','y','z'].map(k=>forest.anchor[k]),axes,makeViewProjection:(v,fov,aspect)=>apis.EngineCharacterMath.mat4ViewProjRayMatch(new Float32Array(16),v.camRight,v.camUp,v.camForward,fov,aspect,1)});
   ticket=layer.captureFrame();const [draw]=ticket.createForView(view,frame);await save('rigid-frame.bin',draw.frame);
   const handle=rigid.upload(mesh,paletteTexture.createView(),sampler),groundHandle=rigid.upload(forest.ground.groundMesh,paletteTexture.createView(),sampler);
   const encoder=device.createCommandEncoder({label:'forest-fixture'}),p=encoder.beginComputePass();
   p.setPipeline(pipeline);p.setBindGroup(0,group);p.dispatchWorkgroups(W/8,H/8);p.end();
   encoder.copyTextureToTexture({texture:hit},{texture:immutable},[W,H]);
   const reads={},capture=(name,t,bpp)=>{const buffer=own(device.createBuffer({label:name,size:W*H*bpp,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
    encoder.copyTextureToBuffer({texture:t},{buffer,bytesPerRow:W*bpp},[W,H]);reads[name]=buffer;};
   capture('background-depth.bin',immutable,16);rigid.beginFrame();
   const raster={frame:draw.frame,viewport:{x:0,y:0,width:W,height:H},colorView:color.createView(),hitView:hit.createView(),materialView:material.createView(),sceneHitView:emptySceneHit.createView(),depthView:depth.createView()};
   rigid.encode(encoder,groundHandle,{...raster,clearDepth:true});capture('ground-depth.bin',hit,16);
   rigid.encode(encoder,handle,{...raster,clearDepth:false});
   if(grass){
    capture('before-grass-depth.bin',hit,16);capture('before-grass.bin',color,8);grass.beginFrame();
    grass.encode(encoder,grassSelection,{...raster,colorMap:paletteTexture.createView(),sampler});
   }
   capture('before-fog.bin',color,8);capture('depth.bin',hit,16);capture('material.bin',material,8);
   fog.beginFrame();fog.encode({encoder,color,depth:hit,viewport:{x:0,y:0,width:W,height:H},view,frame,volume:forest.fog,sourceRadiance});
   capture('after-fog.bin',color,8);capture('after-depth.bin',hit,16);capture('after-material.bin',material,8);
   device.queue.submit([encoder.finish()]);submitted=true;ticket.commit();await grass?.afterSubmit(encoder);await fog.afterSubmit(encoder);await device.queue.onSubmittedWorkDone();
   const validation=await device.popErrorScope();scoped=false;assert.equal(validation,null,validation?.message);assert.deepEqual(errors,[]);assert.equal(fogPacket?.length,128);await save('fog-frame.bin',fogPacket);
   const raw={};for(const [name,buffer]of Object.entries(reads)){await buffer.mapAsync(GPUMapMode.READ);try{raw[name]=Buffer.from(new Uint8Array(buffer.getMappedRange()));}finally{buffer.unmap();}await save(name,raw[name]);}
   assert.deepEqual(raw['depth.bin'],raw['after-depth.bin']);assert.deepEqual(raw['material.bin'],raw['after-material.bin']);
   let treePixels=0,grassPixels=0,skyPixels=0,groundPixels=0,changedPixels=0,maxFogError=0;const probes=[];
   const camera=['x','y','z'].map(k=>view.renderOrigin[k]+view.camPos[k]),tan=Math.tan(frame.fov*Math.PI/360);
   for(let i=0;i<W*H;i++){
    const flags=decodeHalf(raw['material.bin'].readUInt16LE(i*8+4)),distance=raw['depth.bin'].readFloatLE(i*16+12);
    const groundDistance=raw['ground-depth.bin'].readFloatLE(i*16+12),isGrass=!!grass&&distance!==raw['before-grass-depth.bin'].readFloatLE(i*16+12),isTree=flags===80&&distance!==groundDistance&&!isGrass;
    assert.ok(Number.isFinite(distance));if(isTree||isGrass){if(isGrass)grassPixels++;else treePixels++;assert.ok(distance>0);const normal=[0,1,2].map(c=>raw['depth.bin'].readFloatLE(i*16+c*4));assert.ok(Math.abs(Math.hypot(...normal)-1)<.002);}
    else{assert.deepEqual(raw['depth.bin'].subarray(i*16,i*16+16),raw['ground-depth.bin'].subarray(i*16,i*16+16));if(distance>0)groundPixels++;else skyPixels++;}
    assert.equal(raw['before-fog.bin'].readUInt16LE(i*8+6),raw['after-fog.bin'].readUInt16LE(i*8+6));
    const before=[0,1,2].map(c=>decodeHalf(raw['before-fog.bin'].readUInt16LE(i*8+c*2))),after=[0,1,2].map(c=>decodeHalf(raw['after-fog.bin'].readUInt16LE(i*8+c*2)));
    assert.ok([...before,...after].every(Number.isFinite));if(before.some((v,c)=>v!==after[c]))changedPixels++;
    const x=i%W,y=Math.floor(i/W);if(x%32===16&&y%32===16){
     const uv=[(x+.5-W/2)/H,(H/2-y-.5)/H],d=world(localForward.map((v,c)=>v+tan*(uv[0]*(c===0?1:0)+uv[1]*localUp[c]))),length=Math.hypot(...d),direction=d.map(v=>v/length);
     const transmission=localFogTransmittance(forest.fog,camera,direction,distance>0?distance:1e7);
     const sun=['x','y','z'].map(k=>frame.sunDir[k]);
     const scatter=fogScatterReference(forest.fog,camera,direction,distance>0?distance:1e7,sun,frame.sunIntensity);
     const expected=before.map((v,c)=>v*transmission+sourceRadiance[c]*(1-transmission)+scatter[c]);
     after.forEach((v,c)=>{const e=Math.abs(v-expected[c]);maxFogError=Math.max(maxFogError,e);assert.ok(e<=.00003+.002*Math.abs(expected[c]),`fog pixel ${x},${y}: ${e}`);});probes.push({x,y,distance,transmission,before,after,expected});
    }
   }
   assert.ok(treePixels>0&&changedPixels>0,'Actual visible tree and fog witnesses required');await save('fog-probes.json',JSON.stringify(probes));
   // Same explicit display transfer for both retained HDR images, without exposure.
   for(const name of ['before','after']){const png=new PNG({width:W,height:H}),b=raw[name+'-fog.bin'];for(let i=0;i<W*H;i++){for(let c=0;c<3;c++){const v=Math.max(0,decodeHalf(b.readUInt16LE(i*8+c*2)));png.data[i*4+c]=Math.round(255*Math.min(1,Math.pow(v/(v+1),.4545)));}png.data[i*4+3]=255;}await save(name+'-fog.png',PNG.sync.write(png));}
   if(grass)assert.ok(grassPixels>1000,'Actual dense near grass must replace ground depth');
   result={executionPassed:true,width:W,height:H,treePixels,...(grass?{grassPixels}:{}),skyPixels,groundPixels,changedPixels,maxFogError,probeCount:probes.length,
    frontFace:'cw',adapter:adapter.info.description,errors,qualityAccepted:false,performanceAccepted:false,ordinaryAccepted:false,
    scope:'Actual isolated dry forest mesh and solar-scattering local fog; synthetic local ground/sky. No planet, browser frame, native parity, tree-shadowed in-scattering or FPS acceptance.',displayTransfer:'pow(max(HDR,0)/(max(HDR,0)+1), .4545); no exposure'};
  }catch(error){failure=error;}
  const cleanup=[];if(ticket&&!submitted)try{ticket.discard();}catch(e){cleanup.push(e);}
  if(grass&&!submitted)cleanup.push(Error('Unsubmitted grass fixture encoder; no successful draw acceptance'));
  try{await device.queue.onSubmittedWorkDone();}catch(e){cleanup.push(e);}
  if(scoped)try{const e=await device.popErrorScope();if(e)cleanup.push(Error(String(e.message)));}catch(e){cleanup.push(e);}
  for(const close of [()=>grass?.dispose(),()=>cover?.dispose(),()=>fog?.dispose(),()=>rigid?.dispose(),()=>layer?.dispose(),...owned.map(r=>()=>r.destroy())])try{await close();}catch(e){cleanup.push(e);}
  closing=true;device.destroy();let timer;try{await Promise.race([device.lost,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Device destroy deadline')),2000);})]);}catch(e){cleanup.push(e);}finally{clearTimeout(timer);device.removeEventListener('uncapturederror',listener);}
  if(failure||cleanup.length)throw new AggregateError([...(failure?[failure]:[]),...cleanup],'Forest fixture failed');assert.deepEqual(errors,[]);
  return {...result,resourcesAfterDispose:0};
 });
 await writeFile(join(output,'report.json'),JSON.stringify({...report,pins},null,2),{flag:'wx'});return report;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)run(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
