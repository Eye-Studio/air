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
export async function run([dawn,output,fixturePath]){
 assert.ok([dawn,output].every(p=>typeof p==='string'&&isAbsolute(p)));
 if(fixturePath!==undefined)assert.ok(isAbsolute(fixturePath));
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
 let code=selector.selectStageModuleSource(canonical+'\n'+probe,'houseSkyMain');
 for(const [declaration,name]of [...code.matchAll(/^@group\(1\) @binding\(\d+\) var (\w+): texture_storage_2d<[^;]+;\r?\n/gm)]){
  assert.ok(['gbufHit0','gbufHit1','gbufHit2','gbufHit3','litColor','fxScratch','fxTemp'].includes(name),'Unknown MRT');
  assert.equal((code.match(new RegExp('\\b'+name+'\\b','g'))??[]).length,1,'Referenced MRT');
  code=code.replace(declaration,'');
 }
 assert.doesNotMatch(code,/@group\(1\) @binding\([0-9]\)/);
 for(const name of ['intersectBox','intersectSphere','getDiffuseSkyColorAt','integrateAtmosphereSegmentAt','heightAboveGravityBody'])
  assert.equal(selector.functionRange(code,name).text,selector.functionRange(canonical,name).text,name);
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
  const device=await adapter.requestDevice(),owned=[],errors=[];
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
   const g1=device.createBindGroupLayout({entries:[{binding:10,visibility:GPUShaderStage.COMPUTE,buffer:{type:'read-only-storage'}},
    {binding:11,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}}]});
   const started=performance.now(),module=device.createShaderModule({code});
   const diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:String(m.message)}));
   assert.deepEqual(diagnostics.filter(m=>m.type==='error'),[]);
   const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[g0,g1]}),compute:{module,entryPoint:'houseSkyMain'}});
   const compileMs=performance.now()-started;
   const input=buffer(rays,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
   const outputBuffer=buffer(new Float32Array(fixture.rays.length*8).fill(NaN),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
   const readback=buffer(fixture.rays.length*32,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
   const group0=device.createBindGroup({layout:g0,entries:Array.from({length:18},(_,binding)=>({binding,resource:buffers.has(binding)?{buffer:buffers.get(binding)}:binding===2?sampler:view}))});
   const group1=device.createBindGroup({layout:g1,entries:[{binding:10,resource:{buffer:input}},{binding:11,resource:{buffer:outputBuffer}}]});
   const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group0);pass.setBindGroup(1,group1);
   pass.dispatchWorkgroups(Math.ceil(fixture.rays.length/32));pass.end();encoder.copyBufferToBuffer(outputBuffer,0,readback,0,fixture.rays.length*32);
   device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
   const validation=await device.popErrorScope();scoped=false;assert.equal(validation,null,validation?.message);assert.deepEqual(errors,[]);
   await readback.mapAsync(GPUMapMode.READ);let raw;
   try{raw=Buffer.from(new Uint8Array(readback.getMappedRange()));}finally{readback.unmap();}
   await save('results.bin',raw);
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
   return {executionPassed:true,params,compileMs,diagnostics,errors,rows,samples,mismatches,ordinaryAccepted:false,performanceAccepted:false,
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
