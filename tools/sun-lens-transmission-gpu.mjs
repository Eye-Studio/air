import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import vm from 'node:vm';
import {createSunLensTransmissionWGSL,sunLensLayoutDescriptor} from '../shaders/webgpu/sun-lens-transmission.mjs';
import {computeSunBeamTransmission} from '../engine/render/sun-beam-transmission.mjs';
import {computeSunLensTransmission} from '../engine/render/sun-lens-transmission.mjs';
import {createLocalFogVolume} from '../engine/world/local-fog-volume.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export const SIZE=64,PLANES=3,OUTPUT_BYTES=SIZE*SIZE*PLANES*16;
const scope='Synthetic scene, actual lensFlare factory and modifier; stubbed visibility/getters. NOT full browser, finite-disc visibility, image quality or FPS acceptance.';
const sourcePaths=['tools/sun-lens-transmission-gpu.mjs','shaders/webgpu/ray-lens.js',
  'shaders/webgpu/sun-lens-transmission.mjs','shaders/webgpu/wgsl-module-selector.js',
  'engine/render/sun-beam-transmission.mjs','engine/render/sun-lens-transmission.mjs',
  'engine/world/local-fog-volume.mjs','tools/dawn-runtime-owner.mjs'];
const stubs=`
struct Frame {
 sunDirIntensity:vec4f, atmosphereParams:vec4f, flags2:vec4f,
 playerLightPosIntensity:vec4f, playerLightColor:vec4f, controls:vec4f,
}
@group(0) @binding(0) var<uniform> inputFrame:Frame;
@group(1) @binding(0) var<storage,read_write> output:array<vec4f>;
var<private> u:Frame;
var<private> branch:u32;
fn uGlowStrength()->f32{return 1.0;}
fn uEnableLensGhosts()->f32{return select(0.0,1.0,branch!=1u);}
fn uEnableLensStreak()->f32{return select(0.0,1.0,branch!=0u);}
fn uResolution()->vec2f{return vec2f(64.0);}
fn uAperture()->f32{return 0.3;}
fn uCamPos()->vec3f{return vec3f(0.0);}
fn uPlayerLensIntensity()->f32{return select(0.0,2.0,branch==2u);}
fn uHeadlampRadius()->f32{return 0.05;}
fn sunVisibilityFromCamera(direction:vec3f)->f32{return u.controls.x;}
fn sunVisibilityFromScene(direction:vec3f)->f32{return u.controls.y;}
`;
const entry=`
@compute @workgroup_size(8,8,1)
fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=64u||gid.y>=64u||gid.z>=3u){return;}
 u=inputFrame;branch=gid.z;
 if(branch==2u){u.atmosphereParams.x=0.0;}
 let uv=(vec2f(gid.xy)+vec2f(0.5))/64.0-vec2f(0.5);
 // Last row points away from both emitters: independent outside-ray zeros.
 let forward=select(vec3f(0.0,0.0,1.0),vec3f(0.0,0.0,-1.0),gid.y==63u);
 let color=lensFlare(uv,forward,vec3f(1.0,0.0,0.0),vec3f(0.0,1.0,0.0),1.0);
 output[gid.z*4096u+gid.y*64u+gid.x]=vec4f(color,1.0);
}
`;

export async function createFixture(){
 const originals=Object.fromEntries(await Promise.all(sourcePaths.map(async path=>[path,await readFile(new URL('../'+path,import.meta.url),'utf8')])));
 const context=vm.createContext({window:{}});
 for(const path of ['shaders/webgpu/wgsl-module-selector.js','shaders/webgpu/ray-lens.js'])vm.runInContext(originals[path],context);
 const original=context.window.EngineShaderChunks.webgpuRay.createRayLensWGSL();
 const selector=context.window.EngineWgslModuleSelector;
 // The selector validates calls even in unused helpers; declare sphereCount
 // only for dependency admission. It is never emitted into the GPU module.
 const selected=selector.selectStageHelperSource(original,'lensFlare()',stubs+'\nfn sphereCount()->i32{return 0;}');
 assert.ok(!selected.includes('emissiveMinPixelGlow')&&!selected.includes('sphereCount'));
 assert.equal(selected,selector.functionRange(original,'lensFlare').text);
 const canonical=stubs+selected+entry,modified=createSunLensTransmissionWGSL(canonical);
 const volume=createLocalFogVolume({center:[1e15,0,0],radii:[20,20,20],coreRadius:0,visibilityMeters:40});
 const view={renderOrigin:[1e15,0,0],camPos:[0,0,0]},sunDirection=[.16,.08,1];
 const fog=computeSunBeamTransmission({volume,view,sunDirection});
 const fogExpected=Math.exp(-volume.extinction*20*24/35);
 assert.ok(Math.abs(fog.transmission-fogExpected)<1e-12);
 const cpuFrame={enableSun:1,enableAtmosphere:1,atmosphereDensity:1,gravityBodyRadius:0,sunDir:sunDirection};
 const fogPacket=computeSunLensTransmission({volume,view,frame:cpuFrame});
 assert.deepEqual(Array.from(fogPacket),[...Array(3).fill(Math.fround(fogExpected)),0]);
 const outsideView={renderOrigin:volume.center,camPos:[0,0,40]};
 const outside=computeSunBeamTransmission({volume,view:outsideView,sunDirection:[0,0,1]});
 assert.equal(outside.transmission,1);
 const cpuControls={
  atmosphereOff:Array.from(computeSunLensTransmission({volume,view,frame:{...cpuFrame,enableAtmosphere:0}})),
  sunOff:Array.from(computeSunLensTransmission({volume,view,frame:{...cpuFrame,enableSun:0}})),
  noFog:Array.from(computeSunLensTransmission({view,frame:cpuFrame})),
  outside:Array.from(computeSunLensTransmission({volume,view:outsideView,frame:{...cpuFrame,sunDir:[0,0,1]}})),
 };
 assert.deepEqual(cpuControls,{atmosphereOff:[1,1,1,0],sunOff:[0,0,0,0],noFog:[1,1,1,0],outside:[1,1,1,0]});
 const cases=[
  {name:'identity',rgb:[1,1,1],visibility:1},
  {name:'spectral',rgb:[.25,.5,.75],visibility:1},
  {name:'zero',rgb:[0,0,0],visibility:1},
  {name:'partial-identity',rgb:[1,1,1],visibility:.25},
  {name:'partial-spectral',rgb:[.25,.5,.75],visibility:.25},
  {name:'fog',rgb:[fog.transmission,fog.transmission,fog.transmission],visibility:1},
 ].map(c=>{
  const frame=new Float32Array(24);
  frame.set([...sunDirection,36],0);frame.set([1,.005,0,0],4);frame.set([0,1,0,0],8);
  frame.set([-.12,.1,1,2],12);frame.set([1,.6,.3,0],16);frame.set([c.visibility,1,0,0],20);
  return {...c,frame,packet:c.name==='fog'?fogPacket:new Float32Array([...c.rgb,0]),
   ...(c.name==='fog'?{independentTransmission:fogExpected}:{})};
 });
 return {originals,original,selected,canonical,modified,cases,
  metadata:{size:[SIZE,SIZE],planes:['solar-ghosts','solar-streak','headlamp'],format:'packed vec4f, linear optical radiance, alpha=completion1',
   scope,fog:{volume,view,sunDirection,cpuFrame,cpuControls,...fog,independentTransmission:fogExpected,outside}}};
}

export async function createProOutputCompileFixture(){
 const {loadRayTransport}=await import('../tests/helpers/ray-transport.mjs');
 const h=await loadRayTransport('glass');
 const layoutSource=await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
 vm.runInContext(layoutSource,vm.createContext({window:h.window,GPUShaderStage:{COMPUTE:4}}));
 const contracts=h.window.EngineWebGPUProPipelines.getProResourceContracts();
 const params={maxSpheres:32,worldGeometry:true,primaryWater:false,cloudTransport:false};
 const original=h.manifest.buildRayPassWGSL(h.ray,'output',params);
 assert.equal(contracts.passLayouts.output,'finish');
 return {original,code:createSunLensTransmissionWGSL(original),layoutSource,contracts,
  request:{entryPoint:'outputMain',params,dispatch:false,
   bindGroups:[{entries:contracts.sceneLayout},{entries:contracts.layouts.finish},sunLensLayoutDescriptor()]}};
}

const near=(a,b,label)=>assert.ok(Math.abs(a-b)<=1e-7+Math.abs(b)*4e-5,`${label}: ${a} != ${b}`);
/** Independent ratio oracle: never uses the GPU candidate as its reference. */
export function validateCaptures(cases,captures){
 assert.equal(cases.length,6);assert.equal(captures.length,6);
 assert.deepEqual(cases.map(c=>c.name),['identity','spectral','zero','partial-identity','partial-spectral','fog']);
 assert.ok(Number.isFinite(cases[5].independentTransmission)&&cases[5].independentTransmission>0&&cases[5].independentTransmission<1);
 const ratios=[[1,1,1],[.25,.5,.75],[0,0,0],[1,1,1],[.25,.5,.75],Array(3).fill(Math.fround(cases[5].independentTransmission))];
 const baseline=captures[0].canonical,records=[];
 assert.equal(baseline.length,OUTPUT_BYTES);
 for(let n=0;n<cases.length;n++){
  const c=cases[n],{canonical,modified}=captures[n];
  assert.equal(c.visibility,[1,1,1,.25,.25,1][n]);
  assert.deepEqual(Array.from(c.packet),[...ratios[n],0],'Packet must match independent authored/analytic oracle');
  assert.equal(canonical.length,OUTPUT_BYTES);assert.equal(modified.length,OUTPUT_BYTES);
  const energy=[0,0,0],candidateEnergy=[0,0,0];let outside=0,maxError=0;
  if(c.name.endsWith('identity'))assert.ok(canonical.equals(modified),'Identity must match every byte exactly');
  for(let plane=0;plane<PLANES;plane++)for(let p=0;p<SIZE*SIZE;p++){
   const offset=(plane*SIZE*SIZE+p)*16;
   assert.equal(canonical.readFloatLE(offset+12),1,'Canonical poison/completion');
   assert.equal(modified.readFloatLE(offset+12),1,'Modified poison/completion');
   for(let channel=0;channel<3;channel++){
    const a=canonical.readFloatLE(offset+channel*4),b=modified.readFloatLE(offset+channel*4),base=baseline.readFloatLE(offset+channel*4);
    assert.ok([a,b,base].every(v=>Number.isFinite(v)&&v>=0),'Finite nonnegative output required');
    const expectedBase=base*(plane===2?1:c.visibility);
    near(a,expectedBase,`${c.name} canonical visibility`);
    const expected=expectedBase*(plane===2?1:ratios[n][channel]);
    near(b,expected,`${c.name} spectral ratio`);maxError=Math.max(maxError,Math.abs(b-expected));
    if(plane===2)assert.equal(b,a,'Headlamp must remain bitexact');
    if(c.name==='zero'&&plane<2)assert.equal(b,0,'Zero Sun packet must remove solar lens');
    if(p>=SIZE*(SIZE-1)){assert.equal(a,0,'Outside ray canonical');assert.equal(b,0,'Outside ray modified');outside++;}
    energy[plane]+=a;candidateEnergy[plane]+=b;
   }
  }
  assert.ok(energy.every(v=>Number.isFinite(v)&&v>1),'All three branches require substantial nonzero witnesses');
  assert.ok(candidateEnergy.every(Number.isFinite));
  records.push({name:c.name,energy,candidateEnergy,outsideChannelChecks:outside,maxError});
 }
 return records;
}

function deadline(promise,ms,label){
 let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label)),ms);})]).finally(()=>clearTimeout(timer));
}

function parseArgs(args){
 assert.ok(args.length>=2&&args.length<=4,'Expected module, output, optional backend and --compile-pro-output');
 const [modulePath,output,backend='d3d12',flag]=args;
 assert.ok(typeof modulePath==='string'&&isAbsolute(modulePath)&&typeof output==='string'&&isAbsolute(output),'Absolute Dawn module and new output directory required');
 assert.ok(['d3d12','vulkan','metal'].includes(backend),'Unsupported backend');
 assert.ok(flag===undefined||flag==='--compile-pro-output','Unsupported fixture option');
 return {modulePath,output,backend,compileProOutput:flag==='--compile-pro-output'};
}

async function runGPU(args){
 const {modulePath,output,backend,compileProOutput}=parseArgs(args);
 await mkdir(output);
 const pins={},save=async(name,value)=>{
  const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
  await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
 };
 const fixture=await createFixture();
 for(const [path,source]of Object.entries(fixture.originals))await save('source-'+path.replaceAll('/','__'),source);
 for(const key of ['original','selected','canonical','modified'])await save(key+'.wgsl',fixture[key]);
 await save('fixture.json',fixture.metadata);
 const proOutput=compileProOutput?await createProOutputCompileFixture():null;
 if(proOutput){
  await save('pro-output-original.wgsl',proOutput.original);await save('pro-output-modified.wgsl',proOutput.code);
  await save('pro-output-layout-source.js',proOutput.layoutSource);await save('pro-output-contracts.json',proOutput.contracts);
  await save('pro-output-request.json',proOutput.request);
 }
 const api=await import(pathToFileURL(modulePath).href);Object.assign(globalThis,api.globals);
 const errors=[],scopes=[],cleanup=[],compiles=[],captures=[];let phase='adapter',failurePhase,failure,records;
 try{
  await withDawnRuntime(api.create(['backend='+backend]),async gpu=>{
   const adapter=await deadline(gpu.requestAdapter({powerPreference:'high-performance'}),15000,'Adapter deadline');
   assert.ok(adapter&&!adapter.info.isFallbackAdapter,'Actual nonfallback GPU required');
   await save('adapter.json',{backend,...Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]]))});
   const device=await deadline(adapter.requestDevice(proOutput?{requiredLimits:{maxStorageTexturesPerShaderStage:8}}:{}),15000,'Device deadline');
   const resources=[],own=r=>(resources.push(r),r),listener=e=>errors.push(String(e.error?.message??e));
   let closing=false,scopeCount=0,active=true;
   const checkActive=()=>assert.ok(active,'Sun lens fixture already stopped');
   device.addEventListener('uncapturederror',listener);
   const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push('Device lost: '+info.message);});
   const buffer=(size,usage)=>own(device.createBuffer({size,usage}));
   try{
    for(const filter of ['validation','internal','out-of-memory']){device.pushErrorScope(filter);scopeCount++;}
    await deadline((async()=>{
     const compile=async(label,code,request=null)=>{
      checkActive();phase='compile-'+label;const start=performance.now();
      const module=device.createShaderModule({label,code}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message,lineNum:m.lineNum}));
      checkActive();await save(label+'-diagnostics.json',messages);checkActive();assert.ok(!messages.some(m=>m.type==='error'));
      const descriptors=request?.bindGroups??[{entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:96}}]},
       {entries:[{binding:0,visibility:4,buffer:{type:'storage',minBindingSize:OUTPUT_BYTES}}]},...(label==='modified'?[sunLensLayoutDescriptor()]:[])];
      const layouts=descriptors.map(d=>device.createBindGroupLayout(d));
      let pipeline;
      try{pipeline=await device.createComputePipelineAsync({label,layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:request?.entryPoint??'main'}});}
      catch(e){await save(label+'-pipeline-error.json',{name:e.name,message:e.message,stack:e.stack});throw e;}
      checkActive();compiles.push({label,entryPoint:request?.entryPoint??'main',dispatch:!request,ms:performance.now()-start});return {pipeline,layouts};
     };
     if(proOutput)await compile('pro-output',proOutput.code,proOutput.request);
     const programs=[await compile('canonical',fixture.canonical),await compile('modified',fixture.modified)];
     for(const c of fixture.cases){
      checkActive();phase=c.name;await save(c.name+'-frame.bin',c.frame);await save(c.name+'-packet.bin',c.packet);
      await save(c.name+'-request.json',{visibility:c.visibility,packetRGB:Array.from(c.packet.slice(0,3)),dispatch:[8,8,3],size:[64,64],planes:fixture.metadata.planes});
      checkActive();
      const frame=buffer(96,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),packet=buffer(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(frame,0,c.frame);device.queue.writeBuffer(packet,0,c.packet);
      const capture={};
      for(let i=0;i<programs.length;i++){
       checkActive();
       const name=i?'modified':'canonical',program=programs[i];
       const target=buffer(OUTPUT_BYTES,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
       const readback=buffer(OUTPUT_BYTES,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
       device.queue.writeBuffer(target,0,new Uint32Array(OUTPUT_BYTES/4).fill(0x7fc0a111));
       const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(program.pipeline);
       [frame,target,...(i?[packet]:[])].forEach((b,g)=>pass.setBindGroup(g,device.createBindGroup({layout:program.layouts[g],entries:[{binding:0,resource:{buffer:b}}]})));
       pass.dispatchWorkgroups(8,8,3);pass.end();encoder.copyBufferToBuffer(target,0,readback,0,OUTPUT_BYTES);
       device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();checkActive();
       await readback.mapAsync(GPUMapMode.READ);
       try{checkActive();capture[name]=Buffer.from(readback.getMappedRange().slice(0));}finally{readback.unmap();}
       await save(c.name+'-'+name+'.bin',capture[name]);
      }
      checkActive();captures.push(capture);
     }
     checkActive();phase='numeric';records=validateCaptures(fixture.cases,captures);
    })(),120000,'Sun lens fixture execution deadline');
   }catch(e){failurePhase=phase;throw e;
   }finally{
    active=false;phase='cleanup';
    try{await deadline(device.queue.onSubmittedWorkDone(),2000,'Queue cleanup deadline');cleanup.push({step:'queue',ok:true});}catch(e){errors.push(String(e));cleanup.push({step:'queue',ok:false});}
    for(const resource of resources.reverse())try{resource.destroy();cleanup.push({step:'resource.destroy',ok:true});}catch(e){errors.push(String(e));cleanup.push({step:'resource.destroy',ok:false});}
    while(scopeCount-->0)try{const e=await deadline(device.popErrorScope(),2000,'Error scope deadline');scopes.push(e?.message??null);if(e)errors.push(e.message);}catch(e){errors.push(String(e));}
    closing=true;
    try{device.destroy();await deadline(lost,2000,'Device cleanup deadline');cleanup.push({step:'device.destroy/lost',ok:true});}catch(e){errors.push(String(e));cleanup.push({step:'device.destroy/lost',ok:false});}
    device.removeEventListener('uncapturederror',listener);
   }
  });
  assert.deepEqual(errors,[]);assert.equal(scopes.length,3);assert.ok(cleanup.length>0&&cleanup.every(c=>c.ok));
 }catch(e){failure=e;}
 const report={passed:!failure,size:[SIZE,SIZE],cases:records??[],compiles,compileProOutput,errors,scopes,cleanup,phase,
  failurePhase,failure:failure?String(failure.stack??failure):null,scope,qualityAccepted:false,performanceAccepted:false,ordinaryAccepted:false,pins};
 await save('report.json',report);
 await writeFile(join(output,'index.json'),JSON.stringify({pins},null,2),{flag:'wx'});
 if(failure)throw failure;
 console.log(JSON.stringify({...report,pins:undefined}));return report;
}

/** Parent remains responsive when Dawn's native compiler blocks its child.
 * CLI: node tools/sun-lens-transmission-gpu.mjs ABS_MODULE ABS_NEW_OUTPUT d3d12 [--compile-pro-output] */
export async function run(args,{spawnImpl=spawn,timeoutMs=165000}={}){
 const {output}=parseArgs(args);
 assert.ok(Number.isInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=165000,'Bounded parent deadline required');
 let timedOut=false,terminationRequested=false,childError=null;
 const started=Date.now();
 const result=await new Promise(resolve=>{
  let child,timer,settled=false;
  const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);resolve(value);};
  try{child=spawnImpl(process.execPath,[fileURLToPath(import.meta.url),'--gpu-child',...args],{windowsHide:true,shell:false,stdio:'inherit'});}
  catch(e){childError=String(e);finish({code:null,signal:null});return;}
  child.once('error',e=>{childError=String(e);finish({code:null,signal:null});});
  child.once('close',(code,signal)=>finish({code,signal}));
  timer=setTimeout(()=>{
   timedOut=true;
   try{terminationRequested=child.kill('SIGKILL');}catch(e){childError=String(e);}
   child.unref?.();
   finish({code:null,signal:'watchdog'});
  },timeoutMs);
 });
 const report={passed:!timedOut&&!childError&&result.code===0,...result,timedOut,terminationRequested,childError,
  deadlineMs:timeoutMs,elapsedMs:Date.now()-started,cleanupVerifiedByParent:false,
  scope:'Parent process liveness only; child report owns GPU/numeric/cleanup evidence. Watchdog termination is NOT successful cleanup.'};
 await mkdir(output,{recursive:true});
 await writeFile(join(output,'parent-report.json'),JSON.stringify(report,null,2),{flag:'wx'});
 assert.ok(report.passed,'Sun lens GPU child failed: '+JSON.stringify(report));return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2),child=args[0]==='--gpu-child';
 (child?runGPU(args.slice(1)):run(args)).catch(error=>{console.error(error);process.exitCode=1;});
}
