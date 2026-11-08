import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
import {PNG} from 'pngjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {buildEarthHouseImageFixture} from './helpers/earth-house-image-fixture.mjs';
import {createDiffuseSkyFieldConsumerWGSL} from '../shaders/webgpu/diffuse-sky-field.mjs';
import {createWebGPUSkyRadianceField} from '../rhi/webgpu-sky-radiance-field.mjs';
import {createWebGPUSkyRadianceInput,skyRadianceInputLayoutDescriptor} from '../rhi/webgpu-sky-radiance-input.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export async function run([dawn,output,variant='baseline',sourceRoot]){
 assert.ok([dawn,output].every(isAbsolute));await mkdir(output);
 assert.ok(['baseline','bounded'].includes(variant));const boundedMode=variant==='bounded';
 const pins={},save=async(name,data)=>{
  const bytes=typeof data==='string'?Buffer.from(data):Buffer.from(data.buffer??data,data.byteOffset??0,data.byteLength??data.length);
  await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};
 };
 const fixture=await buildEarthHouseImageFixture(),{width:W,height:H,geometry,skyFixture:sky}=fixture,N=W*H;
 assert.equal(W,128);assert.equal(H,96);
 await save('fixture.json',JSON.stringify(fixture));await save('frame.bin',fixture.frame);
 for(const path of ['tools/earth-indirect-image-gpu.mjs','tools/helpers/earth-house-image-fixture.mjs','rhi/webgpu-pro-pipelines.js'])
  await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
 let loader=loadRayTransport,selectedSource;
 if(sourceRoot){
  assert.ok(isAbsolute(sourceRoot));
  const git=args=>execFileSync('git',['-C',sourceRoot,...args],{encoding:'utf8',windowsHide:true}).trim();
  assert.equal(git(['status','--porcelain','--untracked-files=no']),'','Selected source must be committed and clean');
  loader=(await import(pathToFileURL(join(sourceRoot,'tests/helpers/ray-transport.mjs')).href)).loadRayTransport;
  const {buildEarthScenePacket}=await import(pathToFileURL(join(sourceRoot,'native/tools/export-earth-scene.mjs')).href);
  const actual=await buildEarthScenePacket();
  assert.deepEqual(JSON.parse(JSON.stringify(actual.geometry)),JSON.parse(JSON.stringify(geometry)));
  assert.deepEqual(actual.render_origin,sky.render_origin);assert.deepEqual(actual.terrain,fixture.terrain);
  const paths=['shaders/webgpu/ray-atmosphere.js','shaders/webgpu/ray-sky.js','shaders/webgpu/ray-shading.js',
   'shaders/webgpu/ray-pass-manifest.js','shaders/webgpu/ray-scene.js','engine/scene.js','rhi/webgpu-pro-pipelines.js'];
  for(const path of paths)await save('selected-'+path.replaceAll('/','__'),await readFile(join(sourceRoot,path)));
  selectedSource={root:sourceRoot,revision:git(['rev-parse','HEAD']),cleanTracked:true,
   authoredGeometryAndTerrainExact:true,scope:'Committed selected shader/scene sources; external QA host, not packaged browser execution.'};
  await save('selected-source.json',JSON.stringify(selectedSource,null,2));
 }
 const h=await loader('glass'),selector=h.window.EngineWgslModuleSelector;
 const contractSource=sourceRoot?await readFile(join(sourceRoot,'rhi/webgpu-pro-pipelines.js'),'utf8'):
  await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
 vm.runInNewContext(contractSource,{window:h.window});
 const contracts=h.window.EngineWebGPUProPipelines.getProResourceContracts();await save('contracts.json',JSON.stringify(contracts));
 const params={maxSpheres:geometry.spheres.length,worldGeometry:true,orbitalGeometry:false,primaryWater:false,
  globalRelief:false,cloudTransport:false,lineLighting:false,pointDiffuseSky:true,physicalIndirect:true};
 const sources={};
 for(const role of ['trace','direct','indirect'])sources[role]=selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(h.ray,role,params),role+'Main');
 let comparisonCode;
 if(boundedMode){
  const {createBoundedSecondaryTerrainWGSL}=await import('./research/bounded-secondary-terrain.mjs');
  const options={selectStageModuleSource:selector.selectStageModuleSource,functionRange:selector.functionRange,
   capabilities:{worldGeometry:true,primaryWater:false,orbitalGeometry:false,globalRelief:false}};
  sources.bounded=createBoundedSecondaryTerrainWGSL({canonical:sources.indirect,...options});
  const probe=`
@group(2) @binding(0) var<storage,read_write> secondaryComparison:array<atomic<u32>>;
@compute @workgroup_size(8,8) fn compareSecondaryMain(@builtin(global_invocation_id) gid:vec3u){
 let p=proPixelCoord(gid);let dims=textureDimensions(gbufHit0);
 if(u32(p.x)>=dims.x||u32(p.y)>=dims.y){return;}
 let hit=loadPrimaryHit(p);if(hit.t<0.0){return;}
 let uv=proScreenUv(p,dims);let ray=proCameraRay(uv,vec2f(0),0.0);
 let pos=uCamPos()+ray*hit.t;let basis=diskBasis(hit.normal);
 let pixel=vec2i(floor(uv*uResolution().y));
 for(var i=0u;i<4u;i++){
  let rd=basis*pathCosineSample(pixel,0u,i);let ro=pos+hit.normal*.045+rd*.015;
  let a=traceScene(ro,rd);let b=traceBoundedSecondarySceneHit(ro,rd,0.0);
  let same=all(bitcast<vec4u>(vec4f(a.t,a.normal))==bitcast<vec4u>(vec4f(b.t,b.normal)))
   &&all(bitcast<vec4u>(vec4f(a.color,a.reflectivity))==bitcast<vec4u>(vec4f(b.color,b.reflectivity)))
   &&all(bitcast<vec4u>(vec4f(a.roughness,a.emission,a.isGravityBody,a.isCharacter))==bitcast<vec4u>(vec4f(b.roughness,b.emission,b.isGravityBody,b.isCharacter)))
   &&all(bitcast<vec4u>(vec4f(a.isRing,a.isWater,a.uv))==bitcast<vec4u>(vec4f(b.isRing,b.isWater,b.uv)))
   &&bitcast<u32>(a.sphereId)==bitcast<u32>(b.sphereId);
  atomicAdd(&secondaryComparison[0],1u);
  if(!same){atomicAdd(&secondaryComparison[1],1u);atomicStore(&secondaryComparison[2],(u32(p.y)*dims.x+u32(p.x))*4u+i);}
  if(a.t<0.0){atomicAdd(&secondaryComparison[3],1u);}
 }
}`;
  comparisonCode=createBoundedSecondaryTerrainWGSL({canonical:h.manifest.buildRayPassWGSL(h.ray,'indirect',{...params,pruneStageFunctions:false})+'\n'+probe,
   ...options,entryPoint:'compareSecondaryMain'});
  await save('comparison.wgsl',comparisonCode);await save('comparison-probe.wgsl',probe);
  await save('source-tools__research__bounded-secondary-terrain.mjs',await readFile(new URL('./research/bounded-secondary-terrain.mjs',import.meta.url)));
 }else{
  sources.legacy=selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(h.ray,'indirect',{...params,physicalIndirect:false}),'indirectMain');
  sources.cached=createDiffuseSkyFieldConsumerWGSL({canonical:sources.indirect,selectStageModuleSource:selector.selectStageModuleSource});
 }
 for(const [role,code]of Object.entries(sources))await save(role+'.wgsl',code);
 const sphereData=new Float32Array(geometry.spheres.length*16),boxData=new Float32Array(geometry.boxes.length*24);
 geometry.spheres.forEach((s,i)=>sphereData.set([...s.center,s.radius,...s.color,s.reflectivity,s.roughness,s.emission,0,0,...s.center,0],i*16));
 geometry.boxes.forEach((b,i)=>boxData.set([...b.center,b.half[0],...b.axis_x,b.half[1],...b.axis_y,b.half[2],...b.axis_z,b.reflectivity,...b.color,b.roughness,b.material_type,0,0,0],i*24));
 const scene=new Map([[1,sphereData],[6,boxData],[7,new Float32Array(16)],[12,new Float32Array(12)],
  [16,new Float32Array(fixture.terrain)],[17,new Float32Array(32)],[18,new Float32Array(16)]]);
 for(const [binding,data]of scene)await save(`binding${binding}.bin`,data);
 const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
 const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});
  assert.ok(adapter&&!adapter.info.isFallbackAdapter&&adapter.limits.maxStorageTexturesPerShaderStage>=6);
  const device=await adapter.requestDevice({requiredFeatures:['timestamp-query'],requiredLimits:{maxStorageTexturesPerShaderStage:6}});
  const owned=[],errors=[];let closing=false,scoped=false,fieldOwner,inputOwner,ticket;
  const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
  const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
  const own=r=>(owned.push(r),r),buffer=(data,usage)=>{
   const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
   if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;
  };
  try{
   device.pushErrorScope('validation');scoped=true;
   const storages=new Map([...scene].map(([b,data])=>[b,buffer(data,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST)]));
   const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
   const texel=new Uint8Array([90,105,65,255]);device.queue.writeTexture({texture:dummy},texel,{bytesPerRow:4},[1,1]);await save('placeholder-material-rgba8.bin',texel);
   const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'}),dummyView=dummy.createView();
   const g0=device.createBindGroupLayout({entries:contracts.sceneLayout});
   const layouts={},groups={},targets=new Map();
   const target=(binding)=>{
    if(!targets.has(binding))targets.set(binding,own(device.createTexture({size:[W,H],format:binding===0?'rgba32float':'rgba16float',
     usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST})));
    return targets.get(binding);
   };
   for(const key of ['primary','shade','indirect']){
    layouts[key]=device.createBindGroupLayout({entries:contracts.layouts[key]});
    groups[key]=device.createBindGroup({layout:layouts[key],entries:contracts.bindings[key].map(binding=>({binding,resource:target(binding).createView()}))});
   }
   const g2=device.createBindGroupLayout(skyRadianceInputLayoutDescriptor()),pipelines={},compileTimes={};
   const compile=async({code,layout,entryPoint})=>{
    const module=device.createShaderModule({code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
    return device.createComputePipelineAsync({layout,compute:{module,entryPoint}});
   };
   for(const [role,code]of Object.entries(sources)){
    const key=role==='trace'?'primary':role==='direct'?'shade':'indirect',start=performance.now();
    pipelines[role]=await compile({code,layout:device.createPipelineLayout({bindGroupLayouts:[g0,layouts[key],...(role==='cached'?[g2]:[])]}),entryPoint:(['legacy','cached','bounded'].includes(role)?'indirect':role)+'Main'});
    compileTimes[role]=performance.now()-start;
   }
   const group0=frame=>{
    const uniform=buffer(frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
    return device.createBindGroup({layout:g0,entries:contracts.sceneLayout.map(({binding})=>({binding,
     resource:binding===0?{buffer:uniform}:storages.has(binding)?{buffer:storages.get(binding)}:binding===2?sampler:dummyView}))});
   };
   const descriptor={enabled:true,indirectEnabled:true,atmosphereEnabled:true,sunEnabled:true,
    bodyId:'earth',modelRevision:'earth-image-v1',bodyCenter:sky.worldCenter,radius:geometry.body_radius,
    anchor:sky.samples[0].worldPosition,east:sky.east,up:sky.up,north:sky.north,sunDirection:fixture.sunDirection,
    sunIntensity:36,atmosphereDensity:1,atmosphereThickness:1,resolution:[64,32]};
   if(!boundedMode){fieldOwner=createWebGPUSkyRadianceField({device,canonical:h.manifest.buildRayPassWGSL(h.ray,'indirect',{...params,pruneStageFunctions:false}),
    selectStageModuleSource:selector.selectStageModuleSource,revision:'earth-image-v1',compile,
    submit:async encoder=>{device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();}});
   fieldOwner.set(descriptor);await fieldOwner.idle();assert.equal(fieldOwner.status().phase,'ready');
   inputOwner=createWebGPUSkyRadianceInput({device,fieldOwner,layout:g2});
   ticket=inputOwner.stage({descriptor,renderOrigin:fixture.renderOrigin,maxDistance:16});assert.ok(ticket?.ready);
   await save('consumer-config.bin',ticket.configuration);}
   const queries=own(device.createQuerySet({type:'timestamp',count:100})),encoder=device.createCommandEncoder();let query=0;
   const dispatch=(role,group)=>{
    const pass=encoder.beginComputePass({timestampWrites:{querySet:queries,beginningOfPassWriteIndex:query++,endOfPassWriteIndex:query++}});
    pass.setPipeline(pipelines[role==='returnReference'?'indirect':role]);pass.setBindGroup(0,group);
    pass.setBindGroup(1,groups[role==='trace'?'primary':role==='direct'?'shade':'indirect']);if(role==='cached')pass.setBindGroup(2,ticket.bindGroup);
    pass.dispatchWorkgroups(W/8,H/8);pass.end();
   };
   const reads={},capture=(name,texture,bpp=8)=>{
    const read=buffer(N*bpp,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
    encoder.copyTextureToBuffer({texture},{buffer:read,bytesPerRow:W*bpp},[W,H]);reads[name]=read;
   };
   const initial=group0(fixture.frame);dispatch('trace',initial);dispatch('direct',initial);
   capture('direct.bin',target(4));capture('hit.bin',target(0),16);
   let secondaryRead;
   if(boundedMode){
    const compareLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}}]});
    const pipeline=await compile({code:comparisonCode,layout:device.createPipelineLayout({bindGroupLayouts:[g0,layouts.indirect,compareLayout]}),entryPoint:'compareSecondaryMain'});
    const initialCounts=new Uint32Array([0,0,0xffffffff,0]);await save('comparison-initial.bin',initialCounts);
    const stats=buffer(initialCounts,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
    const group=device.createBindGroup({layout:compareLayout,entries:[{binding:0,resource:{buffer:stats}}]});
    const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,initial);pass.setBindGroup(1,groups.indirect);pass.setBindGroup(2,group);
    pass.dispatchWorkgroups(W/8,H/8);pass.end();secondaryRead=buffer(16,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
    encoder.copyBufferToBuffer(stats,0,secondaryRead,0,16);reads['comparison-counts.bin']=secondaryRead;
   }
   const order=[];
   for(let tick=0;tick<16;tick++){
    const frame=fixture.frame;frame[3]=tick/60;const group=group0(frame);
    for(const role of boundedMode?['indirect','bounded','returnReference']:tick%2?['cached','indirect','legacy']:['legacy','indirect','cached']){
     encoder.copyTextureToTexture({texture:target(4)},{texture:target(8)},[W,H]);
     dispatch(role,group);const name=`${role}-${tick}.bin`;capture(name,target(9));order.push({role,tick,queryStart:query-2});
    }
   }
   assert.equal(query,100);const resolve=buffer(800,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),queryRead=buffer(800,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
   encoder.resolveQuerySet(queries,0,100,resolve,0);encoder.copyBufferToBuffer(resolve,0,queryRead,0,800);reads['timestamps.bin']=queryRead;
   device.queue.submit([encoder.finish()]);if(ticket){await ticket.submitted();ticket=null;}else await device.queue.onSubmittedWorkDone();
   const validation=await device.popErrorScope();scoped=false;assert.equal(validation,null,validation?.message);assert.deepEqual(errors,[]);
   const raw={};for(const [name,b]of Object.entries(reads)){
    await b.mapAsync(GPUMapMode.READ);try{raw[name]=Buffer.from(new Uint8Array(b.getMappedRange()));}finally{b.unmap();}await save(name,raw[name]);
   }
   let secondaryComparison;
   if(boundedMode){
    const b=raw['comparison-counts.bin'];secondaryComparison={rays:b.readUInt32LE(0),mismatches:b.readUInt32LE(4),mismatchWitness:b.readUInt32LE(8),misses:b.readUInt32LE(12)};
    assert.equal(secondaryComparison.rays,N*4);assert.equal(secondaryComparison.mismatches,0);assert.equal(secondaryComparison.mismatchWitness,0xffffffff);
    assert.ok(secondaryComparison.misses>0&&secondaryComparison.misses<secondaryComparison.rays);
    for(let t=0;t<16;t++){
     assert.deepEqual(raw[`bounded-${t}.bin`],raw[`indirect-${t}.bin`],'Bounded path HDR must remain exact');
     assert.deepEqual(raw[`returnReference-${t}.bin`],raw[`indirect-${t}.bin`],'A/B/A must return identical image');
    }
   }
   const images={};for(const role of boundedMode?['direct','indirect','bounded','returnReference']:['direct','legacy','indirect','cached']){
    const mean=new Float64Array(N*3),frames=role==='direct'?1:16;
    for(let t=0;t<frames;t++){const data=raw[role==='direct'?'direct.bin':`${role}-${t}.bin`];
     for(let i=0;i<N;i++)for(let c=0;c<3;c++){const v=decodeHalf(data.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(v));mean[i*3+c]+=v/frames;}}
    images[role]=mean;await save(role+'-mean-f64.bin',mean);
    const png=new PNG({width:W,height:H});for(let i=0;i<N;i++){
     for(let c=0;c<3;c++){const v=Math.max(0,mean[i*3+c]);png.data[i*4+c]=Math.round(255*Math.pow(v/(1+v),1/2.2));}png.data[i*4+3]=255;}
    await save(role+'.png',PNG.sync.write(png));
   }
   let absolute=0,energy=0,indirectEnergy=0,legacyEnergy=0,positivePixels=0,hitPixels=0;
   for(let i=0;i<N;i++){
    if(raw['hit.bin'].readFloatLE(i*16+12)>0)hitPixels++;
    if([0,1,2].some(c=>images.indirect[i*3+c]>images.direct[i*3+c]+.001))positivePixels++;
    for(let c=0;c<3;c++){
     const j=i*3+c;absolute+=Math.abs((boundedMode?images.bounded[j]:images.cached[j])-images.indirect[j]);energy+=Math.abs(images.indirect[j]);
     indirectEnergy+=images.indirect[j]-images.direct[j];legacyEnergy+=(boundedMode?images.returnReference[j]:images.legacy[j])-images.direct[j];
    }
   }
   assert.ok(hitPixels>100&&positivePixels>100&&indirectEnergy>0);
   const relativeL1=absolute/energy;assert.ok(relativeL1<.02,'Preset selected image relative L1 budget');
   return {executionPassed:true,variant,width:W,height:H,params,compileTimes,order,hitPixels,positivePixels,
    ...(selectedSource?{selectedSource}:{}),...(secondaryComparison?{secondaryComparison}:{}),
    indirectEnergy,...(boundedMode?{referenceReturnEnergy:legacyEnergy}:{legacyEnergy}),relativeL1,errors,ordinaryAccepted:false,qualityAccepted:false,performanceAccepted:false,
    scope:'Actual DEM/factory planet, house, props and canonical trace/direct/indirect kernels; neutral placeholder textures, no astronaut/reflections/optics/atmosphere composite, not frontend graph or FPS acceptance.'};
  }finally{
   try{await device.queue.onSubmittedWorkDone();if(scoped)await device.popErrorScope();}
   finally{
    if(ticket)try{ticket.abort();}catch{}
    await inputOwner?.dispose();await fieldOwner?.dispose();
    for(const resource of owned.reverse())resource.destroy();closing=true;device.destroy();
    let timer;try{await Promise.race([lost,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Device destroy deadline')),2000);})]);}
    finally{clearTimeout(timer);device.removeEventListener('uncapturederror',listener);}
   }
  }
 });
 await writeFile(join(output,'report.json'),JSON.stringify({...result,pins},null,2),{flag:'wx'});return result;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await run(process.argv.slice(2));
