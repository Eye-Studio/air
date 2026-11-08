import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const R=6371000,sha=b=>createHash('sha256').update(b).digest('hex');
const params={maxSpheres:1,worldGeometry:true,primaryWater:false,orbitalGeometry:false,
 globalRelief:false,cloudTransport:false,lineLighting:false,pointDiffuseSky:true,physicalIndirect:true,
 pruneStageFunctions:false};
const probe=`
struct PointWorldProbe { point:vec4f, direction:vec4f, index:vec4u }
@group(1) @binding(10) var<uniform> pointWorldProbe:PointWorldProbe;
@group(1) @binding(11) var<storage,read_write> pointWorldResults:array<vec4f>;
@compute @workgroup_size(1) fn pointWorldAtmosphereMain(){
 let i=pointWorldProbe.index.x*2u;
 if(i+1u>=arrayLength(&pointWorldResults)){return;}
 let rd=normalize(pointWorldProbe.direction.xyz);
 pointWorldResults[i]=integrateAtmosphereSegmentAt(pointWorldProbe.point.xyz,rd,-1.0,true);
 pointWorldResults[i+1u]=integrateAtmosphere(rd,-1.0);
}`;

/** Production body/altitude ABI only: no stub geometry or integrator replacement. */
export async function run([dawn,output]){
 assert.ok(typeof dawn==='string'&&isAbsolute(dawn)&&typeof output==='string'&&isAbsolute(output));
 await mkdir(output); // Fresh output is mandatory; never overwrite an earlier receipt.
 const pins={},save=async(name,value)=>{
  const b=typeof value==='string'?Buffer.from(value):Buffer.from(value.buffer??value,value.byteOffset??0,value.byteLength??value.length);
  await writeFile(join(output,name),b,{flag:'wx'});pins[name]={bytes:b.length,sha256:sha(b)};
 };
 for(const path of ['tools/point-world-atmosphere-gpu.mjs','tools/dawn-runtime-owner.mjs',
  'tests/helpers/ray-transport.mjs','rhi/webgpu-uniforms.js','shaders/webgpu/ray-header.js',
  'shaders/webgpu/ray-intersections.js','shaders/webgpu/ray-atmosphere.js',
  'shaders/webgpu/ray-pass-manifest.js','shaders/webgpu/wgsl-module-selector.js'])
  await save('source-'+path.replaceAll('/','__')+'.txt',await readFile(new URL('../'+path,import.meta.url)));
 const h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
 const canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',params);
 await save('canonical-indirect.wgsl',canonical);await save('probe.wgsl',probe);
 let code=selector.selectStageModuleSource(canonical+'\n'+probe,'pointWorldAtmosphereMain');
 const names=['gbufHit0','gbufHit1','gbufHit2','gbufHit3','litColor','fxScratch','fxTemp'];
 const declarations=[...code.matchAll(/^@group\(1\) @binding\(\d+\) var (\w+): texture_storage_2d<[^;]+;\r?\n/gm)];
 assert.ok(declarations.length>=4);
 for(const [declaration,name]of declarations){
  assert.ok(names.includes(name),'Unknown retained MRT '+name);
  assert.equal((code.match(new RegExp('\\b'+name+'\\b','g'))??[]).length,1,'MRT is not unused: '+name);
  assert.equal(code.split(declaration).length,2);code=code.replace(declaration,'');
 }
 assert.doesNotMatch(code,/@group\(1\) @binding\([0-9]\)/);
 assert.equal((code.match(/@compute\b/g)??[]).length,1);
 for(const name of ['integrateAtmosphereSegmentAt','integrateAtmosphere','heightAboveGravityBody',
  'intersectGravityBodyShellRange','intersectGravityBody']){
  assert.equal(selector.functionRange(code,name).text,selector.functionRange(canonical,name).text,name);
 }
 assert.doesNotMatch(code,/@group\(0\) @binding\(18\)/);await save('executed.wgsl',code);
 const cases=[];
 for(const height of [64,2048,30000])for(const [view,camera]of [
  ['colocated',[0,height,0]],['nearby',[1000,height+80,500]],['farther',[12000,height+12000,5000]]])
  cases.push({height,view,camera,enabled:true});
 cases.push({height:2048,view:'off-colocated',camera:[0,2048,0],enabled:false},
  {height:2048,view:'off-shifted',camera:[12000,14048,5000],enabled:false});
 const sun=[.35,.82,.45],sunLength=Math.hypot(...sun),direction=[.4,1,.2];
 const uniforms=cases.map(c=>{
  const u=new Float32Array(128);u.set([1,1,0,0]);u.set([0,0,0,60],4);u[11]=4;u[21]=1;u[23]=1;
  u.set([...sun.map(v=>v/sunLength),36],40);u.set([1,.00465,c.enabled?1:0,1],44);u[48]=1;
  // F64 subtraction/altitude first, then a single Float32 packet conversion.
  u.set([-c.camera[0],-R-c.camera[1],-c.camera[2],Math.hypot(c.camera[0],R+c.camera[1],c.camera[2])-R],56);
  u.set(c.camera,60);u.set([0,0,1],72);u.set([1,0,0],76);u.set([0,1,0],80);u[89]=R;
  u.set([0,1,0,0],92);u.set([1,0,0,0],100);u.set([0,24,3,0],104);u[119]=-1;
  assert.ok(u.every(Number.isFinite));return u;
 });
 const probes=cases.map((c,i)=>{
  const f=new Float32Array(12);f.set([-c.camera[0],c.height-c.camera[1],-c.camera[2]]);f.set(direction,4);
  new Uint32Array(f.buffer).set([i,0,0,0],8);return f;
 });
 const sceneData=new Map([[1,new Float32Array(16)],[6,new Float32Array(24)],[7,new Float32Array(16)],
  [12,new Float32Array(12)],[16,new Float32Array(128)],[17,new Float32Array(32)]]);
 for(const [binding,data]of sceneData)await save(`binding${binding}.bin`,data);
 for(let i=0;i<cases.length;i++){await save(`case${i}-uniform.bin`,uniforms[i]);await save(`case${i}-probe.bin`,probes[i]);}
 await save('cases.json',JSON.stringify(cases,null,2));
 const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
 const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});
  assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice(),owned=[],errors=[];let scoped=false,closing=false,failure;
  const own=r=>(owned.push(r),r),onError=e=>errors.push(String(e.error.message));
  device.addEventListener('uncapturederror',onError);
  const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));return info;});
  const buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
   if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
  try{
   device.pushErrorScope('validation');scoped=true;
   const storage=new Map([...sceneData].map(([binding,data])=>[binding,buffer(data,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST)]));
   const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
   const texel=new Uint8Array([128,128,128,255]);device.queue.writeTexture({texture:dummy},texel,{bytesPerRow:4},[1,1]);
   await save('dummy-rgba8.bin',texel);const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'}),view=dummy.createView();
   const g0=device.createBindGroupLayout({entries:Array.from({length:18},(_,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,
    ...(binding===0||storage.has(binding)?{buffer:{type:binding===0?'uniform':'read-only-storage'}}:
     binding===2?{sampler:{type:'filtering'}}:{texture:{sampleType:'float'}})}))});
   const g1=device.createBindGroupLayout({entries:[{binding:10,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform',minBindingSize:48}},
    {binding:11,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}}]});
   const started=performance.now(),module=device.createShaderModule({label:'point-world-atmosphere',code});
   const diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:String(m.message),lineNum:m.lineNum}));
   assert.deepEqual(diagnostics.filter(m=>m.type==='error'),[]);
   const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[g0,g1]}),
    compute:{module,entryPoint:'pointWorldAtmosphereMain'}}),compileMs=performance.now()-started;
   const outputBuffer=buffer(new Float32Array(cases.length*8).fill(NaN),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
   const read=buffer(cases.length*32,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),encoder=device.createCommandEncoder();
   for(let i=0;i<cases.length;i++){
    const uniform=buffer(uniforms[i],GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
    const group0=device.createBindGroup({layout:g0,entries:Array.from({length:18},(_,binding)=>({binding,
     resource:binding===0?{buffer:uniform}:storage.has(binding)?{buffer:storage.get(binding)}:binding===2?sampler:view}))});
    const config=buffer(probes[i],GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
    const group1=device.createBindGroup({layout:g1,entries:[{binding:10,resource:{buffer:config}},{binding:11,resource:{buffer:outputBuffer}}]});
    const pass=encoder.beginComputePass({label:`height${cases[i].height}/${cases[i].view}`});pass.setPipeline(pipeline);
    pass.setBindGroup(0,group0);pass.setBindGroup(1,group1);pass.dispatchWorkgroups(1);pass.end();
   }
   encoder.copyBufferToBuffer(outputBuffer,0,read,0,cases.length*32);device.queue.submit([encoder.finish()]);
   await device.queue.onSubmittedWorkDone();const validation=await device.popErrorScope();scoped=false;
   assert.equal(validation,null,validation?.message);assert.deepEqual(errors,[]);
   await read.mapAsync(GPUMapMode.READ);let raw;
   try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
   await save('results.bin',raw);
   const outputs=cases.map((_,i)=>Array.from({length:8},(_,j)=>raw.readFloatLE(i*32+j*4)));
   assert.ok(outputs.flat().every(Number.isFinite));
   // Not bit identity: F32 body-center/up/root arithmetic is reanchored between
   // views (radius ~6.4e6m); 0.1% allows sub-metre/scale-height and root rounding.
   const tolerance={absolute:2e-5,relative:1e-3},comparisons=[];let witnesses=0,lit=0;
   for(let b=0;b<9;b+=3){
    const reference=outputs[b];assert.ok(reference.slice(0,3).some(v=>v>1e-5));lit++;
    for(let v=0;v<3;v++){
     const row=outputs[b+v];
     for(let c=0;c<4;c++){
      const delta=Math.abs(row[c]-reference[c]),limit=tolerance.absolute+tolerance.relative*Math.abs(reference[c]);
      comparisons.push({case:b+v,channel:c,delta,limit});assert.ok(delta<=limit,`Point view mismatch ${b+v}/${c}: ${delta}>${limit}`);
     }
     if(v===0)for(let c=0;c<4;c++)assert.equal(row[c],row[c+4],'Colocated point/legacy identity');
     if(v>0&&row.slice(0,3).some((value,c)=>Math.abs(value-row[c+4])>1e-4))witnesses++;
    }
   }
   assert.ok(witnesses>=2,'Camera-origin negative control must differ nonvacuously');
   for(let i=9;i<cases.length;i++)assert.ok(outputs[i].every(v=>v===0),'Atmosphere OFF must be zero');
   return {executionPassed:true,params,cases,outputs,outputStride:32,outputRows:['point-origin RGBA','legacy camera-origin RGBA'],
    tolerance,comparisons,legacyDifferenceThreshold:1e-4,legacyWitnesses:witnesses,litHeights:lit,compileMs,diagnostics,errors,
    adapter:{vendor:adapter.info.vendor,device:adapter.info.device,description:adapter.info.description},
    ordinaryAccepted:false,qualityAccepted:false,performanceAccepted:false,nativeAccepted:false,
    scope:'Actual production body/shell/height integration ABI across camera anchors, no stub dependencies. No doorway/image/FPS or below-horizon acceptance.'};
  }catch(error){failure=error;throw error;}
  finally{
   const cleanup=[];try{await device.queue.onSubmittedWorkDone();}catch(e){cleanup.push(e);}
   if(scoped)try{const e=await device.popErrorScope();if(e)cleanup.push(Error(String(e.message)));}catch(e){cleanup.push(e);}
   for(const resource of owned.reverse())try{resource.destroy();}catch(e){cleanup.push(e);}
   closing=true;try{device.destroy();}catch(e){cleanup.push(e);}let timer;
   try{await Promise.race([lost,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Device destruction deadline')),2000);})]);}
   catch(e){cleanup.push(e);}finally{clearTimeout(timer);device.removeEventListener('uncapturederror',onError);}
   if(errors.length)cleanup.push(Error(errors.join('\n')));
   if(cleanup.length)throw new AggregateError([...(failure?[failure]:[]),...cleanup],'Point world atmosphere cleanup');
  }
 });
 await writeFile(join(output,'report.json'),JSON.stringify({...result,resourcesAfterDispose:0,pins},null,2),{flag:'wx'});
 return result;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await run(process.argv.slice(2));
