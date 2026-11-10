import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {buildIndirectPrimaryFrameFixture} from './helpers/indirect-primary-frame-fixture.mjs';
import {packControlledSceneGeometry} from './helpers/controlled-scene-buffers.mjs';
import {assertRegionalReliefPacket,assertSinglePointReliefPacket,assertPointPairReliefPacket,
  selectReliefSourceCapability} from '../engine/terrain/relief-source-capability.mjs';
import {createPointProfileFetch} from './helpers/point-profile-fetch.mjs';
import {loadRegionalSourceHost} from './helpers/regional-source-root.mjs';
import {loadRegionalReferenceCapture} from './helpers/regional-reference-capture.mjs';
import {decodeRegionalProfileTicks} from './helpers/regional-profile.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {appendPointLocalStatistics} from './research/point-local-statistics.mjs';
import {usePointLocalStatistics} from './research/point-local-statistics-source.mjs';
import {useSecondarySkyOrigins} from '../shaders/webgpu/secondary-sky-origin.mjs';
import {assertGpuBufferEqual} from './helpers/gpu-buffer-equality.mjs';
import {captureReadbacks} from './helpers/capture-readbacks.mjs';
import {useSunlessAtmosphere} from '../shaders/webgpu/sunless-atmosphere.mjs';
import {createSolarWorkSource} from './solar-work-source.mjs';
import {analyzeSolarWork} from './helpers/solar-work-readback.mjs';
import {createSolarRootStateSource} from './solar-root-state-source.mjs';
import {analyzeSolarRootStates} from './helpers/solar-root-state-readback.mjs';
import {useSolarGlobalSupportStep} from './candidates/solar-global-support-step.mjs';

async function run(dawn,destination){
  const {root:sourceRoot,loadRayTransport,provenance}=await loadRegionalSourceHost();
  const viewPreset=process.env.AIR_REGIONAL_VIEW;
  assert.ok(!viewPreset||['ordinary-overview','ordinary-close','rocket-pad'].includes(viewPreset),'Known profile view required');
  const profileOnly=Boolean(viewPreset);
  const pointOrigin=process.env.AIR_POINT_PROFILE_ORIGIN;
  const localStatistics=process.env.AIR_POINT_LOCAL_STATS==='1';
  const secondaryOrigin=process.env.AIR_SECONDARY_SKY_ORIGIN==='1';
  const solarWork=process.env.AIR_SOLAR_WORK_DIAGNOSTICS==='1';
  const globalSupport=process.env.AIR_SOLAR_GLOBAL_SUPPORT_STEP==='1';
  const allGlobalSupport=process.env.AIR_ALL_GLOBAL_SUPPORT_STEP==='1';
  assert.ok(process.env.AIR_ALL_GLOBAL_SUPPORT_STEP===undefined||allGlobalSupport,'Strict all-pass support candidate flag required');
  assert.ok(!allGlobalSupport||(pointOrigin&&profileOnly),'All-pass support candidate requires actual point profile');
  assert.ok(process.env.AIR_SOLAR_GLOBAL_SUPPORT_STEP===undefined||globalSupport,'Strict global support candidate flag required');
  assert.ok(!globalSupport||(pointOrigin&&profileOnly),'Global support candidate requires actual point profile');
  const rootTargets=process.env.AIR_SOLAR_ROOT_TARGETS===undefined?null:JSON.parse(process.env.AIR_SOLAR_ROOT_TARGETS);
  assert.ok(process.env.AIR_SOLAR_ROOT_TARGETS===undefined||(solarWork&&Array.isArray(rootTargets)),
    'Root targets require explicit integer diagnostics and an array');
  assert.ok(process.env.AIR_SOLAR_WORK_DIAGNOSTICS===undefined||solarWork,'Strict solar diagnostic flag required');
  assert.ok(!solarWork||(pointOrigin&&profileOnly&&process.env.AIR_REGIONAL_PROFILE!=='1'&&process.env.AIR_REGIONAL_QUEUED_PROFILE!=='1'),
    'Solar work diagnostics require real point inputs and no performance profiling');
  const sunless=process.env.AIR_SUNLESS_ATMOSPHERE!==undefined;
  const sunlessPower=sunless?Number(process.env.AIR_SUNLESS_ATMOSPHERE):null;
  assert.ok(!sunless||['0','36'].includes(process.env.AIR_SUNLESS_ATMOSPHERE),'Explicit zero or enabled solar-power comparison required');
  assert.ok(!sunless||(pointOrigin&&profileOnly),'Sunless comparison requires explicit real point profile');
  const paired=localStatistics||secondaryOrigin||sunless||solarWork||globalSupport||allGlobalSupport;
  assert.ok([localStatistics,secondaryOrigin,sunless,solarWork,globalSupport,allGlobalSupport].filter(Boolean).length<=1,'One candidate per comparison');
  assert.ok(!secondaryOrigin||(pointOrigin&&profileOnly),'Secondary origin requires explicit real point profile');
  const preserveSolar=process.env.AIR_POINT_STATS_NO_SOLAR==='1';
  assert.ok(!preserveSolar||localStatistics,'Solar preservation requires the statistics comparison');
  assert.ok(!pointOrigin||profileOnly,'Real point data requires an explicit camera profile');
  const frozen=process.env.AIR_REGIONAL_REFERENCE_CAPTURE
    ?await loadRegionalReferenceCapture(process.env.AIR_REGIONAL_REFERENCE_CAPTURE):null;
  assert.ok(!profileOnly||!frozen,'Different views cannot claim equality to the frozen doorway reference');
  const out=resolve(destination);await mkdir(out);const pins={};
  const save=async(name,value)=>{
    const b=typeof value==='string'?Buffer.from(value):Buffer.isBuffer(value)?value:ArrayBuffer.isView(value)
      ?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(out,name),b,{flag:'wx'});pins[name]={bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};
  };
  await save('source-root.json',provenance);
  if(viewPreset==='rocket-pad')for(const path of ['tools/helpers/rocket-pad-profile-fixture.mjs',
    'tools/helpers/current-earth-surface-fixture.mjs','tools/helpers/indirect-primary-frame-fixture.mjs',
    'engine/game/rocket-mission-spec.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  await save('source-tools__helpers__capture-readbacks.mjs',await readFile(new URL('./helpers/capture-readbacks.mjs',import.meta.url)));
  if(pointOrigin)await save('point-profile-origin.json',{origin:new URL(pointOrigin).origin,
    scope:'Explicit LAN diagnostic fetch port; not browser residency'});
  const progress=data=>writeFile(join(out,'progress.json'),JSON.stringify(data));
  const f=viewPreset==='rocket-pad'?await (await import('./helpers/rocket-pad-profile-fixture.mjs')).buildRocketPadProfileFixture({
    pointFetch:pointOrigin?createPointProfileFetch(pointOrigin):undefined})
    :profileOnly?await (await import('./helpers/ordinary-earth-profile-fixture.mjs')).buildOrdinaryEarthProfileFixture({
    preset:viewPreset==='ordinary-close'?'close':'overview',pointFetch:pointOrigin?createPointProfileFetch(pointOrigin):undefined})
    :await buildIndirectPrimaryFrameFixture({width:256,height:192});
  const W=f.metadata.width,H=f.metadata.height,N=W*H;
  const {scene,frame}=f;
  if(pointOrigin){
    if(scene.relief[0]===3)assertSinglePointReliefPacket(scene.relief);else assertPointPairReliefPacket(scene.relief);
  }else assertRegionalReliefPacket(scene.relief);
  const activeCapability=pointOrigin?selectReliefSourceCapability(scene.relief,{adaptive:true}):'regional-v1';
  assert.ok(!pointOrigin||['single-point-v3','point-pair-v3-v4'].includes(activeCapability),'Actual detailed schema required');
  assert.ok(!localStatistics||(pointOrigin&&activeCapability==='single-point-v3'),
    'Local statistics comparison requires actual single-point data');
  frame[15]=1;frame[17]=0;frame[18]=1;frame[63]=0;
  if(sunless)frame[43]=sunlessPower;
  if(!profileOnly){frame.set([...frame.slice(4,7),4],32);frame.set([1,.8,.6,0],36);frame.set([...frame.slice(72,75),.75],92);}
  await save('fixture.json',f.metadata);await save('frame.bin',frame);await save('geometry.json',scene.geometry);
  for(const path of ['tools/regional-reflection-frame-gpu.mjs','rhi/webgpu-pro-pipelines.js','rhi/webgpu-glass-transport.js','rhi/glass-transport-plan.js',
    'shaders/webgpu/regional-relief-source.mjs','shaders/webgpu/ray-pass-manifest.js'])
    await save('source-'+path.replaceAll('/','__'),await readFile(path.startsWith('tools/')
      ?new URL('../'+path,import.meta.url):join(sourceRoot,path)));
  const h=await loadRayTransport('specular'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  const params={...f.metadata.params,physicalIndirect:false,pointDiffuseSky:false,proPrimarySkyMiss:true,
    cooperativeAtmosphere:false,reliefDirectionalBounds:true,solarParentDirectionalBounds:true,
    ...(pointOrigin?{pointSampleFusion:activeCapability==='single-point-v3'}:{})};
  await save('params.json',params);
  if(frozen){
    assert.deepEqual(JSON.parse(frozen.get('params.json')),params);
    assert.deepEqual(frozen.get('frame.bin'),Buffer.from(frame.buffer,frame.byteOffset,frame.byteLength));
    await save('reference.json',frozen.receipt);
  }
  const descriptions=Object.fromEntries(['full',activeCapability].map(cap=>{
    const p={...params,reliefSourceCapability:cap,...(pointOrigin?{pointSampleFusion:cap==='single-point-v3'}:{}),
      ...(viewPreset==='rocket-pad'?{globalSupportStep:cap==='single-point-v3'}:{})};
    return [cap,{primary:h.window.EngineWgslModuleSelector.selectStageModuleSource(h.manifest.buildRayPassWGSL(ray,'trace',p),'traceMain'),
      atmosphere:h.window.EngineWgslModuleSelector.selectStageModuleSource(h.manifest.buildRayPassWGSL(ray,'atmosphere',p),'atmosphereMain'),
      direct:h.manifest.buildDirectTransportWGSL(ray,p),specular:h.manifest.buildSpecularTransportWGSL(ray,p)}];
  }));
  const cachedName=activeCapability+(allGlobalSupport?'-all-global-support-step':globalSupport?'-global-support-step':solarWork?'-solar-work':sunless?'-sunless-atmosphere':secondaryOrigin?'-secondary-origin':'-local-statistics'+(preserveSolar?'-no-solar':''));
  if(globalSupport||allGlobalSupport){
    assert.equal(activeCapability,'single-point-v3');
    await save('source-tools__candidates__solar-global-support-step.mjs',await readFile(new URL('./candidates/solar-global-support-step.mjs',import.meta.url)));
    const original=descriptions[activeCapability],file='specular-solar-lighting.wgsl';
    descriptions[cachedName]={...original,specular:{...original.specular,files:{...original.specular.files,
      [file]:useSolarGlobalSupportStep(original.specular.files[file],h.builder.functionRange)}}};
    if(allGlobalSupport){
      const transform=code=>code.includes('fn intersectGlobalReliefDistance(')
        ?useSolarGlobalSupportStep(code,h.builder.functionRange):code;
      const graph=value=>({...value,files:Object.fromEntries(Object.entries(value.files).map(([key,code])=>[key,transform(code)]))});
      descriptions[cachedName]={primary:transform(original.primary),atmosphere:transform(original.atmosphere),
        direct:graph(original.direct),specular:graph(original.specular)};
    }
  }
  if(solarWork){
    await save('source-tools__solar-work-source.mjs',await readFile(new URL('./solar-work-source.mjs',import.meta.url)));
    const original=descriptions[activeCapability],file='specular-solar-lighting.wgsl';
    let counted=createSolarWorkSource(original.specular.files[file],h.builder.functionRange);
    if(rootTargets){
      counted=createSolarRootStateSource(counted,h.builder.functionRange,{targets:rootTargets,width:W,height:H});
      await save('solar-root-targets.json',rootTargets);
      await save('source-tools__solar-root-state-source.mjs',await readFile(new URL('./solar-root-state-source.mjs',import.meta.url)));
    }
    descriptions[cachedName]={...original,specular:{...original.specular,files:{...original.specular.files,[file]:counted}}};
  }
  if(sunless){
    await save('sunless-policy.json',{power:sunlessPower,scope:'Same-input scalar integral branch; not disabled atmosphere or a night-horizon approximation'});
    await save('source-shaders__webgpu__sunless-atmosphere.mjs',await readFile(new URL('../shaders/webgpu/sunless-atmosphere.mjs',import.meta.url)));
    const original=descriptions[activeCapability];
    const transform=code=>/\bfn integrateAtmosphereSegment(?:At)?\(/.test(code)
      ?useSunlessAtmosphere(code,h.builder.functionRange):code;
    const graph=value=>({...value,files:Object.fromEntries(Object.entries(value.files).map(([key,code])=>[key,transform(code)]))});
    descriptions[cachedName]={primary:transform(original.primary),atmosphere:transform(original.atmosphere),
      direct:graph(original.direct),specular:graph(original.specular)};
    assert.notEqual(descriptions[cachedName].specular.files['specular-solar-lighting.wgsl'],original.specular.files['specular-solar-lighting.wgsl']);
  }
  if(localStatistics){
    const original=descriptions[activeCapability];
    const transform=code=>usePointLocalStatistics(code,h.builder.functionRange);
    const graph=value=>({...value,files:Object.fromEntries(Object.entries(value.files).map(([key,code])=>
      [key,preserveSolar&&key==='specular-solar-lighting.wgsl'?code:transform(code)]))});
    descriptions[cachedName]={primary:transform(original.primary),atmosphere:transform(original.atmosphere),
      direct:graph(original.direct),specular:graph(original.specular)};
  }
  if(secondaryOrigin){
    await save('source-shaders__webgpu__secondary-sky-origin.mjs',await readFile(new URL('../shaders/webgpu/secondary-sky-origin.mjs',import.meta.url)));
    const original=descriptions[activeCapability];
    const graph=(value,entry)=>({...value,files:Object.fromEntries(Object.entries(value.files).map(([key,code])=>{
      const transformed=useSecondarySkyOrigins(code,h.builder.functionRange);
      return [key,transformed===code?code:h.window.EngineWgslModuleSelector.selectStageModuleSource(transformed,entry)];
    }))});
    descriptions[cachedName]={primary:original.primary,atmosphere:original.atmosphere,
      direct:params.primaryWater===false?original.direct:graph(original.direct,'directMain'),
      specular:graph(original.specular,'specularMain')};
  }
  const context={window:h.window,URLSearchParams};
  vm.runInNewContext(await readFile(join(sourceRoot,'rhi/webgpu-pro-pipelines.js'),'utf8'),context);
  const contracts=h.window.EngineWebGPUProPipelines.getProResourceContracts();await save('contracts.json',contracts);
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);context.GPUBufferUsage=GPUBufferUsage;
  for(const name of ['glass-transport-plan.js','webgpu-glass-transport.js'])
    vm.runInNewContext(await readFile(join(sourceRoot,'rhi',name),'utf8'),context);
  const errors=[],compiles=[],records=[],witnesses=[],controls=[],profiles=[];
  const profileFrames=process.env.AIR_REGIONAL_PROFILE==='1';
  const profileLeaves=process.env.AIR_REGIONAL_PROFILE_LEAVES==='specular';
  const queuedProfile=process.env.AIR_REGIONAL_QUEUED_PROFILE==='1',queuedProfiles=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    assert.ok(!solarWork||adapter.limits.maxStorageBuffersPerShaderStage>=9,'Solar diagnostics need nine storage bindings');
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query'],requiredLimits:{maxStorageTexturesPerShaderStage:8,
      ...(solarWork?{maxStorageBuffersPerShaderStage:9}:{})}});
    const resources=[],owners=[],own=x=>(resources.push(x),x);let closing=false,scoped=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    const buffer=(data,usage)=>{
      const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,
        usage:usage|(typeof data==='number'?0:GPUBufferUsage.COPY_DST)}));
      if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;
    };
    const mapped=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
    const cache=new Map(),compile=async(label,code,layout,entryPoint)=>{
      await save(label+'.wgsl',code);const key=entryPoint+code;
      if(cache.has(key)&&cache.get(key).layout===layout){compiles.push({label,cached:true,ms:0});return cache.get(key).pipeline;}
      await progress({phase:'compile',label});const start=performance.now(),module=device.createShaderModule({code});
      const messages=(await module.getCompilationInfo()).messages;assert.deepEqual(messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout,compute:{module,entryPoint}});
      compiles.push({label,ms:performance.now()-start});cache.set(key,{pipeline,layout});
      await writeFile(join(out,'compile-progress.json'),JSON.stringify(compiles));
      await writeFile(join(out,'compiles.json'),JSON.stringify(compiles,null,2));return pipeline;
    };
    try{
      device.pushErrorScope('validation');scoped=true;
      await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      const packed=packControlledSceneGeometry(scene.geometry),sceneBuffers=new Map([[0,buffer(frame,GPUBufferUsage.UNIFORM)]]);
      for(const [binding,data]of [[1,packed.spheres],[6,packed.boxes],[16,scene.terrain],[18,scene.relief],
        ...[7,12,17].map(binding=>[binding,new Float32Array(128)])]){
        const bytes=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
        if(frozen)assert.deepEqual(frozen.get('scene-'+binding+'.bin'),bytes);
        sceneBuffers.set(binding,buffer(data,GPUBufferUsage.STORAGE));await save('scene-'+binding+'.bin',data);
      }
      const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
      device.queue.writeTexture({texture:dummy},new Uint8Array([90,105,65,255]),{bytesPerRow:4},[1,1]);
      const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'}),sceneLayout=device.createBindGroupLayout({entries:contracts.sceneLayout});
      const sceneGroup=device.createBindGroup({layout:sceneLayout,entries:contracts.sceneLayout.map(e=>({binding:e.binding,
        resource:e.buffer?{buffer:sceneBuffers.get(e.binding)}:e.binding===2?sampler:dummy.createView()}))});
      let cachedGroup;
      if(localStatistics){
        const payload=appendPointLocalStatistics(scene.relief);
        await save('local-statistics-payload.json',{logicalFloatCount:payload.logicalFloatCount,
          bytes:payload.bytes,gpuBytes:payload.gpuPacket.byteLength});
        const cachedBuffer=buffer(payload.gpuPacket,GPUBufferUsage.STORAGE);
        cachedGroup=device.createBindGroup({layout:sceneLayout,entries:contracts.sceneLayout.map(e=>({binding:e.binding,
          resource:e.buffer?{buffer:e.binding===18?cachedBuffer:sceneBuffers.get(e.binding)}:e.binding===2?sampler:dummy.createView()}))});
      }
      const targets=new Map([0,1,2,3,4,5,8,9].map(binding=>[binding,own(device.createTexture({size:[W,H],
        format:binding===0?'rgba32float':'rgba16float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST}))]));
      const io={};for(const role of ['primary','shade','specular','atmosphere']){
        const layout=device.createBindGroupLayout({entries:contracts.layouts[role]});
        io[role]={layout,group:device.createBindGroup({layout,entries:contracts.bindings[role].map(binding=>({binding,resource:targets.get(binding).createView()}))})};
      }
      const scratchLayouts=Object.fromEntries(['write','read'].map(key=>[key,device.createBindGroupLayout({entries:[
        {binding:0,visibility:4,buffer:{type:key==='read'?'read-only-storage':'storage'}},
        {binding:1,visibility:4,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:16}}]})]));
      const pl={};for(const role of ['direct','specular'])for(const access of ['write','read'])
        pl[role+access]=device.createPipelineLayout({bindGroupLayouts:[sceneLayout,io[role==='direct'?'shade':role].layout,scratchLayouts[access]]});
      const workPipelines=new Set();let workGroup,workBuffer,workRead,workPoison,workLayout;
      if(solarWork){
        const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'storage'}}]});
        const records=N+(rootTargets?rootTargets.length*24:0);
        workBuffer=buffer(records*64,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
        workRead=buffer(records*64,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
        workPoison=buffer(new Uint32Array(records*16).fill(0xffffffff),GPUBufferUsage.COPY_SRC);
        workGroup=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:workBuffer}}]});
        workLayout=device.createPipelineLayout({bindGroupLayouts:[sceneLayout,io.specular.layout,scratchLayouts.write,layout]});
      }
      const mainLayout=role=>device.createPipelineLayout({bindGroupLayouts:[sceneLayout,io[role].layout]});
      const primaryLayout=mainLayout('primary'),atmosphereLayout=mainLayout('atmosphere'),banks={};
      const makeOwner=(graph,role,stages,edge=256)=>{
        let scratch;const proxy={limits:device.limits,createBindGroup:d=>device.createBindGroup(d),createBuffer(d){
          const b=device.createBuffer(d.label===role+'-tile-scratch'?{...d,usage:d.usage|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}:d);
          if(d.label===role+'-tile-scratch')scratch=b;return b;}};
        const owner=h.window.EngineWebGPUGlassTransport.createWebGPUTransport({device:proxy,layouts:scratchLayouts,recordStride:graph.manifest.bytesPerPixel,
          targetWidth:W,targetHeight:H,stages,label:role,preferredTileEdge:edge});owners.push(owner);
        return {owner,scratch,read:buffer(scratch.size,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST),
          poison:buffer(new Uint32Array(scratch.size/4).fill(0x7fc01234),GPUBufferUsage.COPY_SRC)};
      };
      for(const [name,desc]of Object.entries(descriptions)){
        if((frozen||profileOnly)&&name==='full')continue;
        const b={primary:await compile(name+'-primary',desc.primary,primaryLayout,'traceMain'),
          atmosphere:await compile(name+'-atmosphere',desc.atmosphere,atmosphereLayout,'atmosphereMain')};
        for(const role of ['direct','specular']){
          const stages=role==='direct'?h.manifest.DIRECT_TRANSPORT_STAGES:h.manifest.getSpecularTransportStages(params);
          const pipelines={};for(const stage of stages){
            const work=solarWork&&name===cachedName&&stage.id==='specularSolarLighting';
            pipelines[stage.id]=await compile(name+'-'+stage.id,desc[role].files[stage.file],work?workLayout:pl[role+(stage.readonly?'read':'write')],role+'Main');
            if(work)workPipelines.add(pipelines[stage.id]);
          }
          b[role]={...makeOwner(desc[role],role,stages),pipelines,stages};await save(name+'-'+role+'-manifest.json',desc[role].manifest);
        }
        if(profileLeaves){
          context.location={search:'?framePerf=1&gpuPassPerf=1&gpuStagePerf=specular'};
          try{b.specularProfile={...makeOwner(desc.specular,'specular',b.specular.stages),
            pipelines:b.specular.pipelines,stages:b.specular.stages};}
          finally{delete context.location;}
        }
        banks[name]=b;
      }
      const reads=new Map([...targets].map(([binding])=>[binding,buffer(N*(binding===0?16:8),GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ)]));
      const poison=buffer(new Uint16Array(N*4).fill(0x7e00),GPUBufferUsage.COPY_SRC);
      const qs=own(device.createQuerySet({type:'timestamp',count:128})),resolve=buffer(1024,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),ticks=buffer(1024,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const encodePass=(encoder,pipeline,group,label,sceneBinding)=>{const pass=encoder.beginComputePass({label});pass.setPipeline(pipeline);pass.setBindGroup(0,sceneBinding);pass.setBindGroup(1,group);pass.dispatchWorkgroups(W/8,H/8);pass.end();};
      const capture=async(name,{off=false,omit=null,tiled=false,profile=false,deferRead=false,readImages=true}={})=>{
        const b=banks[name],sceneBinding=localStatistics&&name===cachedName?cachedGroup:sceneGroup;
        frame[15]=off?0:1;device.queue.writeBuffer(sceneBuffers.get(0),0,frame);
        const encoder=device.createCommandEncoder();
        const stages=[];let nextQuery=2;
        const measured=profile?{beginComputePass(descriptor={}){
          assert.ok(nextQuery+1<128,'Unexpected profiling pass count');
          const first=nextQuery;nextQuery+=2;
          stages.push({name:descriptor.label,begin:first,end:first+1});
          return encoder.beginComputePass({...descriptor,timestampWrites:{querySet:qs,
            beginningOfPassWriteIndex:first,endOfPassWriteIndex:first+1}});
        }}:encoder;
        const work=solarWork&&name===cachedName;
        const timed=!work?measured:{beginComputePass(descriptor){
          const pass=measured.beginComputePass(descriptor);
          return new Proxy(pass,{get(target,key){
            if(key==='setPipeline')return pipeline=>{target.setPipeline(pipeline);target.setBindGroup(3,workPipelines.has(pipeline)?workGroup:null);};
            const value=target[key];return typeof value==='function'?value.bind(target):value;
          }});
        }};
        if(work)encoder.copyBufferToBuffer(workPoison,0,workBuffer,0,workBuffer.size);
        if(!deferRead)for(const binding of [5,9])encoder.copyBufferToTexture({buffer:poison,bytesPerRow:W*8},{texture:targets.get(binding)},[W,H]);
        const start=encoder.beginComputePass({timestampWrites:{querySet:qs,beginningOfPassWriteIndex:0}});start.end();
        if(!off&&!omit&&!tiled){encodePass(timed,b.primary,io.primary.group,'primary',sceneBinding);
          b.direct.owner.beginFrame();b.direct.owner.encode(timed,b.direct.pipelines,sceneBinding,io.shade.group,W,H,0);}
        const spec=b.specular;let memory=profile&&b.specularProfile?b.specularProfile:spec;
        if(tiled)memory=makeOwner(descriptions[name].specular,'specular',spec.stages,128);
        if(omit)memory=makeOwner(descriptions[name].specular,'specular',spec.stages.filter(s=>s.id!==omit));
        const owner=memory.owner;
        // Poison only the owner actually being encoded. The ordinary owner has
        // full-view 256 capacity, allowing complete reflection-witness readback.
        if(!deferRead)encoder.copyBufferToBuffer(memory.poison,0,memory.scratch,0,memory.scratch.size);
        owner.beginFrame();owner.encode(timed,spec.pipelines,sceneBinding,io.specular.group,W,H,0);
        if(!omit)encodePass(timed,b.atmosphere,io.atmosphere.group,'atmosphere',sceneBinding);
        const end=encoder.beginComputePass({timestampWrites:{querySet:qs,endOfPassWriteIndex:1}});end.end();
        const bindings=!readImages?[]:omit?[9]:off||tiled?[5,9]:[0,1,2,3,4,5,9];
        const imageReads=captureReadbacks(reads,bindings,{deferred:deferRead,
          allocate:binding=>buffer(N*(binding===0?16:8),GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ)});
        for(const binding of bindings)encoder.copyTextureToBuffer({texture:targets.get(binding)},
          {buffer:imageReads.get(binding),bytesPerRow:W*(binding===0?16:8)},[W,H]);
        if(readImages&&!off&&!tiled&&!omit)encoder.copyBufferToBuffer(memory.scratch,0,memory.read,0,memory.scratch.size);
        if(work)encoder.copyBufferToBuffer(workBuffer,0,workRead,0,workBuffer.size);
        const queryCount=profile?nextQuery:2;
        const tickRead=deferRead?buffer(queryCount*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ):ticks;
        encoder.resolveQuerySet(qs,0,queryCount,resolve,0);encoder.copyBufferToBuffer(resolve,0,tickRead,0,queryCount*8);
        device.queue.submit([encoder.finish()]);
        const read=async()=>{
          const result={};for(const binding of bindings)result[binding]=await mapped(imageReads.get(binding));
          if(work)result.solarWork=await mapped(workRead);
          result.ticks=Buffer.from((await mapped(tickRead)).subarray(0,queryCount*8));result.stages=stages;
          if(readImages&&!off&&!tiled&&!omit)result.scratch=await mapped(memory.read);return result;
        };
        return deferRead?{read}:read();
      };
      for(const terrain of ['resident','relief-only']){
        const terrainBytes=terrain==='resident'?scene.terrain:new Float32Array(scene.terrain.length);
        device.queue.writeBuffer(sceneBuffers.get(16),0,terrainBytes);await save(terrain+'-terrain.bin',terrainBytes);
        let reference=frozen?Object.fromEntries([0,1,2,3,4,5,9].map(binding=>
          [binding,frozen.get(`${terrain}-full-0-${binding}.bin`)])):null;
        let candidateReference=null,workReference=null;
        for(let sample=0;sample<3;sample++)for(const name of paired
          ?(sample%2?[cachedName,activeCapability]:[activeCapability,cachedName])
          :frozen||profileOnly?[activeCapability]:sample%2?[activeCapability,'full']:['full',activeCapability]){
          await progress({phase:'frame',terrain,name,sample});const data=await capture(name);
          if(solarWork&&name===cachedName){
            if(workReference)assertGpuBufferEqual(data.solarWork,workReference,'Deterministic solar counters differ');
            else workReference=data.solarWork;
            await save(`${terrain}-solar-work-${sample}.bin`,data.solarWork);
            await save(`${terrain}-solar-work-${sample}.json`,analyzeSolarWork(data.solarWork.subarray(0,N*64),W,H));
            if(rootTargets)await save(`${terrain}-solar-roots-${sample}.json`,analyzeSolarRootStates(data.solarWork.subarray(N*64),rootTargets));
          }
          const expected=secondaryOrigin&&name===cachedName?candidateReference:reference;
          for(const binding of [0,1,2,3,4,5,9]){
            for(let i=0;i<N*4;i++)assert.ok(Number.isFinite(binding===0?data[binding].readFloatLE(i*4):decodeHalf(data[binding].readUInt16LE(i*2))),
              `Nonfinite ${binding} word ${i}`);
            await save(`${terrain}-${name}-${sample}-${binding}.bin`,data[binding]);
            if(expected)assertGpuBufferEqual(data[binding],expected[binding],`Complete ${binding} differs`);
            if(secondaryOrigin&&name===cachedName&&binding<=4)
              assertGpuBufferEqual(data[binding],reference[binding],`Primary/base ${binding} must not change`);
          }
          if(secondaryOrigin&&name===cachedName){if(!candidateReference)candidateReference=data;}
          else if(!reference)reference=data;
          await save(`${terrain}-${name}-${sample}-ticks.bin`,data.ticks);
          records.push({terrain,name,sample,gpuMs:Number(data.ticks.readBigUInt64LE(8)-data.ticks.readBigUInt64LE(0))/1e6});
          if(sample===0){
            await save(terrain+'-'+name+'-scratch.bin',data.scratch);
            if(profileOnly&&N>256*256){
              let spheres=0;
              for(let i=0;i<N;i++)if(data[0].readFloatLE(i*16+12)>0
                &&decodeHalf(data[2].readUInt16LE(i*8+6))>=0&&decodeHalf(data[1].readUInt16LE(i*8+6))>=.01)spheres++;
              assert.ok(spheres>20,'Reflective primary geometry required');
              witnesses.push({terrain,name,spheres,scratchScope:'last-tile-only/not-full-view-witness'});
              continue;
            }
            const stride=descriptions[name].specular.manifest.bytesPerPixel;
            let spheres=0,active=0,hits=0,misses=0,fineHits=0;
            for(let i=0;i<N;i++){
              if(decodeHalf(data[2].readUInt16LE(i*8+6))>=0&&decodeHalf(data[1].readUInt16LE(i*8+6))>=.01)spheres++;
              const at=i*stride;if(data.scratch.readFloatLE(at)<.5||data.scratch.readFloatLE(at+16)<.5)continue;
              assert.ok(data.scratch.readFloatLE(at+24)>0);active++;
              const t=data.scratch.readFloatLE(at+240);assert.ok(Number.isFinite(t));
              if(t<0){misses++;continue;}hits++;
              if(data.scratch.readFloatLE(at+296)>.5)fineHits++;
            }
            assert.ok(spheres>20&&active>20&&hits>10&&misses>10,JSON.stringify({terrain,name,spheres,active,hits,misses}));
            if(terrain==='relief-only')assert.ok(fineHits>10,'Unmasked global fine surface must be reflected');
            witnesses.push({terrain,name,spheres,active,hits,misses,fineHits});
          }
        }
        if(profileFrames)for(let sample=0;sample<20;sample++)for(const profile of sample%2?[true,false]:[false,true]){
          const data=await capture(activeCapability,{profile});
          const file=`profile-${terrain}-${sample}-${profile?'stages':'grouped'}.bin`;
          await save(file,data.ticks);
          const metadata={terrain,sample,warmup:sample<4,profile,file};
          await writeFile(join(out,'profile-progress.json'),JSON.stringify([...profiles,{...metadata,stages:data.stages,pending:true}]));
          profiles.push({...metadata,...decodeRegionalProfileTicks(data.ticks,data.stages)});
          await writeFile(join(out,'profile-progress.json'),JSON.stringify(profiles));
          for(const binding of [0,1,2,3,4,5,9]){
            if(!data[binding].equals(reference[binding]))await save(`failure-${terrain}-${sample}-${profile}-${binding}.bin`,data[binding]);
            assertGpuBufferEqual(data[binding],reference[binding]);
          }
        }
        if(queuedProfile){
          const pending=[];
          for(let sample=0;sample<64;sample++)for(const name of paired
            ?(sample%2?[cachedName,activeCapability]:[activeCapability,cachedName]):[activeCapability])
          for(const profile of sample%2?[true,false]:[false,true]){
            const metadata={terrain,sample,warmup:sample<16,profile,...(paired?{variant:name}:{}),
              file:`queued-profile-${terrain}-${sample}-${paired?name+'-':''}${profile?'stages':'grouped'}.bin`};
            const result=await capture(name,{profile,deferRead:true,readImages:sample===63&&!profile});
            pending.push({...metadata,result});
          }
          await device.queue.onSubmittedWorkDone();
          for(const {result,...metadata}of pending){
            const data=await result.read();await save(metadata.file,data.ticks);
            await writeFile(join(out,'queued-profile-progress.json'),JSON.stringify([...queuedProfiles,
              {...metadata,stages:data.stages,pending:true}]));
            queuedProfiles.push({...metadata,...decodeRegionalProfileTicks(data.ticks,data.stages)});
            await writeFile(join(out,'queued-profile-progress.json'),JSON.stringify(queuedProfiles));
            if(metadata.sample===63&&!metadata.profile)for(const binding of [0,1,2,3,4,5,9]){
              await save(`queued-final-${terrain}-${paired?metadata.variant+'-':''}${binding}.bin`,data[binding]);
              const expected=secondaryOrigin&&metadata.variant===cachedName?candidateReference:reference;
              assertGpuBufferEqual(data[binding],expected[binding]);
            }
          }
        }
        if(secondaryOrigin){
          let changed=0;
          for(let i=0;i<N;i++)for(let c=0;c<3;c++)if(reference[9].readUInt16LE(i*8+c*2)!==candidateReference[9].readUInt16LE(i*8+c*2))changed++;
          assert.ok(changed>100,'Secondary-origin correction must affect actual reflected radiance');
          controls.push({terrain,kind:'secondary-origin',changed});
        }
        const on=await capture(activeCapability),off=await capture(activeCapability,{off:true});
        let difference=0;for(let i=0;i<N;i++)for(let c=0;c<3;c++)if(on[9].readUInt16LE(i*8+c*2)!==off[9].readUInt16LE(i*8+c*2))difference++;
        await save(terrain+'-off.bin',off[9]);
        await writeFile(join(out,'reflection-control-progress.json'),JSON.stringify({terrain,difference,requiredExclusive:100}));
        assert.ok(difference>100);controls.push({terrain,kind:'off',difference});
        const tiled=await capture(activeCapability,{tiled:true});assertGpuBufferEqual(tiled[9],on[9]);assertGpuBufferEqual(tiled[5],on[5]);
        for(const omit of ['specularExpand','specularLighting','specularSolarLighting','specularCompose']){
          const data=await capture(activeCapability,{omit});
          await save(terrain+'-omit-'+omit+'.bin',data[9]);
          const inactiveLocal=profileOnly&&omit==='specularLighting'&&frame[35]===0&&!params.lineLighting;
          if(!inactiveLocal)assert.ok(!data[9].equals(on[9]),omit+' must not pass');
          controls.push({terrain,kind:'omit',stage:omit,rejected:!data[9].equals(on[9]),
            ...(inactiveLocal?{expectedInactiveLocal:true}:{})});
        }
      }
      if(profileFrames)await save('profile.json',profiles);
      if(queuedProfile)await save('queued-profile.json',queuedProfiles);
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
    }finally{
      await device.queue.onSubmittedWorkDone();for(const owner of owners)owner.dispose();
      if(scoped){const error=await device.popErrorScope();await save('failed-validation.json',{error:error?.message,errors});}
      resources.reverse().forEach(r=>r.destroy());closing=true;device.destroy();await lost;
    }
  });
  await save('report.json',{passed:true,width:W,height:H,profileOnly,sourceCapability:activeCapability,
    records,witnesses,controls,compiles,errors,pins,reference:frozen?.receipt??null,
    scope:solarWork?'Actual instrumented Solar work counters with ordinary physical output equality; timings NOT performance evidence':
      `Actual Earth ${activeCapability} primary, Direct, five-stage Specular and atmosphere; no actor/material atlas/post/presentation; not game FPS`});
  console.log(JSON.stringify({passed:true,records,witnesses,controls,compiles}));
}
const [dawn,destination,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination);
else{
  assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:480000,onOutput(stream,data){logs[stream].push(data);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
