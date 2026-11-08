import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {buildEarthHouseSkyFixture,cpuGeometricSkyReference,geometricSkyVisibility} from './earth-house-sky-fixture.mjs';
import {createWebGPUSkyRadianceField,packSkyRadianceFieldBake} from '../rhi/webgpu-sky-radiance-field.mjs';
import {createWebGPUSkyRadianceInput,skyRadianceInputLayoutDescriptor} from '../rhi/webgpu-sky-radiance-input.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const probe=`
struct HouseSkyRay { origin:vec4f, direction:vec4f }
@group(1) @binding(10) var<storage,read> houseSkyRays:array<HouseSkyRay>;
@group(1) @binding(11) var<storage,read_write> houseSkyResults:array<vec4f>;
@compute @workgroup_size(32) fn houseSkyMain(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;
 if(i>=arrayLength(&houseSkyRays)){return;}
 let ro=houseSkyRays[i].origin.xyz;
 let rd=normalize(houseSkyRays[i].direction.xyz);
 var visible=1.0;
 for(var b=0;b<boxCount();b=b+1){
  if(intersectBox(ro,rd,boxes[b]).t>0.0){visible=0.0;break;}
 }
 for(var s=0;s<sphereCount();s=s+1){
  if(spheres[s].centerRadius.w>0.0 && intersectSphere(ro,rd,spheres[s].centerRadius.xyz,spheres[s].centerRadius.w)>0.0){visible=0.0;break;}
 }
 let sky=getDiffuseSkyColorAt(ro,rd);
 houseSkyResults[2u*i]=vec4f(sky*visible,visible);
 houseSkyResults[2u*i+1u]=vec4f(sky,1.0);
}`;

/** Actual authored geometry and atmosphere; direct sky only, not full path transport. */
export async function run([dawn,output,fixturePath,mode='dense']){
 assert.ok([dawn,output].every(p=>typeof p==='string'&&isAbsolute(p)));
 assert.ok(['dense','field','owner','consumer'].includes(mode));
 const fieldMode=mode!=='dense',ownerMode=mode==='owner'||mode==='consumer',consumerMode=mode==='consumer';
 if(fixturePath)assert.ok(isAbsolute(fixturePath));
 let fixtureBytes;
 if(fixturePath)fixtureBytes=await readFile(fixturePath);
 else{
  const actual=await buildEarthHouseSkyFixture({directionCount:1024}),reference=cpuGeometricSkyReference(actual);
  const sun=actual.up.map((v,i)=>v*.82+actual.east[i]*.35+actual.north[i]*.45),length=Math.hypot(...sun);
  const generatedRays=actual.samples.flatMap((s,index)=>actual.directions.map((d,j)=>({position:s.position,direction:d.direction,
    sample_index:index,weight:d.weight,expected_visible:reference[index].visible[j]})));
  if(consumerMode)for(let i=0;i<16;i++){
   const upper=actual.directions[i*64].direction,mu=upper.reduce((sum,v,j)=>sum+v*actual.up[j],0);
   const direction=upper.map((v,j)=>v-2*mu*actual.up[j]),position=actual.samples[0].position;
   generatedRays.push({position,direction,sample_index:0,weight:0,lowerHemisphereControl:true,
    expected_visible:geometricSkyVisibility(actual.geometry,position,direction)});
  }
  fixtureBytes=Buffer.from(JSON.stringify({...actual,sun_direction:sun.map(v=>v/length),reference,rays:generatedRays}));
 }
 const fixture=JSON.parse(fixtureBytes);
 assert.ok(fixture.geometry?.boxes?.length&&fixture.geometry?.spheres?.length);
 assert.ok(Array.isArray(fixture.rays)&&fixture.rays.length>0&&fixture.rays.length<=65536);
 const {geometry,render_origin:origin}=fixture;
 assert.ok(origin.length===3&&origin.every(Number.isFinite));
 assert.ok(Number.isFinite(geometry.body_radius)&&geometry.body_radius>0);
 assert.equal(fixture.player_index,-1,'Fixture must remove the player collision proxy, not use it as a visual caster');
 assert.equal(fixture.provenance?.playerCollisionSphereExcluded,true);
 await mkdir(output);
 const pins={},save=async(name,data)=>{
  const bytes=typeof data==='string'?Buffer.from(data):Buffer.from(data.buffer??data,data.byteOffset??0,data.byteLength??data.length);
  await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};
 };
 await save('fixture.json',fixtureBytes);
 await save('tool-source.mjs',await readFile(new URL('./earth-house-sky-gpu.mjs',import.meta.url)));
 if(ownerMode)for(const path of ['rhi/webgpu-sky-radiance-field.mjs','engine/render/sky-radiance-field-state.mjs','shaders/webgpu/diffuse-sky-field.mjs'])
  await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
 if(consumerMode)await save('source-rhi__webgpu-sky-radiance-input.mjs',await readFile(new URL('../rhi/webgpu-sky-radiance-input.mjs',import.meta.url)));
 const params={maxSpheres:geometry.spheres.length,worldGeometry:true,primaryWater:false,orbitalGeometry:false,
  globalRelief:false,cloudTransport:false,lineLighting:false,pointDiffuseSky:true,physicalIndirect:true,pruneStageFunctions:false};
 const h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
 const canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',params);
 await save('canonical.wgsl',canonical);await save('probe.wgsl',probe);
 const select=(source,entry)=>{
 let code=selector.selectStageModuleSource(source,entry);
 for(const [declaration,name]of [...code.matchAll(/^@group\(1\) @binding\(\d+\) var (\w+): texture_storage_2d<[^;]+;\r?\n/gm)]){
  if(name==='houseSkyFieldWrite')continue;
  assert.ok(['gbufHit0','gbufHit1','gbufHit2','gbufHit3','litColor','fxScratch','fxTemp'].includes(name),'Unknown MRT');
  assert.equal((code.match(new RegExp('\\b'+name+'\\b','g'))??[]).length,1,'Referenced MRT');
  code=code.replace(declaration,'');
 }
 assert.doesNotMatch(code,/@group\(1\) @binding\([0-9]\)/);
 return code;
 };
 let code=select(canonical+'\n'+probe,'houseSkyMain');
 for(const name of ['intersectBox','intersectSphere','getDiffuseSkyColorAt','integrateAtmosphereSegmentAt','heightAboveGravityBody'])
  assert.equal(selector.functionRange(code,name).text,selector.functionRange(canonical,name).text,name);
 const denseCode=code;let bakeCode,fieldConfig;
 const fieldSize=[64,32];
 if(fieldMode){
  const {createDiffuseSkyFieldWGSL}=await import('../shaders/webgpu/diffuse-sky-field.mjs');
  const fieldSource=createDiffuseSkyFieldWGSL();
  const config=`struct HouseSkyFieldConfig { origin:vec4f, east:vec4f, up:vec4f, north:vec4f }
@group(1) @binding(13) var<uniform> houseSkyFieldConfig:HouseSkyFieldConfig;`;
  const bake=`${config}
@group(1) @binding(12) var houseSkyFieldWrite:texture_storage_2d<rgba32float,write>;
@compute @workgroup_size(8,8) fn bakeHouseSkyField(@builtin(global_invocation_id) id:vec3u){
 let size=textureDimensions(houseSkyFieldWrite);
 if(any(id.xy>=size)){return;}
 let rd=diffuseSkyFieldDirection(id.xy,size,houseSkyFieldConfig.east.xyz,houseSkyFieldConfig.up.xyz,houseSkyFieldConfig.north.xyz);
 textureStore(houseSkyFieldWrite,vec2i(id.xy),vec4f(getDiffuseSkyColorAt(houseSkyFieldConfig.origin.xyz,rd),1.0));
}`;
  bakeCode=select(canonical+'\n'+fieldSource+'\n'+bake,'bakeHouseSkyField');
  const lookup=`${config}
@group(1) @binding(12) var houseSkyFieldRead:texture_2d<f32>;\n`+probe.replace('getDiffuseSkyColorAt(ro,rd)',
   'diffuseSkyFieldSample(houseSkyFieldRead,rd,houseSkyFieldConfig.east.xyz,houseSkyFieldConfig.up.xyz,houseSkyFieldConfig.north.xyz)');
  if(consumerMode){
   const {createDiffuseSkyFieldConsumerWGSL}=await import('../shaders/webgpu/diffuse-sky-field.mjs');
   code=createDiffuseSkyFieldConsumerWGSL({canonical:canonical+'\n'+probe,selectStageModuleSource:select,entryPoint:'houseSkyMain'});
  }else code=select(canonical+'\n'+fieldSource+'\n'+lookup,'houseSkyMain');
  if(!consumerMode)assert.ok(!code.includes('fn integrateAtmosphere'),'Lookup must not retain expensive integration');
  for(const name of ['getDiffuseSkyColorAt','integrateAtmosphereSegmentAt','heightAboveGravityBody'])
   assert.equal(selector.functionRange(bakeCode,name).text,selector.functionRange(canonical,name).text,name);
  fieldConfig=new Float32Array(16);fieldConfig.set(fixture.samples[0].position);fieldConfig.set(fixture.east,4);
  fieldConfig.set(fixture.up,8);fieldConfig.set(fixture.north,12);
  await save('field-config.bin',fieldConfig);await save('field-helper.wgsl',fieldSource);
  await save('bake.wgsl',bakeCode);await save('reference.wgsl',denseCode);
 }
 await save('executed.wgsl',code);
 const u=new Float32Array(128),sun=fixture.sun_direction;
 assert.ok(sun?.length===3&&sun.every(Number.isFinite)&&Math.abs(Math.hypot(...sun)-1)<1e-8);
 u.set([1,1,0,0]);u[7]=60;u[11]=4;u[27]=geometry.spheres.length;u[31]=geometry.boxes.length;
 u.set([...sun,36],40);u.set([1,.00465,1,1],44);u[48]=1;
 u.set([...origin.map(v=>-v),Math.hypot(...origin)-geometry.body_radius],56);
 u.set(origin,60);u[89]=geometry.body_radius;u[119]=-1;
 const spheres=new Float32Array(geometry.spheres.length*16);
 geometry.spheres.forEach((s,i)=>spheres.set([...s.center,s.radius],i*16));
 const boxes=new Float32Array(geometry.boxes.length*24);
 geometry.boxes.forEach((b,i)=>boxes.set([...b.center,b.half[0],...b.axis_x,b.half[1],...b.axis_y,b.half[2],...b.axis_z,0,...b.color,b.roughness,0,0,0,0],i*24));
 const rays=new Float32Array(fixture.rays.length*8);
 fixture.rays.forEach((r,i)=>{
  assert.ok(r.position?.length===3&&r.direction?.length===3&&[...r.position,...r.direction].every(Number.isFinite));
  assert.ok(Math.abs(Math.hypot(...r.direction)-1)<1e-8);
  rays.set(r.position,i*8);rays.set(r.direction,i*8+4);
 });
 const scene=new Map([[0,u],[1,spheres],[6,boxes],[7,new Float32Array(16)],[12,new Float32Array(12)],
  [16,new Float32Array(128)],[17,new Float32Array(32)]]);
 for(const [binding,data]of scene)await save(`binding${binding}.bin`,data);
 await save('rays.bin',rays);
 const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
 const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});
  assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  if(fieldMode)assert.ok(adapter.features.has('timestamp-query'),'GPU timestamps required for field comparison');
  const device=await adapter.requestDevice({requiredFeatures:fieldMode?['timestamp-query']:[]}),owned=[],errors=[];
  let closing=false,scoped=false,ownerAdapter=null,ownerLease=null,ownerChecks=null;
  let inputBridge=null,inputTickets=[],consumerChecks=null;
  const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
  const onError=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',onError);
  const own=r=>(owned.push(r),r),buffer=(data,usage)=>{
   const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
   if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;
  };
  try{
   device.pushErrorScope('validation');scoped=true;
   const buffers=new Map([...scene].map(([b,data])=>[b,buffer(data,(b===0?GPUBufferUsage.UNIFORM:GPUBufferUsage.STORAGE)|GPUBufferUsage.COPY_DST)]));
   const texture=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING}));
   const view=texture.createView(),sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
   const g0=device.createBindGroupLayout({entries:Array.from({length:18},(_,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,
    ...(buffers.has(binding)?{buffer:{type:binding===0?'uniform':'read-only-storage'}}:binding===2?{sampler:{type:'filtering'}}:{texture:{sampleType:'float'}})}))});
   const baseEntries=[{binding:10,visibility:GPUShaderStage.COMPUTE,buffer:{type:'read-only-storage'}},
    {binding:11,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}}];
   const configEntry={binding:13,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform'}};
   const g1=device.createBindGroupLayout({entries:[...baseEntries,...(fieldMode?[
    {binding:12,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:'unfilterable-float'}},configEntry]:[])]});
   const consumerLayout=consumerMode?device.createBindGroupLayout(skyRadianceInputLayoutDescriptor()):null;
   const compile=async(source,layout,entryPoint,extra=[])=>{
    const started=performance.now(),module=device.createShaderModule({code:source});
    const diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:String(m.message)}));
    assert.deepEqual(diagnostics.filter(m=>m.type==='error'),[]);
    const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[g0,layout,...extra]}),compute:{module,entryPoint}});
    return {pipeline,compileMs:performance.now()-started,diagnostics};
   };
   const {pipeline,compileMs,diagnostics}=await compile(code,g1,'houseSkyMain',consumerMode?[consumerLayout]:[]);
   const input=buffer(rays,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
   const outputBuffer=buffer(new Float32Array(fixture.rays.length*8).fill(NaN),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
   const readback=buffer(fixture.rays.length*32,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
   const group0=device.createBindGroup({layout:g0,entries:Array.from({length:18},(_,binding)=>({binding,resource:buffers.has(binding)?{buffer:buffers.get(binding)}:binding===2?sampler:view}))});
   let field,configBuffer,bakePipeline,bakeGroup,referencePipeline,referenceGroup,referenceOutput,referenceRead,queries,queryResolve,queryRead,fieldRead;
   let referenceCompileMs,bakeCompileMs,consumerDescriptor,consumerInput;
   if(fieldMode){
    if(ownerMode){
     const descriptor={enabled:true,indirectEnabled:true,atmosphereEnabled:true,sunEnabled:true,
      bodyId:'earth',modelRevision:'sky-component-v1',bodyCenter:fixture.worldCenter,radius:geometry.body_radius,
      anchor:fixture.samples[0].position.map((v,i)=>v+fixture.renderOrigin[i]),
      east:fixture.east,up:fixture.up,north:fixture.north,sunDirection:sun,sunIntensity:36,
      atmosphereDensity:1,atmosphereThickness:1,resolution:fieldSize};
     ownerAdapter=createWebGPUSkyRadianceField({device,canonical,selectStageModuleSource:selector.selectStageModuleSource,
      revision:'sky-component-v1',copySource:true,
      compile:async({code,layout,entryPoint})=>{
       await save('owner-bake.wgsl',code);
       const module=device.createShaderModule({code});
       assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
       return device.createComputePipelineAsync({layout,compute:{module,entryPoint}});
      },
      submit:async encoder=>{device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();},
     });
     const capture=async(resource,name)=>{
      const read=buffer(fieldSize[0]*fieldSize[1]*16,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      const encoder=device.createCommandEncoder();encoder.copyTextureToBuffer({texture:resource.texture},
       {buffer:read,bytesPerRow:fieldSize[0]*16},fieldSize);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
      await read.mapAsync(GPUMapMode.READ);let bytes;
      try{bytes=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
      await save(name,bytes);return bytes;
     };
     const packed=packSkyRadianceFieldBake(descriptor);
     await save('owner-frame.bin',packed.frame);await save('owner-config.bin',packed.config);
     ownerAdapter.set(descriptor);assert.equal(ownerAdapter.acquire(descriptor),null);await ownerAdapter.idle();
     const first=ownerAdapter.acquire(descriptor);assert.ok(first,'Actual owner field must be ready');
     const firstBytes=await capture(first.resource,'owner-first-field.bin');
     const dimmer={...descriptor,sunIntensity:18};ownerAdapter.set(dimmer);
     assert.equal(ownerAdapter.acquire(descriptor),null);await ownerAdapter.idle();
     const second=ownerAdapter.acquire(dimmer);assert.ok(second);
     const secondBytes=await capture(second.resource,'owner-dimmer-field.bin');
     for(let i=0;i<firstBytes.length;i+=16)for(let c=0;c<3;c++)
      assert.equal(secondBytes.readFloatLE(i+c*4),firstBytes.readFloatLE(i+c*4)*.5,'Actual Sun intensity invalidation');
     const moved={...descriptor,anchor:descriptor.anchor.map((v,i)=>v+descriptor.up[i]*1000)};
     ownerAdapter.set(moved);assert.equal(ownerAdapter.acquire(dimmer),null);await ownerAdapter.idle();
     const third=ownerAdapter.acquire(moved);assert.ok(third);
     const movedBytes=await capture(third.resource,'owner-moved-field.bin');
     assert.notDeepEqual(movedBytes,firstBytes,'Moving the physical anchor must recompute atmospheric radiance');
     await save('owner-moved-frame.bin',packSkyRadianceFieldBake(moved).frame);
     ownerAdapter.set({...descriptor,atmosphereEnabled:false});assert.equal(ownerAdapter.acquire(dimmer),null);
     assert.equal(ownerAdapter.status().phase,'disabled');assert.equal(ownerAdapter.status().liveResources,3,'Three GPU consumer leases fill the resource cap');
     first.release();second.release();third.release();await ownerAdapter.idle();
     assert.equal(ownerAdapter.status().textureRetirements,3);
     ownerAdapter.set(descriptor);await ownerAdapter.idle();ownerLease=ownerAdapter.acquire(descriptor);assert.ok(ownerLease);
     const returned=await capture(ownerLease.resource,'owner-return-field.bin');assert.deepEqual(returned,firstBytes);
     field=ownerLease.resource.texture;ownerChecks={sunHalfExact:true,anchorMovementChangesRadiance:true,
      offDropsAdmission:true,returnExact:true,statusBeforeDispose:ownerAdapter.status()};
     consumerDescriptor=descriptor;
    }else field=own(device.createTexture({size:fieldSize,format:'rgba32float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC}));
    configBuffer=buffer(fieldConfig,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
    const bakeLayout=device.createBindGroupLayout({entries:[{binding:12,visibility:GPUShaderStage.COMPUTE,
     storageTexture:{access:'write-only',format:'rgba32float'}},configEntry]});
    const baked=await compile(bakeCode,bakeLayout,'bakeHouseSkyField');bakePipeline=baked.pipeline;bakeCompileMs=baked.compileMs;
    bakeGroup=device.createBindGroup({layout:bakeLayout,entries:[{binding:12,resource:field.createView()},{binding:13,resource:{buffer:configBuffer}}]});
    const referenceLayout=device.createBindGroupLayout({entries:baseEntries});
    const compiled=await compile(denseCode,referenceLayout,'houseSkyMain');referencePipeline=compiled.pipeline;referenceCompileMs=compiled.compileMs;
    referenceOutput=buffer(new Float32Array(fixture.rays.length*8).fill(NaN),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
    referenceRead=buffer(fixture.rays.length*32,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
    referenceGroup=device.createBindGroup({layout:referenceLayout,entries:[{binding:10,resource:{buffer:input}},{binding:11,resource:{buffer:referenceOutput}}]});
    queries=own(device.createQuerySet({type:'timestamp',count:50}));
    queryResolve=buffer(50*8,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC);
    queryRead=buffer(50*8,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
    fieldRead=buffer(fieldSize[0]*fieldSize[1]*16,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
   }
   const group1=device.createBindGroup({layout:g1,entries:[{binding:10,resource:{buffer:input}},{binding:11,resource:{buffer:outputBuffer}},
    ...(fieldMode?[{binding:12,resource:field.createView()},{binding:13,resource:{buffer:configBuffer}}]:[])]});
   if(consumerMode){
    inputBridge=createWebGPUSkyRadianceInput({device,fieldOwner:ownerAdapter,layout:consumerLayout});
    consumerInput=inputBridge.stage({descriptor:consumerDescriptor,renderOrigin:fixture.renderOrigin,maxDistance:.001});
    assert.ok(consumerInput?.ready);inputTickets.push(consumerInput);
    await save('consumer-config.bin',consumerInput.configuration);
   }
   const encoder=device.createCommandEncoder();
   const dispatch=(selected,group,index,workgroups,repetitions=1)=>{
    const pass=encoder.beginComputePass({...(queries?{timestampWrites:{querySet:queries,beginningOfPassWriteIndex:index,endOfPassWriteIndex:index+1}}:{})});
    pass.setPipeline(selected);pass.setBindGroup(0,group0);pass.setBindGroup(1,group);
    if(consumerMode&&selected===pipeline)pass.setBindGroup(2,consumerInput.bindGroup);
    for(let i=0;i<repetitions;i++)pass.dispatchWorkgroups(...workgroups);pass.end();
   };
   if(fieldMode){
    if(ownerMode){const empty=encoder.beginComputePass({timestampWrites:{querySet:queries,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}});empty.end();}
    else dispatch(bakePipeline,bakeGroup,0,[Math.ceil(fieldSize[0]/8),Math.ceil(fieldSize[1]/8)],32);
    for(let round=0;round<12;round++)for(const leg of (round%2===0?[0,1]:[1,0]))
     dispatch(leg?pipeline:referencePipeline,leg?group1:referenceGroup,2+round*4+leg*2,[Math.ceil(fixture.rays.length/32)],128);
    encoder.copyBufferToBuffer(referenceOutput,0,referenceRead,0,fixture.rays.length*32);
    encoder.resolveQuerySet(queries,0,50,queryResolve,0);encoder.copyBufferToBuffer(queryResolve,0,queryRead,0,50*8);
    encoder.copyTextureToBuffer({texture:field},{buffer:fieldRead,bytesPerRow:fieldSize[0]*16},fieldSize);
   }else dispatch(pipeline,group1,0,[Math.ceil(fixture.rays.length/32)]);
   encoder.copyBufferToBuffer(outputBuffer,0,readback,0,fixture.rays.length*32);
   device.queue.submit([encoder.finish()]);
   if(consumerMode)await consumerInput.submitted();else await device.queue.onSubmittedWorkDone();
   const validation=await device.popErrorScope();scoped=false;assert.equal(validation,null,validation?.message);assert.deepEqual(errors,[]);
   await readback.mapAsync(GPUMapMode.READ);let raw;
   try{raw=Buffer.from(new Uint8Array(readback.getMappedRange()));}finally{readback.unmap();}
   await save('results.bin',raw);
   let fieldComparison;
   if(fieldMode){
    const mapped=async(b,name)=>{await b.mapAsync(GPUMapMode.READ);let bytes;
     try{bytes=Buffer.from(new Uint8Array(b.getMappedRange()));}finally{b.unmap();}await save(name,bytes);return bytes;};
    const reference=await mapped(referenceRead,'reference-results.bin'),timestamps=await mapped(queryRead,'timestamps.bin');
    const fieldBytes=await mapped(fieldRead,'field-rgba32.bin');
    const timings=Array.from({length:25},(_,i)=>Number(timestamps.readBigUInt64LE((i*2+1)*8)-timestamps.readBigUInt64LE(i*16))/1e6);
    const errorsBySample=fixture.samples.map(s=>({name:s.name,reference:[0,0,0],cached:[0,0,0]}));
    let maxRayAbsoluteError=0;
    fixture.rays.forEach((r,i)=>{
     assert.equal(raw.readFloatLE(i*32+12),reference.readFloatLE(i*32+12),'Cache must not alter geometric visibility');
     for(let c=0;c<3;c++){
      const exact=reference.readFloatLE(i*32+c*4),cached=raw.readFloatLE(i*32+c*4);
      assert.ok(Number.isFinite(exact)&&Number.isFinite(cached));maxRayAbsoluteError=Math.max(maxRayAbsoluteError,Math.abs(exact-cached));
      errorsBySample[r.sample_index].reference[c]+=exact*r.weight;errorsBySample[r.sample_index].cached[c]+=cached*r.weight;
     }
    });
    for(const sample of errorsBySample){
     sample.relative=sample.cached.map((value,c)=>Math.abs(value-sample.reference[c])/Math.max(sample.reference[c],1e-8));
     assert.ok(sample.relative.every(v=>v<.02),'Selected receiver sky error exceeds preset2% budget');
    }
    for(let i=0;i<fieldBytes.length;i+=4)assert.ok(Number.isFinite(fieldBytes.readFloatLE(i)));
    if(consumerMode){
     device.pushErrorScope('validation');scoped=true;
     const lower=fixture.rays.flatMap((r,i)=>r.lowerHemisphereControl?[i]:[]);
     assert.equal(lower.length,16);let nonzeroLower=0;
     for(const i of lower){
      assert.deepEqual(raw.subarray(i*32,i*32+32),reference.subarray(i*32,i*32+32),'Lower hemisphere exact fallback');
      if([0,1,2].some(c=>reference.readFloatLE(i*32+16+c*4)>1e-8))nonzeroLower++;
     }
     assert.ok(nonzeroLower>0,'Black lower-hemisphere sentinel must fail this control');
     // Every original receiver beyond the tiny admitted anchor domain uses
     // canonical transport; this is not a three-point spatial reuse claim.
     for(let i=1024;i<3072;i++)assert.deepEqual(raw.subarray(i*32,i*32+32),reference.subarray(i*32,i*32+32));
     for(const control of ['unready','outside','atmosphere-off']){
      const ticket=inputBridge.stage({descriptor:control==='unready'?{...consumerDescriptor,sunIntensity:37}:consumerDescriptor,
       renderOrigin:control==='outside'?fixture.renderOrigin.map((v,i)=>v+fixture.up[i]*1000):fixture.renderOrigin,maxDistance:.001});
      assert.ok(ticket);inputTickets.push(ticket);
      assert.equal(ticket.ready,control!=='unready');await save(`consumer-${control}-config.bin`,ticket.configuration);
      let selectedGroup0=group0;
      if(control==='atmosphere-off'){
       const off=new Float32Array(u);off[46]=0;await save('consumer-off-frame.bin',off);
       const uniform=buffer(off,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
       selectedGroup0=device.createBindGroup({layout:g0,entries:Array.from({length:18},(_,binding)=>({binding,
        resource:binding===0?{buffer:uniform}:buffers.has(binding)?{buffer:buffers.get(binding)}:binding===2?sampler:view}))});
      }
      const read=buffer(fixture.rays.length*32,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST),encoder=device.createCommandEncoder();
      const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,selectedGroup0);pass.setBindGroup(1,group1);pass.setBindGroup(2,ticket.bindGroup);
      pass.dispatchWorkgroups(Math.ceil(fixture.rays.length/32));pass.end();encoder.copyBufferToBuffer(outputBuffer,0,read,0,fixture.rays.length*32);
      device.queue.submit([encoder.finish()]);await ticket.submitted();const controlBytes=await mapped(read,`consumer-${control}-results.bin`);
      if(control==='atmosphere-off')for(let i=0;i<fixture.rays.length;i++)for(const c of [0,1,2,4,5,6])assert.equal(controlBytes.readFloatLE(i*32+c*4),0);
      else assert.deepEqual(controlBytes,reference,'Exact transport on unavailable/outside-domain field');
     }
     consumerChecks={nonzeroLowerWitnesses:nonzeroLower,lowerCount:16,deepAndExteriorFallbackExact:true,
      unreadyFallbackExact:true,outsideFallbackExact:true,atmosphereOffZero:true,statusBeforeDispose:inputBridge.status()};
     const validation=await device.popErrorScope();scoped=false;assert.equal(validation,null,validation?.message);assert.deepEqual(errors,[]);
    }
    fieldComparison={fieldSize,anchor:fixture.samples[0].position,bakeCompileMs,referenceCompileMs,
     repetitions:{bake:ownerMode?0:32,transport:128},rawGpuSpansMs:timings,
     bakeGpuMs:ownerMode?null:timings[0]/32,referenceGpuMs:Array.from({length:12},(_,i)=>timings[1+i*2]/128),cachedGpuMs:Array.from({length:12},(_,i)=>timings[2+i*2]/128),
     errorsBySample,maxRayAbsoluteError,scope:'Selected daytime local receivers only; no global interpolation or amortized whole-frame speedup claim.'};
   }
   const rows=fixture.rays.map((_,i)=>Array.from({length:8},(_,c)=>raw.readFloatLE(i*32+c*4)));
   assert.ok(rows.flat().every(Number.isFinite));
   for(const row of rows){assert.ok(row[3]===0||row[3]===1);for(let c=0;c<3;c++)assert.equal(row[c],row[c+4]*row[3]);}
   const mismatches=rows.flatMap((row,i)=>row[3]===Number(fixture.rays[i].expected_visible)?[]:[i]);
   assert.deepEqual(mismatches,[],'Production GPU and independent authored geometry visibility differ');
   const samples=fixture.samples.map((s,index)=>{
    const total=[0,0,0],open=[0,0,0];let visibility=0,count=0;
    rows.forEach((r,i)=>{if(fixture.rays[i].sample_index!==index)return;
     const weight=fixture.rays[i].weight;visibility+=r[3]*weight;count++;
     for(let c=0;c<3;c++){total[c]+=r[c]*weight;open[c]+=r[c+4]*weight;}
    });
    assert.ok(count>0&&total.some(v=>v>0)&&open.every(v=>v>0));
    return {name:s.name,count,cosineVisibility:visibility,unitAlbedoDiffuseRadiance:total,unoccludedDiffuseRadiance:open};
   });
   assert.ok(samples[0].cosineVisibility>samples[1].cosineVisibility,'Doorway must expose more cosine-weighted sky than deep interior');
   return {executionPassed:true,params,mode,compileMs,diagnostics,errors,rows,samples,mismatches,...(fieldComparison?{fieldComparison}:{}),...(ownerChecks?{ownerChecks}:{}),...(consumerChecks?{consumerChecks}:{}),ordinaryAccepted:false,performanceAccepted:false,
    scope:'Direct scattered sky through actual authored boxes/spheres; no astronaut mesh, terrain occlusion, secondary surface bounces, direct solar or full-frame acceptance.'};
  }finally{
   try{await device.queue.onSubmittedWorkDone();if(scoped){const e=await device.popErrorScope();if(e)errors.push(e.message);}}
   finally{
    if(inputBridge){for(const ticket of inputTickets)try{ticket.abort();}catch{}await inputBridge.dispose();
     if(consumerChecks)consumerChecks.statusAfterDispose=inputBridge.status();}
    if(ownerAdapter){ownerLease?.release();await ownerAdapter.dispose();
     if(ownerChecks)ownerChecks.statusAfterDispose=ownerAdapter.status();}
    for(const resource of owned.reverse())resource.destroy();closing=true;device.destroy();
    let timer;try{await Promise.race([lost,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Device destruction deadline')),2000);})]);}
    finally{clearTimeout(timer);device.removeEventListener('uncapturederror',onError);}
    assert.deepEqual(errors,[]);
   }
  }
 });
 await writeFile(join(output,'report.json'),JSON.stringify({...result,pins},null,2),{flag:'wx'});
 return result;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await run(process.argv.slice(2));
