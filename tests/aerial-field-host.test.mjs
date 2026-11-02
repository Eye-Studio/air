import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {chooseAerialField} from '../engine/render/aerial-field-policy.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createReliefPreparationLease} from '../rhi/relief-preparation-lease.mjs';
import {PRIMARY_PLANET_SEED_LAYOUT} from '../rhi/primary-planet-seed-resource.mjs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const groundView = Object.freeze({ cameraHeight: 2, atmosphereThickness: 1,
  atmosphereEnabled: true, cloudsEnabled: false, waterEnabled: false, worldRadius: 6371000, bodyCoverage: 1 });

async function fixture(extra = {}, hooks = {}) {
  const events = [], layouts = [], stages = [{ id: 'directLeaf', file: 'direct.wgsl' }];
  const passes = ['trace', 'resolve', 'output', 'atmosphere', 'outputDof'];
  const window = { EngineShaderChunks: { webgpuRay: {} }, EngineAerialFieldPolicy: {chooseAerialField}, EngineAerialField: {
    build(source) { events.push(['field', source]); return { producer: 'produce', resolve: 'resolve' }; },
  }, EngineWgslModuleSelector: hooks.selector ?? { selectStageModuleSource: (source, entry) => source + ':' + entry, functionRange() {} },
  EnginePrimaryPlanetSeedResource:{layout:PRIMARY_PLANET_SEED_LAYOUT},
  EngineReliefPreparationLease:{create:createReliefPreparationLease},
  EngineReliefOutwardComponents:hooks.outward ?? {
    applySolarGraph:graph=>({...graph,files:{...graph.files,'specular-solar-lighting.wgsl':'solar-outward'}})},
  EngineReliefDirectionalBuilder:hooks.builder ?? {
    applySolarSkyBodyDirectionalGraph:graph=>({...graph,files:{...graph.files,'specular-solar-lighting.wgsl':'solar-optimized'}}),
    applySolarParentERPDirectionalGraph:graph=>({...graph,files:{...graph.files,'specular-solar-lighting.wgsl':'solar-parent'}})},
  EngineRayPassManifest: {
    buildRayPassWGSL: (_, id, params) => { events.push(['source', id, params]); return id; },
    buildDirectTransportWGSL: () => ({ files: { 'direct.wgsl': 'direct' }, manifest: { bytesPerPixel: 16 } }),
    buildSpecularTransportWGSL:()=>hooks.graph ?? ({files:{'specular-solar-lighting.wgsl':'solar','specular-compose.wgsl':'compose'},manifest:{bytesPerPixel:16}}),
    getGlassTransportStages: () => [], getDirectTransportStages: () => stages,
    DIRECT_TRANSPORT_STAGES: stages, SPECULAR_TRANSPORT_STAGES: hooks.stages ?? [
      {id:'specularSolarLighting',file:'specular-solar-lighting.wgsl'}, {id:'specularCompose',file:'specular-compose.wgsl'}], GLOSSY_TRANSPORT_STAGES: [],
    PASSES: Object.fromEntries(passes.map(id => [id, { entryPoints: { compute: 'main' } }])),
    PRO_RENDER_CORE_ORDER: ['trace', 'direct', 'resolve', 'output'], PRO_RENDER_REFLECTION_ORDER: [], PRO_RENDER_OPTIONAL_ORDER: [],
  } };
  const device = {
    limits: { maxStorageTexturesPerShaderStage: 8 },
    createBindGroupLayout(desc) { const layout = { desc }; layouts.push(layout); return layout; },
    createPipelineLayout: desc => ({ desc }), createShaderModule: desc => ({ desc, getCompilationInfo: async () => ({ messages: [] }) }),
    createComputePipelineAsync: async desc => { events.push(['pipeline', desc]); return { desc }; },
  };
  vm.runInNewContext(read('rhi/webgpu-pro-pipelines.js'), { window, GPUShaderStage: { COMPUTE: 4 }, performance: { now: () => 0 }, console: { info() {} } });
  const pro = await window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 1, worldGeometry: true, primaryWater: false, primaryTransmission: false, cloudTransport: false,
    solarParentDirectionalBounds: false,
    sceneBuffers: {}, sceneTextures: {}, ...extra,
  });
  return { pro, events, layouts, device, window };
}

test('primary planet seed uses a third sampled group only on Trace with an explicit source flag', async () => {
  const f = await fixture({globalRelief:true,primaryPlanetSeed:true});
  await f.pro.compilePass('trace'); await f.pro.compilePass('resolve');
  const trace = f.events.find(e=>e[0]==='pipeline' && e[1].label==='pro-trace-pipeline')[1];
  const resolve = f.events.find(e=>e[0]==='pipeline' && e[1].label==='pro-resolve-pipeline')[1];
  assert.equal(trace.layout.desc.bindGroupLayouts.length,3);
  assert.equal(trace.layout.desc.bindGroupLayouts[2],f.pro.primaryPlanetSeedLayout);
  assert.equal(resolve.layout.desc.bindGroupLayouts.length,2);
  assert.equal(f.events.find(e=>e[0]==='source' && e[1]==='trace')[2].primaryPlanetSeed,true);
  assert.equal(f.events.find(e=>e[0]==='source' && e[1]==='resolve')[2].primaryPlanetSeed,false);
  assert.equal(f.pro.primaryPlanetSeedLayout.desc,PRIMARY_PLANET_SEED_LAYOUT);
  await f.pro.stopCompilation();
  for (const patch of [{primaryPlanetSeed:1},{globalRelief:false},{worldGeometry:false},{planetMeshAggregate:true}])
    await assert.rejects(fixture({globalRelief:true,primaryPlanetSeed:true,...patch}),/Primary planet seed/);
});

test('actual frame dispatch requires seed binding before opening Trace and never binds it on other passes', () => {
  const source=read('rhi/webgpu-frame-targets.js'),start=source.indexOf('      dispatchProRender('),end=source.indexOf('      dispose:',start);
  const dispatch=vm.runInNewContext('({'+source.slice(start,end)+'}).dispatchProRender',{
    window:{},aerialComparison:null,solarSkyComparison:null,targetWidth:16,targetHeight:16});
  const calls=[],encoder={beginComputePass:()=>{calls.push(['begin']);return{
    setPipeline:p=>calls.push(['pipeline',p]),setBindGroup:(i,g)=>calls.push(['bind',i,g]),
    dispatchWorkgroups(){},end(){}};}};
  const pro={primaryPlanetSeed:true,pipelines:{trace:'trace',resolve:'resolve'},getDispatchPlan:()=>({passes:['trace','resolve']})};
  assert.throws(()=>dispatch(encoder,pro,{},{}),/seed binding/); assert.equal(calls.length,0);
  const seed={}; dispatch(encoder,pro,{}, {trace:{},resolve:{}},{primaryPlanetSeedBindGroup:seed});
  assert.deepEqual(calls.filter(c=>c[0]==='bind'&&c[1]===2),[['bind',2,seed]]);
});

test('private outward Solar supports only qualified full/single sources and qualification revocation is absorbing for selection',async()=>{
  for(const reliefSourceCapability of ['full','single-point-v3']){
    const f=await fixture({globalRelief:true,reliefSourceCapability}),{pro}=f;
    await pro.compilePass('specular');
    await assert.rejects(pro.prepareSolarSkyComparison({variant:'outward-components'}),/fully prepared/);
    pro.setSolarOutwardPacketQualified(true);
    await pro.prepareSolarSkyComparison({variant:'outward-components'});
    const runtime=pro.getSolarSkyComparisonRuntime(),canonical=pro.pipelines;
    assert.equal(runtime.variant,'outward-components');
    assert.equal(pro.setSolarSkyTimingMode('candidate').actual,'candidate');
    const candidate=pro.getSolarSkyTimingPipelines();
    assert.notEqual(candidate.specularSolarLighting,canonical.specularSolarLighting);
    assert.equal(candidate.specularCompose,canonical.specularCompose);
    pro.setSolarOutwardPacketQualified(false);
    assert.equal(pro.getSolarSkyComparisonRuntime(),null);
    assert.equal(pro.getSolarSkyTimingStatus().actual,'canonical');
    assert.equal(pro.getSolarSkyTimingPipelines(),canonical);
    assert.throws(()=>pro.setSolarSkyTimingMode('candidate'),/Prepare/);
    pro.setSolarOutwardPacketQualified(true);
    assert.equal(pro.getSolarSkyTimingPipelines(),candidate,'validated publication may reuse the same bank pipeline');
    for(const value of [null,0,1,'true',undefined])assert.throws(()=>pro.setSolarOutwardPacketQualified(value),/boolean/);
    await pro.stopCompilation();
  }
  const f=await fixture({globalRelief:true,reliefSourceCapability:'point-pair-v3-v4'});
  await f.pro.compilePass('specular');f.pro.setSolarOutwardPacketQualified(true);
  await assert.rejects(f.pro.prepareSolarSkyComparison({variant:'outward-components'}),/fully prepared/);
  await f.pro.stopCompilation();
});

test('revoked packet during outward compilation cannot publish an eligible comparison runtime',async()=>{
  const f=await fixture({globalRelief:true});await f.pro.compilePass('specular');
  f.pro.setSolarOutwardPacketQualified(true);
  const create=f.device.createComputePipelineAsync;let finish,started;
  const entered=new Promise(resolve=>{started=resolve;});
  f.device.createComputePipelineAsync=async descriptor=>{started();await new Promise(resolve=>{finish=resolve;});return create(descriptor);};
  const pending=f.pro.prepareSolarSkyComparison({variant:'outward-components'});await entered;
  f.pro.setSolarOutwardPacketQualified(false);finish();await pending;
  assert.equal(f.pro.getSolarSkyComparisonRuntime(),null);
  assert.equal(f.pro.getSolarSkyTimingStatus().actual,'canonical');
  f.pro.setSolarOutwardPacketQualified(true);
  assert.ok(f.pro.getSolarSkyComparisonRuntime());await f.pro.stopCompilation();
});

test('Solar comparison explicitly prepares one separate leaf and never selects it for presentation',async()=>{
  const f=await fixture({globalRelief:true}),{pro}=f;
  assert.equal(pro.getSolarSkyComparisonRuntime(),null);
  await assert.rejects(pro.prepareSolarSkyComparison(),/fully prepared/);
  await pro.compilePass('specular');const original=pro.pipelines.specularSolarLighting;
  const before=f.events.filter(e=>e[0]==='pipeline').length;
  await pro.prepareSolarSkyComparison();const runtime=pro.getSolarSkyComparisonRuntime();
  assert.equal(runtime.variant,'scoped-sky');assert.equal(pro.getSolarSkyComparisonStatus().variant,'scoped-sky');
  assert.equal(pro.pipelines.specularSolarLighting,original);assert.equal(runtime.baseline.specularSolarLighting,original);
  assert.notEqual(runtime.candidate.specularSolarLighting,original);
  assert.equal(runtime.baseline.specularCompose,runtime.candidate.specularCompose);
  assert.equal(f.events.filter(e=>e[0]==='pipeline').length,before+1);
  await pro.prepareSolarSkyComparison();assert.equal(f.events.filter(e=>e[0]==='pipeline').length,before+1);
  await pro.stopCompilation();assert.equal(pro.getSolarSkyComparisonRuntime(),null);
});

test('Solar comparison faults are scoped and retry is explicit, no unsupported-bank compile',async()=>{
  const f=await fixture({globalRelief:true}),{pro}=f;await pro.compilePass('specular');
  const create=f.device.createComputePipelineAsync;let attempts=0;
  f.device.createComputePipelineAsync=async d=>{if(d.compute.module.desc.label==='solar-sky-comparison'){attempts++;throw Error('extra leaf failed');}return create(d);};
  await assert.rejects(pro.prepareSolarSkyComparison(),/extra leaf/);
  await assert.rejects(pro.prepareSolarSkyComparison(),/extra leaf/);assert.equal(attempts,1);
  assert.equal(pro.getSolarSkyComparisonStatus().state,'error');assert.ok(pro.pipelines.specular);
  f.device.createComputePipelineAsync=create;await pro.prepareSolarSkyComparison({retry:true});
  assert.ok(pro.getSolarSkyComparisonRuntime());await pro.stopCompilation();
  const other=await fixture();await assert.rejects(other.pro.prepareSolarSkyComparison(),/full-source world/);await other.pro.stopCompilation();
});

test('closing during Solar preparation rejects late publication and leaves canonical pipeline unchanged',async()=>{
  const f=await fixture({globalRelief:true});await f.pro.compilePass('specular');
  const original=f.pro.pipelines.specularSolarLighting,create=f.device.createComputePipelineAsync;
  let release,started=false;const gate=new Promise(resolve=>{release=resolve;});
  f.device.createComputePipelineAsync=async desc=>{if(desc.compute.module.desc.label==='solar-sky-comparison'){started=true;await gate;}return create(desc);};
  const preparing=f.pro.prepareSolarSkyComparison();
  while(!started)await new Promise(resolve=>setImmediate(resolve));
  const stopping=f.pro.stopCompilation();release();await assert.rejects(preparing,/disposed/);await stopping;
  assert.equal(f.pro.getSolarSkyComparisonRuntime(),null);assert.equal(f.pro.pipelines.specularSolarLighting,original);
});

test('Solar comparison preserves falsey rejection and still allows an explicit retry',async()=>{
  const f=await fixture({globalRelief:true});await f.pro.compilePass('specular');
  const create=f.device.createComputePipelineAsync;
  f.device.createComputePipelineAsync=async()=>{throw 0;};
  await assert.rejects(f.pro.prepareSolarSkyComparison(),error=>error===0);
  assert.equal(f.pro.getSolarSkyComparisonStatus().state,'error');assert.equal(f.pro.getSolarSkyComparisonStatus().error,'0');
  f.device.createComputePipelineAsync=create;await f.pro.prepareSolarSkyComparison({retry:true});
  assert.equal(f.pro.getSolarSkyComparisonStatus().state,'ready');await f.pro.stopCompilation();
});

test('both explicit Solar variants use their actual shared transform and retain exact selected source/other pipelines',async()=>{
  const h=await loadRayTransport('specular'),selector=h.window.EngineWgslModuleSelector,builder=h.window.EngineReliefDirectionalBuilder;
  const graph=h.manifest.buildSpecularTransportWGSL(h.ray,{maxSpheres:32,worldGeometry:true,globalRelief:true,
    primaryWater:false,cloudTransport:false,lineLighting:false});
  for(const variant of ['scoped-sky','parent-grazing']){
    const calls=[];
    const f=await fixture({globalRelief:true},{graph,stages:h.manifest.SPECULAR_TRANSPORT_STAGES,selector:{functionRange:selector.functionRange,
      selectStageModuleSource:(source,entry)=>source.includes('fn specularMain(')?selector.selectStageModuleSource(source,entry):source+':'+entry},
      builder:{applySolarSkyBodyDirectionalGraph(g,r){calls.push('scoped-sky');return builder.applySolarSkyBodyDirectionalGraph(g,r);},
        applySolarParentERPDirectionalGraph(g,r){calls.push('parent-grazing');return builder.applySolarParentERPDirectionalGraph(g,r);}}});
    await f.pro.compilePass('specular');const original=f.pro.pipelines.specularSolarLighting;
    await f.pro.prepareSolarSkyComparison({variant});assert.deepEqual(calls,[variant]);
    const runtime=f.pro.getSolarSkyComparisonRuntime(),transform=variant==='scoped-sky'
      ?builder.applySolarSkyBodyDirectionalGraph:builder.applySolarParentERPDirectionalGraph;
    const expected=selector.selectStageModuleSource(transform(graph,selector.functionRange).files['specular-solar-lighting.wgsl'],'specularMain');
    assert.equal(runtime.variant,variant);assert.equal(f.pro.getSolarSkyComparisonStatus().variant,variant);
    assert.equal(runtime.sources.baseline,selector.selectStageModuleSource(graph.files['specular-solar-lighting.wgsl'],'specularMain'));
    assert.equal(runtime.sources.candidate,expected);assert.equal(runtime.candidate.specularSolarLighting.desc.compute.module.desc.code,expected);
    assert.equal(f.pro.pipelines.specularSolarLighting,original,'canonical presentation remains original');
    for(const key of Object.keys(runtime.baseline))if(key!=='specularSolarLighting')assert.equal(runtime.baseline[key],runtime.candidate[key]);
    assert.match(expected,variant==='parent-grazing'?/fn parentERPDirectionalTrace\(/:/fn solarSkyBody_parentERPDirectionalTrace\(/);
    if(variant==='parent-grazing')assert.doesNotMatch(expected,/solarSkyBody_|blendERP/);
    await f.pro.stopCompilation();
  }
});

test('unsupported variants validate before work and per-bank mismatch cannot mutate pending/ready records',async()=>{
  const f=await fixture({globalRelief:true}),{pro}=f;await pro.compilePass('specular');
  const before=f.events.length;
  for(const variant of ['',null,false,0,'parent','SCOPED-SKY',{}])await assert.rejects(pro.prepareSolarSkyComparison({variant}),/Unsupported.*variant/);
  await assert.rejects(pro.prepareSolarSkyComparison({retry:1,variant:'parent-grazing'}),/boolean/);
  assert.equal(f.events.length,before);assert.equal(pro.getSolarSkyComparisonStatus().state,'unrequested');
  assert.equal(pro.getSolarSkyComparisonStatus().variant,null);
  let release,started=false;const gate=new Promise(resolve=>{release=resolve;}),create=f.device.createComputePipelineAsync;
  f.device.createComputePipelineAsync=async descriptor=>{
    if(descriptor.compute.module.desc.label==='solar-sky-comparison'){started=true;await gate;}return create(descriptor);
  };
  const pending=pro.prepareSolarSkyComparison({variant:'parent-grazing'});
  while(!started)await new Promise(resolve=>setImmediate(resolve));
  const state=pro.getSolarSkyComparisonStatus(),events=f.events.length;
  await assert.rejects(pro.prepareSolarSkyComparison(),/variant is locked/);
  await assert.rejects(pro.prepareSolarSkyComparison({retry:true,variant:'scoped-sky'}),/variant is locked/);
  assert.deepEqual(pro.getSolarSkyComparisonStatus(),state);assert.equal(f.events.length,events);
  assert.equal(pro.prepareSolarSkyComparison({variant:'parent-grazing'}),pending);
  release();await pending;const runtime=pro.getSolarSkyComparisonRuntime();
  await assert.rejects(pro.prepareSolarSkyComparison(),/variant is locked/);
  assert.equal(pro.getSolarSkyComparisonRuntime().candidate.specularSolarLighting,runtime.candidate.specularSolarLighting);
  await pro.prepareSolarSkyComparison({variant:'parent-grazing',retry:true});await pro.stopCompilation();
});

test('both variants retain falsey failures and only same-variant explicit retry may restart',async()=>{
  for(const variant of ['scoped-sky','parent-grazing'])for(const error of [0,false,null,undefined]){
    const f=await fixture({globalRelief:true});await f.pro.compilePass('specular');
    const create=f.device.createComputePipelineAsync;let attempts=0;
    f.device.createComputePipelineAsync=async()=>{attempts++;throw error;};
    await assert.rejects(f.pro.prepareSolarSkyComparison({variant}),reason=>reason===error);
    assert.equal(f.pro.getSolarSkyComparisonStatus().variant,variant);assert.equal(f.pro.getSolarSkyComparisonStatus().state,'error');
    await assert.rejects(f.pro.prepareSolarSkyComparison({variant}),reason=>reason===error);assert.equal(attempts,1);
    await assert.rejects(f.pro.prepareSolarSkyComparison({variant:variant==='scoped-sky'?'parent-grazing':'scoped-sky',retry:true}),/variant is locked/);
    assert.equal(attempts,1);f.device.createComputePipelineAsync=create;
    await f.pro.prepareSolarSkyComparison({variant,retry:true});assert.equal(f.pro.getSolarSkyComparisonRuntime().variant,variant);
    await f.pro.stopCompilation();
  }
});

test('parent variant retirement blocks late publication and transform contract drift blocks compilation',async()=>{
  const f=await fixture({globalRelief:true});await f.pro.compilePass('specular');
  let release,started=false;const gate=new Promise(resolve=>{release=resolve;}),create=f.device.createComputePipelineAsync;
  f.device.createComputePipelineAsync=async descriptor=>{if(descriptor.compute.module.desc.label==='solar-sky-comparison'){started=true;await gate;}return create(descriptor);};
  const preparation=f.pro.prepareSolarSkyComparison({variant:'parent-grazing'});
  while(!started)await new Promise(resolve=>setImmediate(resolve));
  const stopped=f.pro.stopCompilation();release();await assert.rejects(preparation,/disposed/);await stopped;
  assert.equal(f.pro.getSolarSkyComparisonRuntime(),null);
  for(const mutate of [g=>({...g,manifest:{...g.manifest}}),g=>({...g,files:{...g.files,'specular-compose.wgsl':'wrong'}})]){
    const bad=await fixture({globalRelief:true});await bad.pro.compilePass('specular');const n=bad.events.filter(e=>e[0]==='pipeline').length;
    bad.window.EngineReliefDirectionalBuilder.applySolarParentERPDirectionalGraph=mutate;
    await assert.rejects(bad.pro.prepareSolarSkyComparison({variant:'parent-grazing'}),/transport contract/);
    assert.equal(bad.events.filter(e=>e[0]==='pipeline').length,n);await bad.pro.stopCompilation();
  }
});

test('private Solar timing defaults to canonical map without allocation; not-ready/invalid selection cannot mutate',async()=>{
  const f=await fixture({globalRelief:true}),{pro}=f,canonical=pro.pipelines;
  const before={events:f.events.length,layouts:f.layouts.length};
  for(let i=0;i<3;i++)assert.equal(pro.getSolarSkyTimingPipelines(),canonical);
  assert.equal(pro.getSolarSkyTimingStatus().requested,'canonical');assert.equal(pro.getSolarSkyTimingStatus().actual,'canonical');
  assert.ok(Object.isFrozen(pro.getSolarSkyTimingStatus()));
  assert.throws(()=>pro.setSolarSkyTimingMode('candidate'),/Prepare/);
  for(const mode of ['parent-grazing','',true,null,0,undefined])assert.throws(()=>pro.setSolarSkyTimingMode(mode),/mode/);
  assert.equal(pro.getSolarSkyTimingPipelines(),canonical);assert.equal(pro.getSolarSkyTimingStatus().requested,'canonical');
  assert.equal(f.events.length,before.events);assert.equal(f.layouts.length,before.layouts);
  await pro.stopCompilation();
});

test('ready parent timing proxy overrides only Solar, stays cached/live and leaves private comparison baseline canonical',async()=>{
  const f=await fixture({globalRelief:true}),{pro}=f;await pro.compilePass('specular');
  const canonical=pro.pipelines,original=canonical.specularSolarLighting;
  await pro.prepareSolarSkyComparison({variant:'parent-grazing'});const candidate=pro.getSolarSkyComparisonRuntime().candidate.specularSolarLighting;
  const events=f.events.length,layouts=f.layouts.length;
  assert.equal(pro.setSolarSkyTimingMode('candidate').actual,'candidate');
  const proxy=pro.getSolarSkyTimingPipelines();assert.notEqual(proxy,canonical);assert.equal(pro.getSolarSkyTimingPipelines(),proxy);
  assert.equal(proxy.specularSolarLighting,candidate);assert.equal(canonical.specularSolarLighting,original);
  assert.deepEqual(Object.keys(proxy),Object.keys(canonical));
  for(const key of Object.keys(canonical))if(key!=='specularSolarLighting')assert.equal(proxy[key],canonical[key]);
  assert.equal(f.events.length,events);assert.equal(f.layouts.length,layouts,'selection creates no GPU layouts or pipelines');
  assert.equal(pro.getSolarSkyComparisonRuntime().baseline.specularSolarLighting,original);
  assert.equal(pro.getSolarSkyComparisonRuntime().candidate.specularSolarLighting,candidate);
  assert.equal(proxy.outputDof,undefined);await pro.ensureOutputDof();
  assert.equal(pro.getSolarSkyTimingPipelines(),proxy);assert.equal(proxy.outputDof,pro.pipelines.outputDof);
  assert.ok(proxy.outputDof,'later unrelated publication is visible through cached proxy');
  assert.equal(pro.setSolarSkyTimingMode('canonical').actual,'canonical');assert.equal(pro.getSolarSkyTimingPipelines(),canonical);
  pro.setSolarSkyTimingMode('candidate');assert.equal(pro.getSolarSkyTimingPipelines(),proxy);
  await pro.stopCompilation();assert.throws(()=>pro.setSolarSkyTimingMode('canonical'),/disposed/);
  assert.equal(pro.getSolarSkyTimingStatus().requested,'candidate');assert.equal(pro.getSolarSkyTimingStatus().actual,'canonical');
  assert.equal(pro.getSolarSkyTimingPipelines(),canonical);
});

test('cloud bank loses candidate availability honestly without compiling QA comparison as an ordinary pass',async()=>{
  const f=await fixture({globalRelief:true}),{pro}=f;await pro.compilePass('specular');
  await pro.prepareSolarSkyComparison({variant:'parent-grazing'});pro.setSolarSkyTimingMode('candidate');
  pro.setCloudTransportDemand(true);
  for(let i=0;i<100&&pro.getCloudTransportStatus().state==='compiling';i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pro.getCloudTransportStatus().state,'prepared','comparison promise bookkeeping must not become a cloud render pass');
  assert.equal(pro.publishCloudTransport(),true);
  const status=pro.getSolarSkyTimingStatus();assert.equal(status.requested,'candidate');assert.equal(status.actual,'canonical');
  assert.equal(status.reason,'candidate-unavailable');assert.equal(pro.getSolarSkyTimingPipelines(),pro.pipelines);
  assert.equal(pro.getSolarSkyComparisonRuntime(),null);
  assert.ok(!f.events.some(e=>e[0]==='source'&&e[1]==='solarSkyComparison'));
  await pro.stopCompilation();
});

test('source rollback preserves requested mode but returns exact canonical old-bank map, cached candidate restores on commit',async()=>{
  const f=await fixture({globalRelief:true,reliefSourceCapability:'overview-v1'}),{pro}=f;
  await pro.compilePass('specular');const overview=pro.pipelines;
  const transaction=await pro.prepareReliefSourceCapability('full');transaction.commit();
  await pro.prepareSolarSkyComparison({variant:'parent-grazing'});pro.setSolarSkyTimingMode('candidate');
  const full=pro.pipelines,proxy=pro.getSolarSkyTimingPipelines(),events=f.events.length;
  transaction.rollback();assert.equal(pro.reliefSourceCapability,'overview-v1');
  assert.equal(pro.getSolarSkyTimingStatus().requested,'candidate');assert.equal(pro.getSolarSkyTimingStatus().actual,'canonical');
  assert.equal(pro.getSolarSkyTimingStatus().reason,'candidate-unavailable');assert.equal(pro.getSolarSkyTimingPipelines(),overview);
  assert.equal(pro.getSolarSkyComparisonRuntime(),null);
  transaction.commit();assert.equal(pro.pipelines,full);assert.equal(pro.getSolarSkyTimingPipelines(),proxy);assert.equal(f.events.length,events);
  transaction.dispose();await pro.stopCompilation();
});

test('actual FrameTargets uses timing override only for Specular, preserving ordinary binding/view arguments',()=>{
  const source=read('rhi/webgpu-frame-targets.js'),start=source.indexOf('      dispatchProRender(');
  const method=source.slice(start,source.indexOf('      dispose: destroyFrameTextures',start)).trim().replace(/,$/,'');
  const canonical={},override={},scene={},directGroup={},glassGroup={},specularGroup={},calls=[];
  const context={targetWidth:257,targetHeight:129,aerialField:null,aerialComparison:null,solarSkyComparison:null,
    device:{},currentViewSlot:1,directTransport:null,glassTransport:null,specularTransport:null};
  const api=vm.runInNewContext('({'+method+'})',context);
  const make=name=>({encode(...args){calls.push({name,args});}});
  const pro={pipelines:canonical,getDispatchPlan:()=>({passes:['direct','glass','specular']}),
    createDirectTransportResources:()=>make('direct'),createGlassTransportResources:()=>make('glass'),createSpecularTransportResources:()=>make('specular')};
  const encoder={},groups={direct:directGroup,glass:glassGroup,specular:specularGroup};
  api.dispatchProRender(encoder,pro,scene,groups,{viewWidth:129,viewHeight:127,viewOffsetX:128,solarTimingPipelines:override});
  api.dispatchProRender(encoder,pro,scene,groups,{viewWidth:129,viewHeight:127,viewOffsetX:128});
  assert.deepEqual(calls.map(c=>c.name),['direct','glass','specular','direct','glass','specular']);
  for(let i=0;i<calls.length;i++){
    const {name,args}=calls[i];assert.equal(args[0],encoder);assert.equal(args[1],i===2?override:canonical);
    assert.equal(args[2],scene);assert.equal(args[3],groups[name]);assert.deepEqual(args.slice(4,7),[129,127,1]);
  }
});

test('field is explicit and fully ready before selection; ordinary graph has no field resources', async () => {
  const f = await fixture(), { pro } = f;
  assert.equal(pro.getAerialFieldRuntime(), null);
  assert.equal(f.events.filter(row => row[0] === 'field').length, 0);
  assert.throws(() => pro.setAerialFieldEnabled(true), /not ready/);
  const baseline = pro.pipelines.atmosphere;
  await pro.prepareAerialField();
  assert.equal(pro.getAerialFieldRuntime(), null);
  assert.equal(pro.pipelines.atmosphere, baseline);
  assert.equal(f.events.filter(row => row[0] === 'field').length, 1);
  await pro.prepareAerialField(); assert.equal(f.events.filter(row => row[0] === 'field').length, 1);
  pro.setAerialFieldEnabled(true); const runtime = pro.getAerialFieldRuntime(groundView);
  assert.equal(pro.getAerialFieldRuntime(), null, 'Unknown view cannot admit work');
  assert.equal(pro.getAerialFieldRuntime({...groundView,atmosphereEnabled:false}), null);
  assert.equal(runtime.producer.desc.compute.entryPoint, 'aerialFieldMain');
  assert.equal(runtime.resolve.desc.compute.entryPoint, 'main');
  assert.deepEqual(Array.from(runtime.producerLayout.desc.entries, e => e.binding), [0, 2, 10]);
  assert.deepEqual(Array.from(runtime.resolveLayout.desc.entries, e => e.binding), [0, 1, 2, 3, 5, 9, 10]);
  pro.setAerialFieldEnabled(false); assert.equal(pro.getAerialFieldRuntime(), null);
  assert.throws(() => pro.setAerialFieldEnabled(1), /boolean/);
  await pro.stopCompilation(); await assert.rejects(pro.prepareAerialField(), /disposed/);
});

test('unsupported graphs and storage limits fail without field compilation', async () => {
  for (const extra of [{ worldGeometry: false }, { primaryWater: true }]) {
    const f = await fixture(extra); await assert.rejects(f.pro.prepareAerialField(), /ordinary clear dry-world/);
    assert.equal(f.events.filter(row => row[0] === 'field').length, 0); await f.pro.stopCompilation();
  }
  const f = await fixture(); f.device.limits.maxStorageTexturesPerShaderStage = 6;
  await assert.rejects(f.pro.prepareAerialField(), /seven storage textures/);
  assert.equal(f.events.filter(row => row[0] === 'field').length, 0);
});

test('clear field preparation stays independent of cloud capability and actual cloud demand', async () => {
  const f = await fixture({ cloudTransport: true });
  await f.pro.prepareAerialField(); f.pro.setAerialFieldEnabled(true);
  assert.equal(f.pro.getAerialFieldRuntime({...groundView,cloudsEnabled:true}), null);
  assert.ok(f.pro.getAerialFieldRuntime(groundView));
  const source = f.events.find(row => row[0] === 'source' && row[2].pruneStageFunctions === false);
  assert.equal(source[2].cloudTransport, false);
  await f.pro.stopCompilation();
});

test('cloud publication during field preparation never migrates field stages into the cloud bank', async () => {
  const f = await fixture();
  const preparation = f.pro.prepareAerialField();
  f.pro.setCloudTransportDemand(true);
  for (let i = 0; i < 100 && f.pro.getCloudTransportStatus().state === 'compiling'; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(f.pro.getCloudTransportStatus().state, 'prepared');
  assert.equal(f.pro.publishCloudTransport(), true);
  await preparation;
  assert.equal(f.pro.cloudTransport, true);
  assert.equal(f.pro.pipelines.aerialFieldProduce, undefined);
  assert.equal(f.pro.pipelines.aerialFieldResolve, undefined);
  assert.equal(f.events.filter(row => row[0] === 'field').length, 1);
  f.pro.setAerialFieldEnabled(true);
  assert.equal(f.pro.getAerialFieldRuntime({...groundView,cloudsEnabled:true}), null);
  assert.ok(f.pro.getAerialFieldRuntime(groundView));
  await f.pro.stopCompilation();
});

test('actual frame dispatch delegates the atmosphere owner and never encodes baseline on top', () => {
  const source = read('rhi/webgpu-frame-targets.js'), start = source.indexOf('      dispatchProRender(');
  const method = source.slice(start, source.indexOf('      dispose: destroyFrameTextures', start)).trim().replace(/,$/, '');
  const encoded = [], runtime = {}, scene = {}, views = {};
  const owner = { encode: value => encoded.push(value) };
  let creates = 0;
  const context = { targetWidth: 25, targetHeight: 13, aerialField: null, aerialComparison: null, solarSkyComparison:null, device: {}, currentViewSlot: 0,
    window: { EngineWebGPUAerialField: { create() { creates++; return owner; } } } };
  const api = vm.runInNewContext(`({${method}})`, context);
  api.getProBufferViews = () => views;
  const pro = { getDispatchPlan: () => ({ passes: ['atmosphere'], atmosphereInput: 'fxScratch' }),
    getAerialFieldRuntime: () => runtime };
  const encoder = { beginComputePass() { assert.fail('baseline pass must not run'); } };
  const options = { viewWidth: 9, viewHeight: 13, viewOffsetX: 3 };
  api.dispatchProRender(encoder, pro, scene, {}, options);
  api.dispatchProRender(encoder, pro, scene, {}, options);
  assert.equal(creates, 1); assert.equal(encoded.length, 2);
  assert.equal(encoded[0].sceneBindGroup, scene); assert.equal(encoded[0].views, views);
  assert.equal(encoded[0].input, 'fxScratch'); assert.equal(encoded[0].viewOffsetX, 3);
  assert.match(source, /aerialField\?\.dispose\(\); aerialField = null;/);
});

test('QA control is only admitted inside loopback precision path', () => {
  const app = read('env/browser/app.js'), start = app.indexOf('    if (precisionQA) {', app.indexOf('async function boot()'));
  const block = app.slice(start, app.indexOf('    if(rocketMission)', start));
  assert.match(block, /framePerfEnabled[^\n]+get\('aerialField'\) === '1'/);
  assert.match(block, /EngineRenderVariantQA.create\(\{ signal: sceneLifetime.signal/);
});

test('current-view gate excludes space and shell boundary but retains canonical atmosphere unchanged', async()=>{
  const f=await fixture(),before=f.pro.pipelines.atmosphere;
  await f.pro.prepareAerialField();f.pro.setAerialFieldEnabled(true);
  for(const cameraHeight of [-1,100000,100001,5998000]) {
    assert.equal(f.pro.getAerialFieldRuntime({...groundView,cameraHeight}),null);
    assert.equal(f.pro.pipelines.atmosphere,before);
  }
  assert.ok(f.pro.getAerialFieldRuntime({...groundView,cameraHeight:99999}));
  await f.pro.stopCompilation();
});

test('overview source cannot prepare or admit a full-relief field; detail upgrade remains required', async()=>{
  const f=await fixture({globalRelief:true,reliefSourceCapability:'overview-v1'});
  await assert.rejects(f.pro.prepareAerialField(),/full source/);
  assert.throws(()=>f.pro.setAerialFieldEnabled(true),/not ready/);
  assert.equal(f.events.filter(row=>row[0]==='field').length,0);
  await f.pro.stopCompilation();
});

test('point-pair transport reuses canonical full-clear aerial source and layouts without mixing banks', async()=>{
  const f=await fixture({globalRelief:true,reliefSourceCapability:'point-pair-v3-v4'}),{pro}=f;
  const transport=pro.pipelines,original={...transport};
  assert.equal(pro.canUseAerialFieldSource(),true);
  assert.equal(pro.getAerialFieldRuntime(groundView),null);
  assert.throws(()=>pro.setAerialFieldEnabled(true),/not ready/);
  await pro.prepareAerialField();
  assert.equal(pro.reliefSourceCapability,'point-pair-v3-v4');assert.equal(pro.pipelines,transport);
  assert.deepEqual({...transport},original,'preparation must not insert full-bank pipelines into point-pair transport');
  assert.equal(transport.aerialFieldProduce,undefined);assert.equal(transport.aerialFieldResolve,undefined);
  const source=f.events.filter(e=>e[0]==='source'&&e[2].pruneStageFunctions===false);
  assert.equal(source.length,1);assert.equal(source[0][1],'atmosphere');
  assert.equal(source[0][2].worldGeometry,true);assert.equal(source[0][2].primaryWater,false);
  assert.equal(source[0][2].cloudTransport,false);
  assert.ok(source[0][2].reliefSourceCapability===undefined||source[0][2].reliefSourceCapability==='full');
  assert.equal(pro.setAerialFieldEnabled(true),true);
  const runtime=pro.getAerialFieldRuntime(groundView);assert.ok(runtime);
  const comparison=pro.getAerialFieldComparisonRuntime();assert.ok(comparison);
  assert.equal(comparison.producer,runtime.producer);assert.equal(comparison.resolve,runtime.resolve);
  assert.equal(runtime.producer.desc.compute.module.desc.code,'produce:aerialFieldMain');
  assert.equal(runtime.resolve.desc.compute.module.desc.code,'resolve:main');
  assert.deepEqual(Array.from(runtime.producerLayout.desc.entries,e=>e.binding),[0,2,10]);
  assert.deepEqual(Array.from(runtime.resolveLayout.desc.entries,e=>e.binding),[0,1,2,3,5,9,10]);
  assert.equal(pro.getAerialFieldRuntime({...groundView,cloudsEnabled:true}),null);
  assert.equal(pro.getAerialFieldRuntime({...groundView,bodyCoverage:0}),null);
  await pro.prepareAerialField();assert.equal(f.events.filter(e=>e[0]==='field').length,1);
  const full=await pro.prepareReliefSourceCapability('full');full.commit();
  assert.equal(pro.reliefSourceCapability,'full');assert.notEqual(pro.pipelines,transport);
  const after=pro.getAerialFieldRuntime(groundView);
  assert.equal(after.producer,runtime.producer);assert.equal(after.resolve,runtime.resolve);
  assert.equal(after.producerLayout,runtime.producerLayout);assert.equal(after.resolveLayout,runtime.resolveLayout);
  await pro.prepareAerialField();assert.equal(f.events.filter(e=>e[0]==='field').length,1);
  full.dispose();await pro.stopCompilation();
});

test('point-pair cloud-capable bank excludes cloudy views but preserves clear-view reuse and prefetch',async()=>{
  const f=await fixture({globalRelief:true,reliefSourceCapability:'point-pair-v3-v4'}),{pro}=f;
  await pro.prepareAerialField();pro.setAerialFieldEnabled(true);
  const clear=pro.getAerialFieldRuntime(groundView);assert.ok(clear);
  pro.setCloudTransportDemand(true);
  for(let i=0;i<100&&pro.getCloudTransportStatus().state==='compiling';i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pro.getCloudTransportStatus().state,'prepared');assert.equal(pro.publishCloudTransport(),true);
  assert.equal(pro.cloudTransport,true);assert.equal(pro.reliefSourceCapability,'point-pair-v3-v4');
  assert.equal(pro.canUseAerialFieldSource(),true);
  assert.equal(pro.getAerialFieldRuntime(groundView).producer,clear.producer);
  assert.equal(pro.getAerialFieldRuntime({...groundView,cloudsEnabled:true}),null);
  assert.equal(pro.getAerialFieldComparisonRuntime(),null,'comparison retains explicit active-cloud-bank exclusion');
  await pro.prepareAerialField();
  assert.equal(pro.pipelines.aerialFieldProduce,undefined);assert.equal(pro.pipelines.aerialFieldResolve,undefined);
  const cloudBank=pro.pipelines;
  pro.setCloudTransportDemand(false);assert.equal(pro.publishCloudTransport(),false);
  assert.equal(pro.cloudTransport,true,'disabling cloud demand retains the compiled cloud-capable bank');
  assert.equal(pro.pipelines,cloudBank);
  assert.equal(pro.getCloudTransportStatus().requested,false);
  assert.equal(pro.canUseAerialFieldSource(),true);
  assert.equal(pro.getAerialFieldRuntime(groundView).producer,clear.producer);
  assert.equal(f.events.filter(e=>e[0]==='field').length,1);await pro.stopCompilation();
});

test('adaptive single-point to point-pair to single-point retains one canonical aerial pair through rollback',async()=>{
  const f=await fixture({globalRelief:true,reliefSourceCapability:'single-point-v3'}),{pro}=f;
  assert.equal(pro.canUseAerialFieldSource(),true);
  const singleBank=pro.pipelines;
  await pro.prepareAerialField();pro.setAerialFieldEnabled(true);
  const canonical=pro.getAerialFieldRuntime(groundView);assert.ok(canonical);
  const assertReused=async capability=>{
    assert.equal(pro.reliefSourceCapability,capability);assert.equal(pro.canUseAerialFieldSource(),true);
    await pro.prepareAerialField();
    const runtime=pro.getAerialFieldRuntime(groundView),comparison=pro.getAerialFieldComparisonRuntime();
    for(const key of ['producer','resolve','producerLayout','resolveLayout']){
      assert.equal(runtime[key],canonical[key],capability+'/'+key);
      assert.equal(comparison[key],canonical[key]);
    }
    assert.equal(pro.pipelines.aerialFieldProduce,undefined);assert.equal(pro.pipelines.aerialFieldResolve,undefined);
    assert.equal(f.events.filter(e=>e[0]==='field').length,1);
    assert.equal(f.events.filter(e=>e[0]==='pipeline'&&['produce:aerialFieldMain','resolve:main'].includes(e[1].compute.module.desc.code)).length,2);
  };
  await assertReused('single-point-v3');
  const pair=await pro.prepareReliefSourceCapability('point-pair-v3-v4');pair.commit();
  const pairBank=pro.pipelines;assert.notEqual(pairBank,singleBank);await assertReused('point-pair-v3-v4');
  const single=await pro.prepareReliefSourceCapability('single-point-v3');single.commit();
  assert.equal(pro.pipelines,singleBank);await assertReused('single-point-v3');
  const compiled=f.events.filter(e=>e[0]==='pipeline').length;
  single.rollback();assert.equal(pro.pipelines,pairBank);await assertReused('point-pair-v3-v4');
  single.commit();assert.equal(pro.pipelines,singleBank);await assertReused('single-point-v3');
  assert.equal(f.events.filter(e=>e[0]==='pipeline').length,compiled,'cached source returns and aerial reuse must not compile again');
  single.dispose();pair.dispose();await pro.stopCompilation();
});

test('overview and parent-fine cohorts remain ineligible for canonical aerial preparation',async()=>{
  for(const reliefSourceCapability of ['overview-v1','parent-fine-v1']){
    const f=await fixture({globalRelief:true,reliefSourceCapability}),{pro}=f;
    assert.equal(pro.canUseAerialFieldSource(),false,reliefSourceCapability);
    await assert.rejects(pro.prepareAerialField(),/source/);
    assert.throws(()=>pro.setAerialFieldEnabled(true),/not ready/);
    assert.equal(pro.getAerialFieldRuntime(groundView),null);
    assert.equal(f.events.filter(e=>e[0]==='field').length,0);await pro.stopCompilation();
  }
});

test('point-pair late aerial preparation drains on stop without publishing a pipeline or runtime',async()=>{
  const f=await fixture({globalRelief:true,reliefSourceCapability:'point-pair-v3-v4'}),{pro}=f;
  let release,started=false;const gate=new Promise(resolve=>{release=resolve;}),create=f.device.createComputePipelineAsync;
  f.device.createComputePipelineAsync=async descriptor=>{
    if(descriptor.compute.entryPoint==='aerialFieldMain'){started=true;await gate;}
    return create(descriptor);
  };
  const preparing=pro.prepareAerialField(),rejected=assert.rejects(preparing,/disposed/);
  for(let i=0;i<100&&!started;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(started,true,'actual canonical producer pipeline must start before shutdown');
  let stopped=false;const stopping=pro.stopCompilation().then(()=>{stopped=true;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(stopped,false);
  release();await rejected;await stopping;
  assert.equal(pro.getAerialFieldRuntime(groundView),null);
  assert.equal(pro.pipelines.aerialFieldProduce,undefined);assert.equal(pro.pipelines.aerialFieldResolve,undefined);
  assert.equal(f.events.filter(e=>e[0]==='pipeline'&&e[1].compute.entryPoint==='main'
    &&e[1].compute.module.desc.code==='resolve:main').length,0,'resolve must not start after shutdown');
  await assert.rejects(pro.prepareAerialField(),/disposed/);
});

test('rejected views dispatch one canonical pass and never construct field owner or encode its passes',()=>{
  const source=read('rhi/webgpu-frame-targets.js'),start=source.indexOf('      dispatchProRender(');
  const method=source.slice(start,source.indexOf('      dispose: destroyFrameTextures',start)).trim().replace(/,$/,'');
  let fieldCreates=0,canonical=0,dispatches=0;const pipeline={};
  const context={targetWidth:25,targetHeight:13,aerialField:null,aerialComparison:null,solarSkyComparison:null,device:{},currentViewSlot:0,
    window:{EngineWebGPUAerialField:{create(){fieldCreates++;assert.fail('ineligible field allocation');}}}};
  const api=vm.runInNewContext(`({${method}})`,context);
  api.getProBufferViews=()=>assert.fail('ineligible field resources');
  const pro={pipelines:{atmosphere:pipeline},getDispatchPlan:()=>({passes:['atmosphere'],atmosphereInput:'fxTemp'}),
    getAerialFieldRuntime:view=>chooseAerialField({...view,enabled:true,prepared:true})?{}:null};
  const encoder={beginComputePass(){canonical++;return {setPipeline(value){assert.equal(value,pipeline);},
    setBindGroup(){},dispatchWorkgroups(){dispatches++;},end(){}};}};
  for(const cameraHeight of [100000,5998000,-1])api.dispatchProRender(encoder,pro,{}, {atmosphere:{}},
    {viewWidth:9,viewHeight:13,viewOffsetX:3,aerialFieldView:{...groundView,cameraHeight}});
  assert.equal(fieldCreates,0);assert.equal(canonical,3);assert.equal(dispatches,3);
});

test('CPU cost admission and shared shader use the same current atmosphere shell constant',()=>{
  assert.match(read('shaders/webgpu/ray-header.js'),/const BODY_ATMOSPHERE_THICKNESS = 100000\.0;/);
  const rhi=read('rhi/webgpu.js');
  assert.match(rhi,/const aerialView = \{ cameraHeight: view.cameraHeight, atmosphereThickness: frame.atmosphereThickness/);
  assert.match(rhi,/cloudsEnabled: frame.cloudLayer\?\.enabled === true/);
});

test('comparison runtime is private preparation access, never enables presentation field or cloud bank',async()=>{
  const f=await fixture();
  assert.equal(f.pro.getAerialFieldComparisonRuntime(),null);
  await f.pro.prepareAerialField();
  assert.ok(f.pro.getAerialFieldComparisonRuntime());
  assert.equal(f.pro.getAerialFieldRuntime(groundView),null);
  f.pro.setCloudTransportDemand(true);
  while(f.pro.getCloudTransportStatus().state==='compiling')await new Promise(resolve=>setImmediate(resolve));
  f.pro.publishCloudTransport();
  assert.equal(f.pro.getAerialFieldComparisonRuntime(),null);
  await f.pro.stopCompilation();
  assert.equal(f.pro.getAerialFieldComparisonRuntime(),null);
});

test('same-view comparison runs before canonical atmosphere without redirecting presentation bindings',()=>{
  const source=read('rhi/webgpu-frame-targets.js'),start=source.indexOf('      dispatchProRender(');
  const method=source.slice(start,source.indexOf('      dispose: destroyFrameTextures',start)).trim().replace(/,$/,'');
  const events=[],scene={},views={},pipeline={},runtime={},bindings={};
  const context={targetWidth:25,targetHeight:13,aerialField:null,solarSkyComparison:null,device:{},currentViewSlot:1,
    generation:7,comparisonFrameSerial:12,
    aerialComparison:{getStatus:()=>({state:'requested'}),encode(args){events.push('compare');assert.equal(args.canonicalPipeline,pipeline);
      assert.equal(args.runtime,runtime);assert.equal(args.sceneBindGroup,scene);assert.equal(args.views,views);
      assert.equal(args.metadata.serial,12);assert.equal(args.metadata.generation,7);
      assert.equal(args.metadata.viewSlot,1);assert.equal(args.viewOffsetX,3);assert.equal(args.input,'fxScratch');}}};
  const api=vm.runInNewContext(`({${method}})`,context);api.getProBufferViews=()=>views;
  const encoder={beginComputePass(){events.push('canonical');return {setPipeline(value){assert.equal(value,pipeline);},
    setBindGroup(index,value){if(index===1)assert.equal(value,bindings);},dispatchWorkgroups(){},end(){}};}};
  const pro={pipelines:{atmosphere:pipeline},reliefSourceCapability:'full',
    getDispatchPlan:()=>({passes:['atmosphere'],atmosphereInput:'fxScratch'}),
    getAerialFieldRuntime:()=>null,getAerialFieldComparisonRuntime:()=>runtime};
  api.dispatchProRender(encoder,pro,scene,{atmosphereGlass:bindings},{viewWidth:9,viewHeight:13,viewOffsetX:3,aerialFieldView:groundView});
  assert.deepEqual(events,['compare','canonical']);
});

test('Solar pair captures immediately after actual Specular with current source/pose metadata',()=>{
  const source=read('rhi/webgpu-frame-targets.js'),start=source.indexOf('      dispatchProRender(');
  const method=source.slice(start,source.indexOf('      dispose: destroyFrameTextures',start)).trim().replace(/,$/,'');
  const events=[],views={},scene={},runtime={variant:'parent-grazing'},ordinary={};
  const context={targetWidth:25,targetHeight:13,aerialField:null,aerialComparison:null,specularTransport:null,currentViewSlot:0,
    comparisonFrameSerial:7,generation:9,device:{},solarSkyComparison:{getStatus:()=>({state:'requested'}),
      encode(args){events.push('pair');assert.equal(args.runtime,runtime);assert.equal(args.sceneBindGroup,scene);
        assert.equal(args.views,views);assert.equal(args.metadata.serial,7);assert.equal(args.metadata.generation,9);
        assert.equal(args.metadata.variant,'parent-grazing');
        assert.deepEqual(Array.from(args.metadata.uniforms),[1,2,3]);},abortUnsubmitted(){assert.fail();}}};
  const api=vm.runInNewContext('({'+method+'})',context);api.getProBufferViews=()=>views;
  api.dispatchProRender({}, {pipelines:{},reliefSourceCapability:'full',getDispatchPlan:()=>({passes:['specular']}),
    createSpecularTransportResources:()=>({encode(_e,_p,_s,group){assert.equal(group,ordinary);events.push('ordinary');}}),
    getSolarSkyComparisonRuntime:()=>runtime},scene,{specular:ordinary},{aerialFieldView:groundView,solarSkyUniforms:[1,2,3]});
  assert.deepEqual(events,['ordinary','pair']);
});
