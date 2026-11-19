/**
 * Bounded CURRENT-main Rocket atmosphere regression witness.
 * Loads only this worktree's production modules. Does not import donor
 * tools/rocket-rhi-frame-gpu.mjs (absent on main). Default mode is prepare-only;
 * GPU pass timing requires explicit `gpu` argv — do not start long runs without
 * coordinator approval. Isolated pro-atmosphere timestamps are not full-frame,
 * browser RAF, or 3FPS evidence. Historical Sun0-ground 348.454912ms is not a
 * current capture and must not be re-labelled as one.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {ROCKET_SITE} from '../engine/game/rocket-mission-spec.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const ROOT=fileURLToPath(new URL('..',import.meta.url));
const HISTORICAL_SUN0_GROUND_MS=348.454912;
const WIDTH=512,HEIGHT=320;
const WARM=2,MEASURE=8;
const DEADLINE_MS=120_000;

/** Ordinary Rocket atmosphere assembly flags (main env/browser/app.js). */
export const ROCKET_ATMOSPHERE_PARAMS=Object.freeze({
  maxSpheres:32,
  worldGeometry:true,
  orbitalGeometry:true,
  primaryWater:false,
  lineLighting:true,
  globalRelief:true,
  cloudTransport:false,
  cooperativeAtmosphere:false,
  primarySkyDeferred:false,
  pruneStageFunctions:false,
  atmosphereQueryBudget:0,
});

/** Authored Sun0/ground pose pin — not a browser capture. */
export const SUN0_GROUND_POSE=Object.freeze({
  label:'sun-0-ground',
  sunElevationDeg:0,
  resolution:{width:WIDTH,height:HEIGHT},
  rocketSite:ROCKET_SITE,
  cameraClearanceM:1.7,
  fovDeg:70,
  enableAtmosphere:1,
  atmosphereDensity:1,
  enableSun:1,
  sunIntensity:36,
  autoExposure:false,
  scope:'Authored stationary pad Sun0/ground pin for main witness; not live tab state.',
});

const SOURCE_PINS=Object.freeze([
  'tools/rocket-main-atmosphere-witness.mjs',
  'rhi/webgpu-pro-pipelines.js',
  'rhi/webgpu.js',
  'rhi/late-raster-atmosphere.mjs',
  'shaders/webgpu/ray-atmosphere.js',
  'shaders/webgpu/ray-pass-manifest.js',
  'engine/game/rocket-mission-spec.mjs',
  'env/browser/app.js',
  'tests/helpers/ray-transport.mjs',
  'tools/dawn-runtime-owner.mjs',
]);

const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const median=values=>{
  const a=values.slice().sort((x,y)=>x-y);
  return a[Math.floor(a.length/2)];
};

async function readRevision(root=ROOT){
  const git=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'});
  let head=git.status===0?git.stdout.trim():null;
  let dirty=null;
  const status=spawnSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'});
  if(status.status===0)dirty=status.stdout.trim().length>0;
  if(!head){
    try{
      const marker=await readFile(join(root,'.git'),'utf8');
      const match=marker.match(/^gitdir:\s*(.+)\s*$/m);
      if(match){
        const headPath=join(match[1].trim(),'HEAD');
        const text=await readFile(headPath,'utf8');
        head=text.match(/^[0-9a-f]{40}$/m)?.[0]
          ??(await readFile(join(match[1].trim(),text.trim().replace(/^ref:\s*/, '')),'utf8')).trim();
      }
    }catch{/* fall through */}
  }
  return {
    head:head||'unknown',
    dirty,
    worktree:root,
    rocketRhiFrameGpuPresent:existsSync(join(root,'tools/rocket-rhi-frame-gpu.mjs')),
    provenance:'CURRENT main worktree witness; donor tools inspected read-only only.',
  };
}

async function pinSources(root,save){
  const pins={};
  for(const rel of SOURCE_PINS){
    const path=join(root,rel);
    assert.ok(existsSync(path),`Missing production source ${rel}`);
    const bytes=await readFile(path);
    const record={path:rel,bytes:bytes.length,sha256:sha256(bytes)};
    pins[rel]=record;
    if(save)await save(`source-${rel.replaceAll('/','__')}`,bytes);
  }
  return pins;
}

export async function assembleAtmosphereSource(params=ROCKET_ATMOSPHERE_PARAMS){
  const host=await loadRayTransport('direct');
  vm.runInNewContext(await readFile(join(ROOT,'rhi/webgpu-pro-pipelines.js'),'utf8'),{window:host.window});
  const contracts=host.window.EngineWebGPUProPipelines.getProResourceContracts();
  const code=host.manifest.buildRayPassWGSL(host.ray,'atmosphere',{
    maxSpheres:params.maxSpheres,
    worldGeometry:params.worldGeometry,
    orbitalGeometry:params.orbitalGeometry,
    primaryWater:params.primaryWater,
    lineLighting:params.lineLighting,
    globalRelief:params.globalRelief,
    cloudTransport:params.cloudTransport,
    cooperativeAtmosphere:params.cooperativeAtmosphere,
    primarySkyDeferred:params.primarySkyDeferred,
    pruneStageFunctions:params.pruneStageFunctions,
  });
  assert.match(code,/@compute[\s\S]*fn atmosphereMain/);
  return {host,contracts,code,entryPoint:'atmosphereMain',label:'pro-atmosphere'};
}

function sun0UniformPacket(pose=SUN0_GROUND_POSE){
  const f=new Float32Array(124);
  f[0]=pose.resolution.width;f[1]=pose.resolution.height;f[2]=0;f[7]=pose.fovDeg;
  // Sun elevation 0: direction in local up/horizon frame (authored pin).
  f.set([0,0,1,pose.sunIntensity],44);
  f[46]=pose.enableAtmosphere;f[48]=pose.atmosphereDensity;
  f.set([0,-6371100,0,100],56);
  f.set([0,0,1],72);f.set([1,0,0],76);f.set([0,1,0],80);
  f[89]=6371000;f[119]=-1;
  return f;
}

async function prepareWitness({root=ROOT,output}={}){
  assert.ok(isAbsolute(output),'Absolute output directory required');
  await mkdir(output,{recursive:true});
  const pins={},save=async(name,value)=>{
    const bytes=Buffer.isBuffer(value)?value:Buffer.from(typeof value==='string'?value:JSON.stringify(value,null,2));
    await writeFile(join(output,name),bytes,{flag:'wx'});
    pins[name]={bytes:bytes.length,sha256:sha256(bytes)};
  };
  const revision=await readRevision(root);
  const sourcePins=await pinSources(root,save);
  const assembled=await assembleAtmosphereSource();
  await save('atmosphere.wgsl',assembled.code);
  const report={
    kind:'rocket-main-atmosphere-witness',
    mode:'prepare',
    revision,
    params:ROCKET_ATMOSPHERE_PARAMS,
    pose:SUN0_GROUND_POSE,
    atmosphere:{
      label:assembled.label,
      entryPoint:assembled.entryPoint,
      bytes:Buffer.byteLength(assembled.code),
      sha256:sha256(assembled.code),
      contracts:{
        atmosphereBindings:assembled.contracts.bindings.atmosphere,
        layoutKeys:Object.keys(assembled.contracts.layouts),
      },
    },
    sourcePins,
    historicalNote:{
      sun0GroundMs:HISTORICAL_SUN0_GROUND_MS,
      currentCapture:false,
      reference:'docs/rocket-canonical-ground-profile-2026-11-15.md',
      meaning:'Historical memo/full-RHI figure only; not remeasured here.',
    },
    blockers:{
      fullRocketRhiFrame:!revision.rocketRhiFrameGpuPresent,
      missingTool:'tools/rocket-rhi-frame-gpu.mjs',
      detail:'Main lacks the donor Rocket full-RHI owner. Pass-level GPU requires explicit gpu mode + dawn; full-frame ABBAAB remains blocked without promoted tooling and coordinator GPU budget.',
    },
    acceptance:{
      sourceAssembled:true,
      gpuExecuted:false,
      visualAccepted:false,
      performanceAccepted:false,
      browser3fpsClosed:false,
      ordinaryAccepted:false,
    },
    scope:'Source/revision/pose prepare witness only. No Dawn submit, no browser tab, no FPS claim.',
    artifactPins:pins,
  };
  await save('prepare-report.json',report);
  return report;
}

async function runAtmospherePassGpu({dawn,output,root=ROOT}){
  assert.ok(isAbsolute(dawn)&&isAbsolute(output),'Absolute dawn module and output required');
  assert.ok(process.env.AIR_ROCKET_MAIN_ATMOSPHERE_WITNESS_GPU==='1',
    'Set AIR_ROCKET_MAIN_ATMOSPHERE_WITNESS_GPU=1 after coordinator approval');
  await mkdir(output,{recursive:true});
  const pins={},save=async(name,value)=>{
    const bytes=Buffer.isBuffer(value)?value:Buffer.from(typeof value==='string'?value:JSON.stringify(value,null,2));
    await writeFile(join(output,name),bytes,{flag:'wx'});
    pins[name]={bytes:bytes.length,sha256:sha256(bytes)};
  };
  const revision=await readRevision(root);
  const sourcePins=await pinSources(root,save);
  const assembled=await assembleAtmosphereSource();
  await save('atmosphere.wgsl',assembled.code);
  await save('uniform.bin',Buffer.from(sun0UniformPacket().buffer));
  const api=await import(pathToFileURL(dawn));
  Object.assign(globalThis,api.globals);
  const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});
    assert.ok(adapter&&!adapter.info.isFallbackAdapter,'Non-fallback adapter required');
    assert.ok(adapter.features.has('timestamp-query'),'timestamp-query required for pass witness');
    const device=await adapter.requestDevice({
      requiredFeatures:['timestamp-query'],
      requiredLimits:{maxStorageTexturesPerShaderStage:6},
    });
    const owned=[],errors=[];let closing=false,scoped=false,failure;
    const own=x=>(owned.push(x),x);
    const onError=e=>errors.push(String(e.error.message));
    device.addEventListener('uncapturederror',onError);
    device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
    const timer=setTimeout(()=>{errors.push('Atmosphere pass witness deadline');closing=true;device.destroy();},DEADLINE_MS);
    try{
      device.pushErrorScope('validation');scoped=true;
      const compileStarted=performance.now();
      const module=device.createShaderModule({label:'pro-atmosphere',code:assembled.code});
      const messages=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
      assert.deepEqual(messages,[],'pro-atmosphere module diagnostics');
      const sceneLayout=device.createBindGroupLayout({entries:assembled.contracts.sceneLayout});
      const targetLayout=device.createBindGroupLayout({entries:assembled.contracts.layouts.atmosphere});
      const pipeline=await device.createComputePipelineAsync({
        label:'pro-atmosphere-pipeline',
        layout:device.createPipelineLayout({bindGroupLayouts:[sceneLayout,targetLayout]}),
        compute:{module,entryPoint:assembled.entryPoint},
      });
      const compileMs=performance.now()-compileStarted;
      const uniform=own(device.createBuffer({size:496,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
      const dummy=own(device.createBuffer({size:1024*1024,usage:GPUBufferUsage.STORAGE}));
      const white=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING}));
      const sampler=device.createSampler();
      const scene=device.createBindGroup({layout:sceneLayout,entries:assembled.contracts.sceneLayout.map(e=>({
        binding:e.binding,
        resource:e.buffer?{buffer:e.binding===0?uniform:dummy}:e.sampler?sampler:white.createView(),
      }))});
      const usage=GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC;
      const textures=new Map(assembled.contracts.layouts.atmosphere.map(e=>[
        e.binding,own(device.createTexture({size:[WIDTH,HEIGHT],format:e.storageTexture.format,usage})),
      ]));
      const targets=device.createBindGroup({layout:targetLayout,entries:[...textures].map(([binding,t])=>({
        binding,resource:t.createView(),
      }))});
      const hit=new Float32Array(WIDTH*HEIGHT*4);
      for(let i=0;i<WIDTH*HEIGHT;i++)hit.set([0,1,0,200],i*4);
      const mat=new Uint16Array(WIDTH*HEIGHT*4),base=new Uint16Array(WIDTH*HEIGHT*4);
      for(let i=0;i<WIDTH*HEIGHT;i++){base.set([0x3000,0x3400,0x3800,0x4500],i*4);mat[i*4+2]=0x5500;}
      device.queue.writeTexture({texture:textures.get(0)},hit,{bytesPerRow:WIDTH*16},[WIDTH,HEIGHT]);
      device.queue.writeTexture({texture:textures.get(2)},mat,{bytesPerRow:WIDTH*8},[WIDTH,HEIGHT]);
      device.queue.writeTexture({texture:textures.get(9)},base,{bytesPerRow:WIDTH*8},[WIDTH,HEIGHT]);
      device.queue.writeBuffer(uniform,0,sun0UniformPacket());
      const query=own(device.createQuerySet({type:'timestamp',count:2}));
      const resolve=own(device.createBuffer({size:16,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}));
      const samples=[];
      for(let i=0;i<WARM+MEASURE;i++){
        const real=device.createCommandEncoder();
        const encoder=new Proxy(real,{get(target,key){
          if(key==='beginComputePass')return desc=>target.beginComputePass({
            ...desc,
            label:'pro-atmosphere',
            timestampWrites:{querySet:query,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1},
          });
          const value=Reflect.get(target,key,target);
          return typeof value==='function'?value.bind(target):value;
        }});
        const pass=encoder.beginComputePass({label:'pro-atmosphere'});
        pass.setPipeline(pipeline);
        pass.setBindGroup(0,scene);
        pass.setBindGroup(1,targets);
        pass.dispatchWorkgroups(Math.ceil(WIDTH/8),Math.ceil(HEIGHT/8));
        pass.end();
        real.resolveQuerySet(query,0,2,resolve,0);
        const timing=own(device.createBuffer({size:16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
        real.copyBufferToBuffer(resolve,0,timing,0,16);
        device.queue.submit([real.finish()]);
        samples.push({i,timing,warm:i<WARM});
      }
      await device.queue.onSubmittedWorkDone();
      const measured=[];
      for(const sample of samples){
        await sample.timing.mapAsync(GPUMapMode.READ);
        const raw=Buffer.from(sample.timing.getMappedRange().slice(0));
        sample.timing.unmap();
        const begin=raw.readBigUInt64LE(0),end=raw.readBigUInt64LE(8);
        assert.ok(end>=begin);
        const ms=Number(end-begin)/1e6;
        await save(`timing-${sample.i}.bin`,raw);
        if(!sample.warm)measured.push(ms);
      }
      assert.equal(await device.popErrorScope(),null);scoped=false;
      assert.deepEqual(errors,[]);
      return {
        executionPassed:true,
        adapter:adapter.info.description,
        compileMs,
        warmExclude:WARM,
        measuredMs:measured,
        medianMs:median(measured),
        minMs:Math.min(...measured),
        maxMs:Math.max(...measured),
        width:WIDTH,
        height:HEIGHT,
        passLabel:'pro-atmosphere',
        atmosphereSha256:sha256(assembled.code),
      };
    }catch(error){failure=error;throw error;}
    finally{
      clearTimeout(timer);
      if(scoped){const e=await device.popErrorScope();if(e)errors.push(String(e.message));}
      await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));
      for(const r of owned.reverse())r.destroy();
      closing=true;device.destroy();await device.lost;
      device.removeEventListener('uncapturederror',onError);
      if(failure||errors.length)await save('errors.json',{failure:failure?String(failure.stack):null,errors});
    }
  });
  const out={
    kind:'rocket-main-atmosphere-witness',
    mode:'gpu-pass',
    revision,
    params:ROCKET_ATMOSPHERE_PARAMS,
    pose:SUN0_GROUND_POSE,
    sourcePins,
    gpu:report,
    historicalNote:{
      sun0GroundMs:HISTORICAL_SUN0_GROUND_MS,
      currentCapture:false,
      comparedToHistorical:false,
      meaning:'Do not treat isolated pass median as the historical 348ms full-frame figure.',
    },
    blockers:{
      fullRocketRhiFrame:!revision.rocketRhiFrameGpuPresent,
      missingTool:'tools/rocket-rhi-frame-gpu.mjs',
      syntheticGbuffer:true,
      detail:'Timed isolated production atmosphereMain only with synthetic hit/base buffers. Not Rocket pad residency, terrain packet, Direct/Specular graph, browser RAF, or 3FPS.',
    },
    acceptance:{
      sourceAssembled:true,
      gpuExecuted:true,
      visualAccepted:false,
      performanceAccepted:false,
      browser3fpsClosed:false,
      ordinaryAccepted:false,
    },
    scope:'Real pro-atmosphere timestamp-query pass witness on CURRENT main WGSL. Not full RHI frame or browser performance acceptance.',
    artifactPins:pins,
  };
  await save('gpu-pass-report.json',out);
  return out;
}

export async function run(argv=process.argv.slice(2)){
  const mode=argv[0]||'prepare';
  if(mode==='prepare'){
    const output=resolve(argv[1]||join(ROOT,'.air-agents','rocket-main-atmosphere-witness-prepare'));
    return prepareWitness({output});
  }
  if(mode==='gpu'){
    const dawn=argv[1],output=argv[2];
    assert.ok(dawn&&output,'Usage: gpu <dawn.mjs> <absolute-output-dir>');
    return runAtmospherePassGpu({dawn:resolve(dawn),output:resolve(output)});
  }
  throw Error('Usage: prepare [outDir] | gpu <dawn> <outDir>');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  run().then(report=>{
    console.log(JSON.stringify({
      mode:report.mode,
      head:report.revision?.head,
      atmosphereSha256:report.atmosphere?.sha256||report.gpu?.atmosphereSha256,
      medianMs:report.gpu?.medianMs??null,
      fullRocketRhiFrameBlocked:report.blockers?.fullRocketRhiFrame,
      performanceAccepted:report.acceptance?.performanceAccepted,
      browser3fpsClosed:report.acceptance?.browser3fpsClosed,
    },null,2));
  }).catch(error=>{
    console.error(error);
    process.exitCode=1;
  });
}
