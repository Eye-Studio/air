import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {buildEarthHouseSkyFixture,cpuGeometricSkyReference} from './earth-house-sky-fixture.mjs';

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
 assert.ok(mode==='dense'||mode==='field');const fieldMode=mode==='field';
 if(fixturePath)assert.ok(isAbsolute(fixturePath));
 let fixtureBytes;
 if(fixturePath)fixtureBytes=await readFile(fixturePath);
 else{
  const actual=await buildEarthHouseSkyFixture({directionCount:1024}),reference=cpuGeometricSkyReference(actual);
  const sun=actual.up.map((v,i)=>v*.82+actual.east[i]*.35+actual.north[i]*.45),length=Math.hypot(...sun);
  fixtureBytes=Buffer.from(JSON.stringify({...actual,sun_direction:sun.map(v=>v/length),reference,
   rays:actual.samples.flatMap((s,index)=>actual.directions.map((d,j)=>({position:s.position,direction:d.direction,
    sample_index:index,weight:d.weight,expected_visible:reference[index].visible[j]})))}));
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
  code=select(canonical+'\n'+fieldSource+'\n'+lookup,'houseSkyMain');
  assert.ok(!code.includes('fn integrateAtmosphere'),'Lookup must not retain expensive integration');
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
  let closing=false,scoped=false;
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
   const compile=async(source,layout,entryPoint)=>{
    const started=performance.now(),module=device.createShaderModule({code:source});
    const diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:String(m.message)}));
    assert.deepEqual(diagnostics.filter(m=>m.type==='error'),[]);
    const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[g0,layout]}),compute:{module,entryPoint}});
    return {pipeline,compileMs:performance.now()-started,diagnostics};
   };
   const {pipeline,compileMs,diagnostics}=await compile(code,g1,'houseSkyMain');
   const input=buffer(rays,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
   const outputBuffer=buffer(new Float32Array(fixture.rays.length*8).fill(NaN),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
   const readback=buffer(fixture.rays.length*32,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
   const group0=device.createBindGroup({layout:g0,entries:Array.from({length:18},(_,binding)=>({binding,resource:buffers.has(binding)?{buffer:buffers.get(binding)}:binding===2?sampler:view}))});
   let field,configBuffer,bakePipeline,bakeGroup,referencePipeline,referenceGroup,referenceOutput,referenceRead,queries,queryResolve,queryRead,fieldRead;
   let referenceCompileMs,bakeCompileMs;
   if(fieldMode){
    field=own(device.createTexture({size:fieldSize,format:'rgba32float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC}));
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
   const encoder=device.createCommandEncoder();
   const dispatch=(selected,group,index,workgroups,repetitions=1)=>{
    const pass=encoder.beginComputePass({...(queries?{timestampWrites:{querySet:queries,beginningOfPassWriteIndex:index,endOfPassWriteIndex:index+1}}:{})});
    pass.setPipeline(selected);pass.setBindGroup(0,group0);pass.setBindGroup(1,group);
    for(let i=0;i<repetitions;i++)pass.dispatchWorkgroups(...workgroups);pass.end();
   };
   if(fieldMode){
    dispatch(bakePipeline,bakeGroup,0,[Math.ceil(fieldSize[0]/8),Math.ceil(fieldSize[1]/8)],32);
    for(let round=0;round<12;round++)for(const leg of (round%2===0?[0,1]:[1,0]))
     dispatch(leg?pipeline:referencePipeline,leg?group1:referenceGroup,2+round*4+leg*2,[Math.ceil(fixture.rays.length/32)],128);
    encoder.copyBufferToBuffer(referenceOutput,0,referenceRead,0,fixture.rays.length*32);
    encoder.resolveQuerySet(queries,0,50,queryResolve,0);encoder.copyBufferToBuffer(queryResolve,0,queryRead,0,50*8);
    encoder.copyTextureToBuffer({texture:field},{buffer:fieldRead,bytesPerRow:fieldSize[0]*16},fieldSize);
   }else dispatch(pipeline,group1,0,[Math.ceil(fixture.rays.length/32)]);
   encoder.copyBufferToBuffer(outputBuffer,0,readback,0,fixture.rays.length*32);
   device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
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
    fieldComparison={fieldSize,anchor:fixture.samples[0].position,bakeCompileMs,referenceCompileMs,
     repetitions:{bake:32,transport:128},rawGpuSpansMs:timings,
     bakeGpuMs:timings[0]/32,referenceGpuMs:Array.from({length:12},(_,i)=>timings[1+i*2]/128),cachedGpuMs:Array.from({length:12},(_,i)=>timings[2+i*2]/128),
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
   return {executionPassed:true,params,mode,compileMs,diagnostics,errors,rows,samples,mismatches,...(fieldComparison?{fieldComparison}:{}),ordinaryAccepted:false,performanceAccepted:false,
    scope:'Direct scattered sky through actual authored boxes/spheres; no astronaut mesh, terrain occlusion, secondary surface bounces, direct solar or full-frame acceptance.'};
  }finally{
   try{await device.queue.onSubmittedWorkDone();if(scoped){const e=await device.popErrorScope();if(e)errors.push(e.message);}}
   finally{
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
