import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {buildIndirectPrimaryFrameFixture} from './helpers/indirect-primary-frame-fixture.mjs';
import {packControlledSceneGeometry} from './helpers/controlled-scene-buffers.mjs';
import {summarizeIndirectPrimaryWitnesses} from './helpers/indirect-primary-witnesses.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {boundDirectLocalReliefQueries} from './research/direct-local-segment.mjs';
import {boundDefaultLocalRelief} from './research/default-local-segment.mjs';
import {parameterizeDefaultLocalRelief} from './research/default-local-parameter.mjs';
import {assertOverviewReliefPacket} from '../engine/terrain/relief-source-capability.mjs';
import {specializeRegionalDirect,assertRegionalReliefPacket} from './research/regional-relief-source.mjs';
import {buildMaskedSkyResetGraph,skyResetPoison} from './helpers/direct-sky-reset-fixture.mjs';
import {batchDirectLocalEmitters} from '../shaders/webgpu/direct-local-emitter-batch.mjs';
import {hoistDirectWindowSeparation} from './helpers/relief-window-separation-graph.mjs';
import {splitPrimarySkyViewWGSL} from '../shaders/webgpu/primary-sky-view-split.mjs';
import {createPrimarySkyViewOwner} from '../rhi/primary-sky-view-owner.mjs';
import {fuseDirectShadowQueryPhases} from '../shaders/webgpu/direct-shadow-phase-fusion.mjs';
import {createDirectShadowPhaseFusionDepthResolver} from '../shaders/webgpu/direct-shadow-phase-fusion-depth.mjs';
import {createPointProfileFetch} from './helpers/point-profile-fetch.mjs';

// Entire Direct graph, including the ordinary producer and both solar stages.
// Real primary-traced Earth inputs, placeholder materials, no actor or post.
export async function run([dawn, output, variant='canonical', pointOrigin]) {
  assert.ok(isAbsolute(dawn) && isAbsolute(output));
  assert.ok(['phase-fusion-hard-depth-canonical-cost','phase-fusion-hard-depth-cost','phase-fusion-cost','sky-view-owner-cost','window-separation-cost','emitter-batch-cost','canonical','dispatch','sky','solar','combined','local-combined','directional-combined','directional-cost','directional-depth','directional-demand','directional-init-cost','directional-storage-cost','directional-phase-cost','directional-segment-cost','default-segment-cost','default-parameter-cost','default-overview-cost','default-regional-cost','directional-sky-reset-cost'].includes(variant));
  const skyViewPolicy=variant==='sky-view-owner-cost';
  const skyRich=skyViewPolicy&&process.env.AIR_SKY_VIEW_OWNER_SKY_RICH==='1';
  const windowSeparationPolicy=variant==='window-separation-cost';
  const fusionCanonicalPolicy=variant==='phase-fusion-hard-depth-canonical-cost';
  const fusionDepthPolicy=fusionCanonicalPolicy||variant==='phase-fusion-hard-depth-cost';
  const fusionPolicy=fusionDepthPolicy||variant==='phase-fusion-cost';
  if(fusionPolicy){
    assert.ok([undefined,'','0'].includes(process.env.AIR_EMITTER_BATCH_CANDIDATE_ONLY),'Fusion requires both roles');
    assert.ok((fusionCanonicalPolicy?[undefined,'']:[undefined,'','legacy-query']).includes(process.env.AIR_EMITTER_BATCH_REFERENCE),'Fusion reference must match explicit variant');
    assert.ok([undefined,'','0'].includes(process.env.AIR_EMITTER_BATCH_PAIRS),'Fusion does not use emitter pairs');
    assert.ok(pointOrigin,'Fusion requires an explicit HTTPS point origin');
  }
  const emitterBatchPolicy=fusionPolicy||variant==='emitter-batch-cost';
  const candidateOnly=!fusionPolicy&&emitterBatchPolicy&&process.env.AIR_EMITTER_BATCH_CANDIDATE_ONLY==='1';
  const legacyBatchReference=!fusionCanonicalPolicy&&(fusionPolicy||emitterBatchPolicy&&process.env.AIR_EMITTER_BATCH_REFERENCE==='legacy-query');
  const emitterPairs=!fusionPolicy&&emitterBatchPolicy&&process.env.AIR_EMITTER_BATCH_PAIRS==='1';
  assert.ok(!(candidateOnly&&legacyBatchReference),'Choose one emitter batch qualification route');
  const skyResetPolicy=variant==='directional-sky-reset-cost';
  const regionalPolicy=variant==='default-regional-cost';
  const overviewPolicy=variant==='default-overview-cost';
  const parameterPolicy=variant==='default-parameter-cost';
  const defaultSegmentPolicy=variant==='default-segment-cost'||parameterPolicy||overviewPolicy||regionalPolicy;
  const segmentPolicy=variant==='directional-segment-cost',phasePolicy=variant==='directional-phase-cost'||segmentPolicy;
  const storagePolicy=variant==='directional-storage-cost'||phasePolicy||skyResetPolicy,initPolicy=variant==='directional-init-cost'||storagePolicy;
  const demandPolicy=variant==='directional-demand'||initPolicy,depthPolicy=variant==='directional-depth'||demandPolicy,cost=variant==='directional-cost'||depthPolicy;
  const directional=variant==='directional-combined'||cost,localPool=variant==='local-combined'||directional;
  const combinedPool=skyResetPolicy||['combined','local-combined','directional-combined','directional-cost','directional-depth','directional-demand','directional-init-cost','directional-storage-cost','directional-phase-cost','directional-segment-cost'].includes(variant);
  const retainedBaseline = ['sky','solar','combined','local-combined','directional-combined','directional-cost','directional-depth','directional-demand','directional-init-cost','directional-storage-cost','directional-phase-cost','directional-segment-cost'].includes(variant);
  const pointFetch=fusionPolicy?createPointProfileFetch(pointOrigin):undefined;
  await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const bytes = typeof value === 'string' ? Buffer.from(value) : ArrayBuffer.isView(value)
      ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : Buffer.from(JSON.stringify(value, null, 2));
    await writeFile(join(output, name), bytes, {flag:'wx'});
    pins[name] = {bytes:bytes.length, sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  const progress = value => writeFile(join(output, 'progress.json'), JSON.stringify(value));
  for (const path of ['tools/direct-shadow-frame-gpu.mjs', 'rhi/webgpu-glass-transport.js',
    'rhi/glass-transport-plan.js', 'shaders/webgpu/ray-direct-shadow-query-builder.js'])
    await save('source-' + path.replaceAll('/', '__'), await readFile(new URL('../' + path, import.meta.url)));
  const width=320, height=192, pixels=width*height;
  const fixture=await buildIndirectPrimaryFrameFixture({width,height,...(fusionPolicy?{pointFetch}:{})}), {scene,frame,metadata,program:p}=fixture;
  if(fusionPolicy){
    assert.equal(scene.metadata.pointDetail,true,'Fusion requires actual point detail');
    assert.equal(scene.metadata.pointStatus?.status,'ready','Fusion point source must be ready');
    assert.ok(Number.isInteger(scene.metadata.reliefVersion)&&scene.metadata.reliefVersion>=3,'Fusion requires point packet version >=3');
  }
  if(skyRich){
    const normalize=v=>{const n=Math.hypot(...v);return v.map(x=>x/n);};
    const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    const up=scene.metadata.up,north=scene.metadata.north;
    const forward=normalize(up.map((v,i)=>v+north[i]*.3));
    const right=normalize(cross(up,forward)),cameraUp=normalize(cross(forward,right));
    frame.set(forward,72);frame.set(right,76);frame.set(cameraUp,80);
    metadata.qaViewOverride={kind:'sky-rich',forward,right,up:cameraUp};
  }
  if(overviewPolicy)assertOverviewReliefPacket(scene.relief);
  if(regionalPolicy)await save('relief-admission.json',assertRegionalReliefPacket(scene.relief));
  frame[63]=0; // Direct only, no stochastic GI in this comparison.
  frame.set([...frame.slice(4,7),4],32); frame.set([1,.8,.6,0],36);
  frame.set([...frame.slice(72,75),.75],92);
  const h=await loadRayTransport('direct');
  const context={window:h.window, GPUBufferUsage:null, URLSearchParams};
  const params={...metadata.params,physicalIndirect:false,pointDiffuseSky:false,
    cooperativeAtmosphere:false,proPrimarySkyMiss:true,reliefDirectionalBounds:true,
    solarParentDirectionalBounds:true};
  if(emitterBatchPolicy)params.lineLighting=true;
  const base=h.manifest.buildDirectTransportWGSL(defaultSegmentPolicy?h.manifest.createRuntimeRaySourceProvider(h.ray):h.ray,params);
  if(fusionCanonicalPolicy)assert.equal(base.manifest.bytesPerPixel,16,'Ordinary Direct baseline must retain its 16B record');
  const laneGraph=h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base);
  const unoptimized=variant==='dispatch'
    ?h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base,{queryDispatch:'pixel'})
    :variant==='sky'?h.window.EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport(base)
    :variant==='solar'?h.window.EngineDirectSolarQueryBuilder.createSolarQueryDirectTransport(base)
    :variant==='combined'?h.window.EngineDirectQueryComposer.composeSkySolarTransport(base)
    :variant==='local-combined'?h.window.EngineDirectQueryComposer.composeSkySolarLocalTransport(base)
    :directional?h.window.EngineDirectQueryComposer.composeClearDirectTransport(base):laneGraph;
  const phaseGraph=phasePolicy?h.window.EngineDirectQueryComposer.optimizeClearQueryPhases(h.window.EngineDirectQueryComposer.composeOptimizedClearDirectTransport(base)):null;
  const batchTransform=emitterPairs
    ?(await import('../shaders/webgpu/direct-local-emitter-pairs.mjs')).pairDirectLocalEmitters
    :batchDirectLocalEmitters;
  const skySplit=skyViewPolicy?splitPrimarySkyViewWGSL(base.files['direct-prepare.wgsl'],h.window.EngineWgslModuleSelector):null;
  const candidate=skyViewPolicy?{...base,files:{...base.files,'direct-prepare.wgsl':skySplit.consumer}}
    :windowSeparationPolicy?hoistDirectWindowSeparation(base,h.window.EngineWgslModuleSelector)
    :fusionPolicy?fuseDirectShadowQueryPhases(laneGraph,{functionRange:h.builder.functionRange,
      selectStageModuleSource:h.window.EngineWgslModuleSelector.selectStageModuleSource})
    :emitterBatchPolicy?batchTransform(laneGraph,{functionRange:h.builder.functionRange,
      selectStageModuleSource:h.window.EngineWgslModuleSelector.selectStageModuleSource})
    :skyResetPolicy?buildMaskedSkyResetGraph(h,base):regionalPolicy?specializeRegionalDirect(base,{functionRange:h.builder.functionRange,
      selectStageModuleSource:h.window.EngineWgslModuleSelector.selectStageModuleSource})
    :overviewPolicy?h.manifest.buildDirectTransportWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),
      {...params,reliefSourceCapability:'overview-v1'})
    :parameterPolicy?parameterizeDefaultLocalRelief(base,{functionRange:h.builder.functionRange})
    :defaultSegmentPolicy?boundDefaultLocalRelief(base,{functionRange:h.builder.functionRange})
    :segmentPolicy?boundDirectLocalReliefQueries(phaseGraph,{functionRange:h.builder.functionRange})
    :phasePolicy?phaseGraph
    :storagePolicy?h.window.EngineDirectQueryComposer.composeOptimizedClearDirectTransport(base)
    :initPolicy?h.window.EngineDirectQueryComposer.optimizeClearQueryInitialization(unoptimized):unoptimized;
  const graphs=candidateOnly||retainedBaseline&&!cost?{candidate}:{baseline:fusionCanonicalPolicy?base:legacyBatchReference?laneGraph:initPolicy?base:depthPolicy?candidate:variant==='dispatch'?laneGraph:base,candidate};
  let reference=null;
  if(variant==='dispatch'||retainedBaseline){
    const archive=await readFile(new URL('../docs/evidence/direct-shadow-frame-20261110/qualification.zip',import.meta.url));
    assert.equal(createHash('sha256').update(archive).digest('hex'),'2fcb5cfa7e16a988d2be72c320f8ca9eb1a2ca15af830fdd2fa247cee7071810');
    reference=unzipSync(archive);
    for(const stage of retainedBaseline?h.manifest.DIRECT_TRANSPORT_STAGES:laneGraph.manifest.stageCatalog)
      assert.equal((retainedBaseline?base:laneGraph).files[stage.file],
        new TextDecoder().decode(reference[(retainedBaseline?'baseline-':'candidate-')+stage.id+'.wgsl']));
  }
  await save('direct-params.json',params);
  if(fusionPolicy)await save('source-shaders__webgpu__direct-shadow-phase-fusion.mjs',
    await readFile(new URL('../shaders/webgpu/direct-shadow-phase-fusion.mjs',import.meta.url)));
  if(fusionDepthPolicy)await save('source-shaders__webgpu__direct-shadow-phase-fusion-depth.mjs',
    await readFile(new URL('../shaders/webgpu/direct-shadow-phase-fusion-depth.mjs',import.meta.url)));
  if(skyResetPolicy)for(const path of ['shaders/webgpu/direct-sky-query-initialization.mjs','tools/helpers/direct-sky-reset-fixture.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  await save('fixture.json',metadata); await save('geometry.json',scene.geometry);
  await save('frame.bin',frame); await save('contracts.json',p.contracts);
  for(const [name,graph] of Object.entries(graphs))await save(name+'-manifest.json',graph.manifest);
  if(variant==='sky')await save('source-shaders__webgpu__ray-direct-sky-query-builder.js',
    await readFile(new URL('../shaders/webgpu/ray-direct-sky-query-builder.js',import.meta.url)));
  if(variant==='solar'||combinedPool){
    await save('source-shaders__webgpu__ray-direct-solar-query-builder.js',
      await readFile(new URL('../shaders/webgpu/ray-direct-solar-query-builder.js',import.meta.url)));
    if(combinedPool)for(const file of ['ray-direct-query-composer.js','ray-direct-sky-query-builder.js'])
      await save('source-shaders__webgpu__'+file,await readFile(new URL('../shaders/webgpu/'+file,import.meta.url)));
    for(const [file,code]of Object.entries(candidate.files)){
      const result=spawnSync(fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url)),[],{input:code,encoding:'utf8'});
      assert.equal(result.status,0,file+': '+result.stderr);
    }
  }
  if(segmentPolicy||defaultSegmentPolicy&&!overviewPolicy)for(const path of [defaultSegmentPolicy?'tools/research/default-local-segment.mjs':'tools/research/direct-local-segment.mjs','shaders/webgpu/wgsl-module-selector.js'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  if(overviewPolicy)await save('candidate-params.json',{...params,reliefSourceCapability:'overview-v1'});
  if(regionalPolicy)for(const path of ['tools/research/regional-relief-source.mjs','shaders/webgpu/overview-relief-source.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  if(parameterPolicy)await save('source-tools__research__default-local-parameter.mjs',
    await readFile(new URL('./research/default-local-parameter.mjs',import.meta.url)));
  const api=await import(pathToFileURL(dawn).href); Object.assign(globalThis,api.globals);
  const errors=[],compiles=[],records=[],stageProfiles=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});
    assert.ok(adapter&&!adapter.info.isFallbackAdapter&&adapter.features.has('timestamp-query'));
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query'],requiredLimits:{maxStorageTexturesPerShaderStage:8}});
    const owned=[],owners=[],skyOwners=[],own=x=>(owned.push(x),x);
    let closing=false,scoped=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    const buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,
      usage:usage|(typeof data==='number'?0:GPUBufferUsage.COPY_DST)}));
      if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    const readBuffer=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
    const compileCache=new Map();
    const compile=async(label,code,layout,entryPoint)=>{
      await save(label+'.wgsl',code);await progress({phase:'compile',label});
      const key=entryPoint+'\n'+code;
      const cached=compileCache.get(key);
      if(cached?.layout===layout){compiles.push({label,cached:true,ms:0});return cached.pipeline;}
      const start=performance.now(),module=device.createShaderModule({code});
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout,compute:{module,entryPoint}});
      compiles.push({label,ms:performance.now()-start});
      compileCache.set(key,{pipeline,layout});
      await writeFile(join(output,'compiles.json'),JSON.stringify(compiles,null,2));return pipeline;
    };
    try{
      device.pushErrorScope('validation');scoped=true;
      await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
      const {spheres,boxes}=packControlledSceneGeometry(scene.geometry);
      const resources=new Map([[0,buffer(frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST)]]);
      for(const [binding,data] of [[1,spheres],[6,boxes],[16,scene.terrain],[18,scene.relief],
        ...[7,12,17].map(b=>[b,new Float32Array(128)])]){
        if(emitterBatchPolicy&&binding===12){
          const {up,north}=scene.metadata;
          for(let e=0;e<8;e++){
            const center=[...frame.slice(4,7)].map((v,i)=>v+up[i]*(2+e*.2)+north[i]*(e-4));
            data.set([...center.map((v,i)=>v-north[i]),.08,
              ...center.map((v,i)=>v+north[i]),30,1,.8,.6,0],e*12);
          }
        }
        resources.set(binding,buffer(data,storage));await save('scene-'+binding+'.bin',data);
      }
      const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
      device.queue.writeTexture({texture:dummy},new Uint8Array([90,105,65,255]),{bytesPerRow:4},[1,1]);
      const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
      const sceneLayout=device.createBindGroupLayout({entries:p.contracts.sceneLayout});
      const sceneGroup=device.createBindGroup({layout:sceneLayout,entries:p.contracts.sceneLayout.map(e=>({binding:e.binding,
        resource:e.buffer?{buffer:resources.get(e.binding)}:e.binding===2?sampler:dummy.createView()}))});
      const targets=new Map();
      for(const b of p.contracts.bindings[p.contracts.passLayouts.direct])targets.set(b,own(device.createTexture({size:[width,height],format:b===0?'rgba32float':'rgba16float',
        usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST})));
      const primaryLayout=device.createBindGroupLayout({entries:p.contracts.layouts.primary});
      const primaryGroup=device.createBindGroup({layout:primaryLayout,entries:p.contracts.bindings.primary.map(binding=>({binding,resource:targets.get(binding).createView()}))});
      const trace=await compile('primary-trace',p.trace,device.createPipelineLayout({bindGroupLayouts:[sceneLayout,primaryLayout]}),'traceMain');
      const primaryEncoder=device.createCommandEncoder(),primaryPass=primaryEncoder.beginComputePass();
      primaryPass.setPipeline(trace);primaryPass.setBindGroup(0,sceneGroup);primaryPass.setBindGroup(1,primaryGroup);
      primaryPass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));primaryPass.end();
      device.queue.submit([primaryEncoder.finish()]);await device.queue.onSubmittedWorkDone();
      const primaryBytes=new Map();
      for(const binding of [0,1,2,3]){
        const row=width*(binding===0?16:8),read=buffer(row*height,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
        const encoder=device.createCommandEncoder();encoder.copyTextureToBuffer({texture:targets.get(binding)},{buffer:read,bytesPerRow:row},[width,height]);
        device.queue.submit([encoder.finish()]);const bytes=await readBuffer(read);primaryBytes.set(binding,bytes);await save('primary-'+binding+'.bin',bytes);
        if(reference)assert.deepEqual(bytes,Buffer.from(reference['primary-'+binding+'.bin']));
      }
      const witnesses=summarizeIndirectPrimaryWitnesses({frame,geometry:scene.geometry,hit:primaryBytes.get(0),material:primaryBytes.get(2),width,height});
      await save('witnesses.json',witnesses);
      if(skyRich)assert.ok(witnesses.skyPixels>pixels*.9,'Actual primary must be sky-rich');
      else assert.equal(witnesses.passed,true,JSON.stringify(witnesses));
      assert.ok(witnesses.skyPixels>0,'Sky-miss producer must execute');
      const effectsLayout=device.createBindGroupLayout({entries:p.contracts.layouts[p.contracts.passLayouts.direct]});
      const effectsGroup=device.createBindGroup({layout:effectsLayout,entries:p.contracts.bindings[p.contracts.passLayouts.direct].map(binding=>({binding,resource:targets.get(binding).createView()}))});
      const layouts=Object.fromEntries(['write','read'].map(key=>[key,device.createBindGroupLayout({entries:[
        {binding:0,visibility:4,buffer:{type:key==='read'?'read-only-storage':'storage'}},
        {binding:1,visibility:4,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:16}}]})]));
      context.GPUBufferUsage=GPUBufferUsage;
      for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js'])
        vm.runInNewContext(await readFile(new URL('../rhi/'+file,import.meta.url),'utf8'),context);
      const transportPipelineLayouts=Object.fromEntries(['write','read'].map(key=>[key,
        device.createPipelineLayout({bindGroupLayouts:[sceneLayout,effectsLayout,layouts[key]]})]));
      const skyLayouts=skyViewPolicy?{
        storage:device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'storage',minBindingSize:16}}]}),
        uniform:device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:16}}]}),
        empty:device.createBindGroupLayout({entries:[]}),
      }:null;
      const banks={};
      for(const [name,graph] of Object.entries(graphs)){
        const catalog=graph.manifest.stageCatalog??h.manifest.DIRECT_TRANSPORT_STAGES;
        const stages=graph.manifest.executionStageIds?h.window.EngineDirectShadowQueryBuilder.executionStages(graph):catalog;
        const pipelines={};
        for(const stage of catalog)pipelines[stage.id]=await compile(name+'-'+stage.id,graph.files[stage.file],
          skyViewPolicy&&name==='candidate'&&stage.id==='directPrepare'
            ?device.createPipelineLayout({bindGroupLayouts:[sceneLayout,effectsLayout,layouts.write,skyLayouts.uniform]})
            :transportPipelineLayouts[stage.readonly?'read':'write'],'directMain');
        let skyOwner,skyProducer;
        if(skyViewPolicy&&name==='candidate'){
          skyProducer=await compile('sky-view-producer',skySplit.producer,
            device.createPipelineLayout({bindGroupLayouts:[sceneLayout,skyLayouts.empty,skyLayouts.empty,skyLayouts.storage]}),skySplit.producerEntryPoint);
          const empty=device.createBindGroup({layout:skyLayouts.empty,entries:[]});
          skyOwner=createPrimarySkyViewOwner({device,storageLayout:skyLayouts.storage,uniformLayout:skyLayouts.uniform,
            emptyGroups:[empty,empty],maxViews:1});skyOwners.push(skyOwner);
        }
        let scratch;
        const diagnosticDevice={limits:device.limits,createBindGroup:descriptor=>device.createBindGroup(descriptor),
          createBuffer(descriptor){const isScratch=descriptor.label==='direct-tile-scratch';
            const b=device.createBuffer(isScratch?{...descriptor,usage:descriptor.usage|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}:descriptor);
            if(isScratch)scratch=b;return b;}};
        const dispatchRules=depthPolicy?h.window.EngineDirectQueryComposer.getQueryDispatchRules(graph.manifest):null;
        const demandRules=demandPolicy?h.window.EngineDirectQueryComposer.getQueryDemandRules(graph.manifest):null;
        const owner=h.window.EngineWebGPUGlassTransport.createWebGPUTransport({device:diagnosticDevice,layouts,
          ...(fusionDepthPolicy&&name==='candidate'?{resolveDispatchDepths:createDirectShadowPhaseFusionDepthResolver(laneGraph,graph,h.window.EngineWgslModuleSelector)}:{}),
          ...(depthPolicy&&(name==='candidate'||demandPolicy)?{resolveDispatchDepths:mode=>h.window.EngineDirectQueryComposer.resolveQueryDispatchDepths(dispatchRules,mode)}:{}),
          ...(demandPolicy&&name==='candidate'?{optionalStageIds:demandRules.optionalStageIds,
            resolveDispatchMask:demand=>h.window.EngineDirectQueryComposer.resolveQueryDispatchMask(demandRules,demand)}:{}),
          recordStride:graph.manifest.bytesPerPixel,targetWidth:width,targetHeight:height,stages,label:'direct'});
        owners.push(owner);assert.ok(scratch);
        const poisonWords=skyResetPolicy&&name==='candidate'?skyResetPoison(scratch.size):new Uint32Array(scratch.size/4).fill(0x7fc01234);
        if(skyResetPolicy)await save(name+'-scratch-poison.bin',poisonWords);
        banks[name]={owner,pipelines,scratch,stages,skyOwner,skyProducer,poison:buffer(poisonWords,GPUBufferUsage.COPY_SRC),
          scratchRead:buffer(scratch.size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ)};
      }
      const outputTexture=targets.get(4),row=width*8;
      assert.ok(outputTexture,'Direct output binding4 required');
      const outputPoison=buffer(new Uint16Array(pixels*4).fill(0x7e00),GPUBufferUsage.COPY_SRC);
      const outputRead=buffer(row*height,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const queries=own(device.createQuerySet({type:'timestamp',count:2}));
      const timeResolve=buffer(256,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC);
      const timeRead=buffer(16,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      const modeOutputs=new Map();
      const originalSun=frame.slice(40,43);
      for(const mode of skyRich?[-1,-3]:skyViewPolicy?[0,.5,1.5,2,2.5,3,-1,-3]:emitterBatchPolicy?[0,.5,1.5,2,2.5,3,-1,-2]:depthPolicy||windowSeparationPolicy?[0,.5,1.5,2,2.5,3,-1]:[0,2,3,-1]){
        frame[14]=Math.max(mode,0);frame[35]=mode<0?0:4;
        if(skyViewPolicy)frame.set(originalSun.map(v=>mode===-3?-v:v),40);
        if(emitterBatchPolicy)frame[90]=mode===-2?0:8;
        device.queue.writeBuffer(resources.get(0),0,frame);
        if(reference&&reference['mode-'+mode+'-frame.bin'])assert.deepEqual(Buffer.from(frame.buffer,frame.byteOffset,frame.byteLength),Buffer.from(reference['mode-'+mode+'-frame.bin']));
        await save('mode-'+mode+'-frame.bin',frame);
        let expected;
        for(let sample=fusionPolicy?-12:-1;sample<(fusionPolicy?28:4);sample++)for(const name of candidateOnly||retainedBaseline&&!cost?['candidate']:sample%2===0?['baseline','candidate']:['candidate','baseline']){
          const b=banks[name];b.owner.beginFrame();await progress({phase:'dispatch',name,mode,sample});
          const encoder=device.createCommandEncoder();
          encoder.copyBufferToTexture({buffer:outputPoison,bytesPerRow:row},{texture:outputTexture},[width,height]);
          encoder.copyBufferToBuffer(b.poison,0,b.scratch,0,b.scratch.size);
          let passes=0,skyGroup;const actualDispatches=[];
          const timedEncoder={beginComputePass(descriptor){passes++;return encoder.beginComputePass({...descriptor,
            timestampWrites:{querySet:queries,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}});}};
          if(b.skyOwner)timedEncoder.beginComputePass=descriptor=>{
            passes++;
            const pass=encoder.beginComputePass({...descriptor,timestampWrites:{querySet:queries,
              ...(passes===1?{beginningOfPassWriteIndex:0}:{endOfPassWriteIndex:1})}});
            return{setPipeline(p){pass.setPipeline(p);if(p===b.pipelines.directPrepare)pass.setBindGroup(3,skyGroup);},
              setBindGroup:(...args)=>pass.setBindGroup(...args),dispatchWorkgroups:(...args)=>pass.dispatchWorkgroups(...args),end:()=>pass.end()};
          };
          if(depthPolicy||fusionDepthPolicy&&name==='candidate')timedEncoder.beginComputePass=descriptor=>{
            passes++;const pass=encoder.beginComputePass({...descriptor,timestampWrites:{querySet:queries,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}});
            return {setPipeline:p=>pass.setPipeline(p),setBindGroup:(...a)=>pass.setBindGroup(...a),end:()=>pass.end(),
              dispatchWorkgroups:(...a)=>{actualDispatches.push(a);pass.dispatchWorkgroups(...a);}};
          };
          const start=performance.now();
          if(b.skyOwner){
            b.skyOwner.beginFrame({});
            const request={slot:0,viewToken:{},sourceToken:{},pipeline:b.skyProducer,sceneGroup};
            b.skyOwner.prepare(timedEncoder,request);
            skyGroup=b.skyOwner.acquire({...request,encoder:timedEncoder});
            b.lastSkyGroup=skyGroup;
          }
          b.owner.encode(timedEncoder,b.pipelines,sceneGroup,effectsGroup,width,height,0,
            {shadowMode:frame[14],sourceDemand:{headlampIntensity:frame[35],lineCount:frame[90]}});
          const encodeMs=performance.now()-start;assert.equal(passes,b.skyOwner?2:1);
          encoder.copyTextureToBuffer({texture:outputTexture},{buffer:outputRead,bytesPerRow:row},[width,height]);
          encoder.copyBufferToBuffer(b.scratch,0,b.scratchRead,0,b.scratch.size);
          encoder.resolveQuerySet(queries,0,2,timeResolve,0);encoder.copyBufferToBuffer(timeResolve,0,timeRead,0,16);
          const submitStart=performance.now();device.queue.submit([encoder.finish()]);
          if(b.skyOwner)b.skyOwner.submitted();
          const submitMs=performance.now()-submitStart;
          const bytes=await readBuffer(outputRead),timestamps=await readBuffer(timeRead),scratchBytes=await readBuffer(b.scratchRead);
          const gpuMs=Number(timestamps.readBigUInt64LE(8)-timestamps.readBigUInt64LE(0))/1e6;
          assert.ok(Number.isFinite(gpuMs)&&gpuMs>0);
          let positive=0;
          for(let i=0;i<pixels;i++)for(let c=0;c<4;c++){
            const v=decodeHalf(bytes.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(v)&&v>=0);
            if(c===3)assert.equal(v,1);else if(v>1e-5)positive++;
          }
          // Opposite-Sun/no-local-light fixture may legitimately be black.
          if(!skyViewPolicy||mode!==-3)assert.ok(positive>100);
          if(expected)assert.deepEqual(bytes,expected,'Every output word must match the canonical complete graph');else expected=bytes;
          if(reference&&reference[`mode-${mode}-baseline-0.bin`])assert.deepEqual(bytes,Buffer.from(reference[`mode-${mode}-baseline-0.bin`]),'Retained canonical output must match');
          if(name==='candidate'&&!retainedBaseline&&!defaultSegmentPolicy&&!skyResetPolicy&&!emitterBatchPolicy&&!windowSeparationPolicy&&!skyViewPolicy)for(let i=0;i<64*height;i++){
            assert.equal(scratchBytes.readUInt32LE(i*240+16),1,'Headlamp schedule must finish');
            assert.equal(scratchBytes.readUInt32LE(i*240+28),0,'No unfinished/invalid query');
            assert.equal(scratchBytes.readUInt32LE(i*240+68),0,'Readiness must be consumed');
          }
          if(name==='candidate'&&(variant==='sky'||combinedPool))for(let i=0;i<64*height;i++){
            const start=i*464;
            assert.equal(scratchBytes.readUInt32LE(start+32),0,'Sky query errors must remain zero');
            if(scratchBytes.readUInt32LE(start+28)===1)assert.equal(scratchBytes.readUInt32LE(start+24),2,'Sky record must be resolved');
          }
          if(name==='candidate'&&combinedPool){
            let consumed=0;for(let i=0;i<64*height;i++)if(scratchBytes.readUInt32LE(i*464+20)===4)consumed++;
            assert.ok(consumed>100,'Reused surface solar slot must execute');
            if(sample===0)await save(`mode-${mode}-combined-scratch.bin`,scratchBytes);
          }
          if(variant==='solar'){
            let consumed=0;
            for(let i=0;i<64*height;i++){
              const state=scratchBytes.readUInt32LE(i*48+28);
              assert.ok(state===1||state===4,'Every solar query must be inactive or consumed');
              if(state===4)consumed++;
            }
            assert.ok(consumed>100,'Actual surface solar queries must execute');
            if(sample===0)await save(`mode-${mode}-solar-scratch.bin`,scratchBytes);
          }
          if(sample>=0||fusionPolicy){await save(`mode-${mode}-${name}-${sample}.bin`,bytes);
            await save(`mode-${mode}-${name}-${sample}-timestamps.bin`,timestamps);
            records.push({mode,name,sample,gpuMs,encodeMs,submitMs,positive,exact:true,...(depthPolicy||fusionDepthPolicy&&name==='candidate'?{dispatches:actualDispatches}:{})});
            await writeFile(join(output,'records.json'),JSON.stringify(records,null,2));}
        }
        modeOutputs.set(mode,expected);
      }
      const off=modeOutputs.get(-1);let headlampWitnessChannels=0;
      if(!skyRich)for(let i=0;i<pixels;i++)for(let c=0;c<3;c++)
        if(modeOutputs.get(0).readUInt16LE(i*8+c*2)!==off.readUInt16LE(i*8+c*2))headlampWitnessChannels++;
      if(!skyRich)assert.ok(headlampWitnessChannels>100,'Local source must actually affect the primary scene');
      await save('local-light-witness.json',{headlampWitnessChannels});
      if(skyViewPolicy){
        let changed=0;const night=modeOutputs.get(-3);
        for(let i=0;i<pixels;i++)if(!off.subarray(i*8,i*8+6).equals(night.subarray(i*8,i*8+6)))changed++;
        assert.ok(changed>100);await save('sky-view-sun-witness.json',{changedPixels:changed});
      }
      if(skyRich){
        const b=banks.candidate,controls=[];
        frame.set(originalSun,40);frame[14]=0;frame[35]=0;
        device.queue.writeBuffer(resources.get(0),0,frame);
        await save('sky-controls-frame.bin',frame);
        const poisonState=buffer(new Uint32Array(4).fill(0x7fc01234),GPUBufferUsage.UNIFORM);
        const poisonGroup=device.createBindGroup({layout:skyLayouts.uniform,
          entries:[{binding:0,resource:{buffer:poisonState,size:16}}]});
        for(const[name,group]of [['stale-night',b.lastSkyGroup],['omitted-producer',poisonGroup]]){
          const encoder=device.createCommandEncoder();
          b.skyOwner.beginFrame({});
          assert.throws(()=>b.skyOwner.acquire({encoder,slot:0,viewToken:{},sourceToken:{}}));
          b.skyOwner.discard();
          b.owner.beginFrame();
          encoder.copyBufferToTexture({buffer:outputPoison,bytesPerRow:row},{texture:outputTexture},[width,height]);
          encoder.copyBufferToBuffer(b.poison,0,b.scratch,0,b.scratch.size);
          // Deliberately bypass acquire to prove stale/omitted data corrupts an actual sky image.
          const bypass={beginComputePass(descriptor){const pass=encoder.beginComputePass(descriptor);
            return{setPipeline(p){pass.setPipeline(p);if(p===b.pipelines.directPrepare)pass.setBindGroup(3,group);},
              setBindGroup:(...args)=>pass.setBindGroup(...args),dispatchWorkgroups:(...args)=>pass.dispatchWorkgroups(...args),end:()=>pass.end()};}};
          b.owner.encode(bypass,b.pipelines,sceneGroup,effectsGroup,width,height,0);
          encoder.copyTextureToBuffer({texture:outputTexture},{buffer:outputRead,bytesPerRow:row},[width,height]);
          device.queue.submit([encoder.finish()]);const bytes=await readBuffer(outputRead);
          let mismatches=0,nonfinite=0;
          for(let i=0;i<pixels;i++)for(let c=0;c<3;c++){
            const at=i*8+c*2;
            if(bytes.readUInt16LE(at)!==off.readUInt16LE(at))mismatches++;
            if(!Number.isFinite(decodeHalf(bytes.readUInt16LE(at))))nonfinite++;
          }
          assert.ok(mismatches>100,'Control must affect actual sky output');
          if(name==='omitted-producer')assert.ok(nonfinite>100);
          await save('sky-control-'+name+'.bin',bytes);controls.push({name,mismatches,nonfinite});
        }
        await save('sky-controls.json',controls);
      }
      if(emitterBatchPolicy){
        let lineWitnessChannels=0;
        const dark=modeOutputs.get(-2);
        for(let i=0;i<pixels;i++)for(let c=0;c<3;c++)
          if(off.readUInt16LE(i*8+c*2)!==dark.readUInt16LE(i*8+c*2))lineWitnessChannels++;
        assert.ok(lineWitnessChannels>100,'Line emitters must affect actual receivers');
        await save('emitter-batch-witness.json',{lineWitnessChannels,
          bytesPerPixel:candidate.manifest.bytesPerPixel,recordsPerPixel:candidate.manifest.recordsPerPixel});
      }
      if(segmentPolicy){
        const probeWidth=64,probeHeight=32,count=probeWidth*probeHeight,stride=464;
        const scratch=banks.candidate.scratch,read=banks.candidate.scratchRead;
        assert.ok(scratch.size>=count*stride);
        const input=new Float32Array(count*stride/4),m=scene.metadata;
        const up=m.up,east=m.east,north=m.north;
        assert.ok([up,east,north].every(v=>Array.isArray(v)&&v.length===3));
        const heights=[-4,-2,-.1,0,.1,1,5,50],offsets=[0,25,100,1000];
        for(let y=0;y<probeHeight;y++)for(let x=0;x<probeWidth;x++){
          const at=(y*probeWidth+x)*stride/4;
          const angle=(x%16)*Math.PI/8,elevation=[-1,-.15,-.001,.15][Math.floor(x/16)];
          const direction=up.map((v,i)=>v*elevation+(east[i]*Math.cos(angle)+north[i]*Math.sin(angle))*Math.sqrt(1-elevation*elevation));
          const origin=up.map((v,i)=>frame[4+i]+v*heights[y%8]+east[i]*offsets[Math.floor(y/8)]);
          input.set(origin,at+12);input.set(direction,at+16);
        }
        await save('segment-input.bin',input);
        const main=`fn directMain(@builtin(global_invocation_id) gid: vec3u) {
  let index = gid.y * 256u + gid.x;
  if (index >= arrayLength(&directStageRecords)) { return; }
  let ro = directStageRecords[index].skyQueries[0].origin;
  let rd = directStageRecords[index].skyQueries[0].position;
  directLocalSegmentEnabled = directStageRecords[index].skyActive == 2u;
  directLocalSegmentEnd = directStageRecords[index].skyQueries[0].root;
  let root = intersectGravityBody(ro, rd);
  directStageRecords[index].color = vec3f(root);
}`;
        const tile=buffer(new Uint32Array([0,0,probeWidth,probeHeight]),GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
        const group=device.createBindGroup({layout:layouts.write,entries:[{binding:0,resource:{buffer:scratch}},
          {binding:1,resource:{buffer:tile}}]});
        const snapshots={},pipelines={};
        for(const [name,graph]of [['reference',phaseGraph],['candidate',candidate]]){
          await progress({phase:'segment-boundaries',name});
          const source=graph.files['direct-shadow-body.wgsl'];
          const code=source.replace(h.builder.functionRange(source,'directMain').text,main)
            +(name==='reference'?'\nvar<private> directLocalSegmentEnabled:bool;\nvar<private> directLocalSegmentEnd:f32;\n':'');
          pipelines[name]=await compile('segment-probe-'+name,code,transportPipelineLayouts.write,'directMain');
        }
        const capture=async(name,pipeline,data)=>{
          await progress({phase:'segment-boundaries-dispatch',name});
          device.queue.writeBuffer(scratch,0,data);
          const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
          pass.setPipeline(pipeline);pass.setBindGroup(0,sceneGroup);pass.setBindGroup(1,effectsGroup);pass.setBindGroup(2,group,[0]);
          const records=data.byteLength/stride;assert.equal(records%256,0);
          pass.dispatchWorkgroups(32,records/256/8);pass.end();
          encoder.copyBufferToBuffer(scratch,0,read,0,data.byteLength);device.queue.submit([encoder.finish()]);
          snapshots[name]=(await readBuffer(read)).subarray(0,data.byteLength);await save('segment-'+name+'.bin',snapshots[name]);
        };
        await capture('reference',pipelines.reference,input);
        const expanded=new Float32Array(count*13*stride/4),flags=new Uint32Array(expanded.buffer);
        for(let n=0;n<count;n++){
          const root=snapshots.reference.readFloatLE(n*stride),bits=snapshots.reference.readUInt32LE(n*stride);
          const adjacent=new ArrayBuffer(8),floats=new Float32Array(adjacent),words=new Uint32Array(adjacent);
          words[0]=bits-1;words[1]=bits+1;
          const ends=[.014999,.015,.015001,.02,.04,.1,1,10,100,1e4,root>0?floats[0]:1,root,root>0?floats[1]:1];
          for(let i=0;i<13;i++){
            const at=(n*13+i)*stride/4;
            expanded.set(input.subarray(n*stride/4+12,n*stride/4+20),at+12);
            expanded[at+15]=ends[i];flags[at+7]=2;
          }
        }
        await save('segment-expanded-input.bin',expanded);
        await capture('candidate',pipelines.candidate,expanded);
        for(let n=0;n<count*13;n++)flags[n*stride/4+7]=0;
        await capture('control',pipelines.candidate,expanded);
        let blocked=0,shortened=0,misses=0;
        for(let n=0;n<count;n++)for(let i=0;i<13;i++){
          const at=(n*13+i)*stride,a=snapshots.reference,b=snapshots.candidate;
          const root=a.readFloatLE(n*stride),limited=b.readFloatLE(at),end=b.readFloatLE(at+60);
          assert.ok([root,limited,end].every(Number.isFinite));
          assert.equal(snapshots.control.readUInt32LE(at),a.readUInt32LE(n*stride),'Non-local cutoff is ignored');
          assert.equal(root>.015&&root<end,limited>.015&&limited<end,'Same finite local blocker');
          if(root>.015&&root<end){blocked++;assert.equal(b.readUInt32LE(at),a.readUInt32LE(n*stride),'Blocking root remains exact');}
          if(root!==limited)shortened++;if(root<0)misses++;
        }
        assert.ok(blocked>100&&shortened>100&&misses>100);
        await save('segment-probe.json',{width:probeWidth,height:probeHeight,tests:count*13,blocked,shortened,misses,
          scope:'Real Earth relief rays and cutoff/root ULP boundaries; not all world tiers or native/window performance'});
      }
      if(!cost&&(variant==='solar'||combinedPool)){
        const b=banks.candidate,controls=[];
        const stride=candidate.manifest.bytesPerPixel;
        if(localPool){
          frame[14]=0;frame[35]=4;device.queue.writeBuffer(resources.get(0),0,frame);
          await save('controls-frame.bin',frame);
        }
        const captureSchedule=async(stages,controlWidth)=>{
          let scratch;
          const host={limits:device.limits,createBindGroup:d=>device.createBindGroup(d),createBuffer(d){
            const isScratch=d.label==='direct-tile-scratch';const value=device.createBuffer(isScratch?{...d,usage:d.usage|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}:d);
            if(isScratch)scratch=value;return value;}};
          const diagnostic=h.window.EngineWebGPUGlassTransport.createWebGPUTransport({device:host,layouts,
            recordStride:stride,targetWidth:width,targetHeight:height,stages,label:'direct'});
          owners.push(diagnostic);assert.ok(scratch);
          const read=buffer(scratch.size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
          diagnostic.beginFrame();const encoder=device.createCommandEncoder();
          encoder.copyBufferToBuffer(b.poison,0,scratch,0,scratch.size);
          diagnostic.encode(encoder,b.pipelines,sceneGroup,effectsGroup,controlWidth,height,0);
          encoder.copyBufferToBuffer(scratch,0,read,0,scratch.size);
          device.queue.submit([encoder.finish()]);const bytes=await readBuffer(read);
          diagnostic.dispose();
          return bytes;
        };
        const sunOmissions=['directSunShadowPrepare','directSunShadowBody','directSunShadowCharacter','directSolarVisibility'];
        for(const omit of ['directSolarAirPrepare','directSolarAirBody','directSolarLighting',...(combinedPool?['directSkyResolve']:[]),
          ...(localPool?['directShadowPrepare','directShadowBody','directShadowCharacter','directShadowReduce','directLighting']:[]),
          ...(directional?sunOmissions:[])]){
          const stages=b.stages.filter(stage=>stage.id!==omit);
          const sunControl=directional&&sunOmissions.includes(omit);
          // Non-gravity Sun receivers and a sky witness occur in the first tile.
          const controlWidth=omit==='directSkyResolve'||sunControl?256:width;
          const inspectedPixels=(controlWidth===256?256:64)*height;
          let expectedInvalid=null,prefixName=null;
          if(omit==='directSunShadowBody'||omit==='directSunShadowCharacter'){
            const at=b.stages.findIndex(stage=>stage.id===omit);assert.ok(at>0);
            const prefix=await captureSchedule(b.stages.slice(0,at),controlWidth);
            prefixName='negative-'+omit+'-prefix.bin';await save(prefixName,prefix);
            expectedInvalid=0;const wanted=omit==='directSunShadowBody'?2:3;
            for(let i=0;i<inspectedPixels;i++){
              const start=i*stride;if(prefix.readUInt32LE(start+28)!==3)continue;
              assert.equal(prefix.readUInt32LE(start+32),0);
              const count=prefix.readUInt32LE(start+36);assert.ok(count<=10);
              for(let lane=0;lane<count;lane++)if(prefix.readUInt32LE(start+48+lane*32+28)===wanted){expectedInvalid++;break;}
            }
            assert.ok(expectedInvalid>0,'Sun omission must have real pending queries');
          }
          const bytes=await captureSchedule(stages,controlWidth);
          let invalid=0;
          for(let i=0;i<inspectedPixels;i++){
            if(combinedPool){
              const start=i*stride;
              if(bytes.readUInt32LE(start+32)!==0||(bytes.readUInt32LE(start+28)===1&&bytes.readUInt32LE(start+24)!==2))invalid++;
            }else if(![1,4].includes(bytes.readUInt32LE(i*48+28)))invalid++;
          }
          await save('negative-'+omit+'-scratch.bin',bytes);
          if(omit==='directSkyResolve'){
            expectedInvalid=0;
            for(let y=0;y<height;y++)for(let x=0;x<controlWidth;x++)
              if(primaryBytes.get(0).readFloatLE((y*width+x)*16+12)<0)expectedInvalid++;
            assert.ok(expectedInvalid>0,'The inspected tile must contain actual sky misses');
            assert.equal(invalid,expectedInvalid,'Every actual sky miss must reject omitted resolve');
          }else if(sunControl){
            if(expectedInvalid===null){
              expectedInvalid=0;
              for(let y=0;y<height;y++)for(let x=0;x<controlWidth;x++){
                const index=y*width+x,flags=Math.floor(decodeHalf(primaryBytes.get(2).readUInt16LE(index*8+4))+.01);
                if(primaryBytes.get(0).readFloatLE(index*16+12)>=0&&!(flags&4))expectedInvalid++;
              }
            }
            assert.ok(expectedInvalid>0);assert.equal(invalid,expectedInvalid,'Every dependent receiver must reject omitted Sun work');
          }else assert.ok(invalid>100,omit+' must not look complete');
          controls.push({omit,invalid,inspectedPixels,expectedInvalid,...(prefixName?{prefixName}:{})});
        }
        await save('solar-controls.json',controls);
      }
      if(variant==='dispatch'||cost){
        frame[14]=2;frame[35]=4;device.queue.writeBuffer(resources.get(0),0,frame);
        for(const [name,b] of Object.entries(banks)){
          await progress({phase:'stage-profile',name});b.owner.beginFrame();
          const count=b.stages.length*2*2,qs=own(device.createQuerySet({type:'timestamp',count}));
          const resolve=buffer(count*8,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC);
          const read=buffer(count*8,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
          const encoder=device.createCommandEncoder();
          encoder.copyBufferToTexture({buffer:outputPoison,bytesPerRow:row},{texture:outputTexture},[width,height]);
          encoder.copyBufferToBuffer(b.poison,0,b.scratch,0,b.scratch.size);
          let index=0,current;const groups=new Map();
          const diagnosticEncoder={beginComputePass(){return{
            setPipeline(pipeline){current=pipeline;},setBindGroup(slot,group,offsets){groups.set(slot,{group,offsets});},
            dispatchWorkgroups(...args){const pass=encoder.beginComputePass({timestampWrites:{querySet:qs,
              beginningOfPassWriteIndex:index++,endOfPassWriteIndex:index++}});
              pass.setPipeline(current);for(const [slot,{group,offsets}]of groups)pass.setBindGroup(slot,group,offsets);
              pass.dispatchWorkgroups(...args);pass.end();},end(){}};}};
          b.owner.encode(diagnosticEncoder,b.pipelines,sceneGroup,effectsGroup,width,height,0,
            {shadowMode:frame[14],sourceDemand:{headlampIntensity:frame[35],lineCount:frame[90]}});assert.equal(index,count);
          encoder.copyTextureToBuffer({texture:outputTexture},{buffer:outputRead,bytesPerRow:row},[width,height]);
          encoder.resolveQuerySet(qs,0,count,resolve,0);encoder.copyBufferToBuffer(resolve,0,read,0,count*8);
          device.queue.submit([encoder.finish()]);const bytes=await readBuffer(outputRead),ticks=await readBuffer(read);
          assert.deepEqual(bytes,modeOutputs.get(2));await save(name+'-stage-profile.bin',ticks);
          const stages=[];for(let i=0;i<count/2;i++){
            const ms=Number(ticks.readBigUInt64LE(i*16+8)-ticks.readBigUInt64LE(i*16))/1e6;
            assert.ok(Number.isFinite(ms)&&ms>=0);stages.push({tile:Math.floor(i/b.stages.length),id:b.stages[i%b.stages.length].id,ms});
          }
          assert.ok(stages.reduce((sum,s)=>sum+s.ms,0)>0);stageProfiles.push({name,stages});
          await writeFile(join(output,'stage-profiles.json'),JSON.stringify(stageProfiles,null,2));
        }
      }
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
    }finally{
      for(const skyOwner of skyOwners){try{skyOwner.discard();}catch{}await skyOwner.dispose();}
      await device.queue.onSubmittedWorkDone();for(const owner of owners)owner.dispose();
      if(scoped){const error=await device.popErrorScope();await save('failed-validation.json',{error:error?.message,errors});}
      for(const resource of owned.reverse())resource.destroy();closing=true;device.destroy();await lost;
    }
  });
  assert.deepEqual(errors,[]);
  if(fusionPolicy)assert.equal(records.length,640,'Eight modes, two roles, all 40 warm/measured samples required');
  await save('report.json',{scope:'Real Earth primary and complete Direct owner; placeholder materials, no actor/post/presentation; not game FPS',
    variant,skyRich,candidateOnly,legacyBatchReference,emitterPairs,canonicalParityVerified:!candidateOnly&&!legacyBatchReference,
    ...(fusionPolicy?{fusionPolicy,baseline:fusionCanonicalPolicy?'ordinary-direct':'legacy-query-lanes',warmupSamplesPerRoleMode:12,measuredSamplesPerRoleMode:28,
      fixtureRealdata:metadata.realdata,globalRelief:params.globalRelief}:{}),...(fusionDepthPolicy?{fusionDepthPolicy}:{}),
    ...(fusionCanonicalPolicy?{canonicalComparison:true}:{}),width,height,passed:true,errors,compiles,records,stageProfiles,pins,
    diagnostics:'Scratch COPY_SRC/COPY_DST and poison/readback outside owner timing. Stage profiles split passes and are diagnostic only.'});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
