import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {chooseAerialField} from '../engine/render/aerial-field-policy.mjs';
import {createReliefPreparationLease} from '../rhi/relief-preparation-lease.mjs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const groundView = Object.freeze({ cameraHeight: 2, atmosphereThickness: 1,
  atmosphereEnabled: true, cloudsEnabled: false, waterEnabled: false, worldRadius: 6371000, bodyCoverage: 1 });

async function fixture(extra = {}) {
  const events = [], layouts = [], stages = [{ id: 'directLeaf', file: 'direct.wgsl' }];
  const passes = ['trace', 'resolve', 'output', 'atmosphere'];
  const window = { EngineShaderChunks: { webgpuRay: {} }, EngineAerialFieldPolicy: {chooseAerialField}, EngineAerialField: {
    build(source, options = {}) { events.push(['field', source, options]); return {
      producer: 'produce' + (options.reliefSourceCapability === 'full' ? '' : ':' + options.reliefSourceCapability),
      resolve: 'resolve' + (options.reliefSourceCapability === 'full' ? '' : ':' + options.reliefSourceCapability) }; },
  }, EngineWgslModuleSelector: { selectStageModuleSource: (source, entry) => source + ':' + entry },
  EngineReliefPreparationLease: { create: createReliefPreparationLease },
  EngineRayPassManifest: {
    buildRayPassWGSL: (_, id, params) => { events.push(['source', id, params]); return id; },
    buildDirectTransportWGSL: () => ({ files: { 'direct.wgsl': 'direct' }, manifest: { bytesPerPixel: 16 } }),
    getGlassTransportStages: () => [], getDirectTransportStages: () => stages,
    DIRECT_TRANSPORT_STAGES: stages, SPECULAR_TRANSPORT_STAGES: [], GLOSSY_TRANSPORT_STAGES: [],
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
    sceneBuffers: {}, sceneTextures: {}, ...extra,
  });
  return { pro, events, layouts, device };
}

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

test('opt-in aerial source banks prepare and select matching cohorts, not a stale full producer',async()=>{
  const f=await fixture({globalRelief:true,aerialSourceSpecialization:true,
    reliefSourceCapability:'single-point-v3'}),{pro}=f;
  assert.equal(pro.aerialFieldSourceCapability,'single-point-v3');
  await pro.prepareAerialField();
  pro.setAerialFieldEnabled(true);
  const single=pro.getAerialFieldRuntime(groundView);
  assert.ok(single);
  assert.equal(single.producer.desc.compute.module.desc.code,'produce:single-point-v3:aerialFieldMain');
  const pairLease=await pro.prepareReliefSourceCapability('point-pair-v3-v4');
  pairLease.commit();
  assert.equal(pro.aerialFieldSourceCapability,'point-pair-v3-v4');
  assert.equal(pro.getAerialFieldRuntime(groundView),null,'Unprepared source uses canonical atmosphere');
  assert.throws(()=>pro.setAerialFieldEnabled(true),/not ready/);
  await pro.prepareAerialField();
  assert.equal(pro.getAerialFieldRuntime(groundView),null,'Preparation alone must not publish a new source');
  assert.equal(pro.setAerialFieldEnabled(true),true,'Source publication owns history invalidation');
  const pair=pro.getAerialFieldRuntime(groundView);
  assert.ok(pair);assert.notEqual(pair.producer,single.producer);
  pairLease.rollback();
  assert.equal(pro.getAerialFieldRuntime(groundView),null,'Rollback also needs a real-frame source publication');
  assert.equal(pro.setAerialFieldEnabled(true),true);
  const restored=pro.getAerialFieldRuntime(groundView);
  assert.equal(restored.producer,single.producer);
  assert.equal(restored.resolve,single.resolve);
  assert.deepEqual(f.events.filter(e=>e[0]==='field').map(e=>e[2].reliefSourceCapability),
    ['single-point-v3','point-pair-v3-v4']);
  pairLease.dispose();await pro.stopCompilation();
});

test('explicit source preparation does not publish an inactive cohort or silently admit overview',async()=>{
  const f=await fixture({globalRelief:true,aerialSourceSpecialization:true,
    reliefSourceCapability:'single-point-v3'}),{pro}=f;
  await pro.prepareAerialField({sourceCapability:'full'});
  assert.equal(pro.getAerialFieldRuntime(groundView),null);
  assert.throws(()=>pro.setAerialFieldEnabled(true),/not ready/);
  for(const sourceCapability of ['overview-v1','unknown',null])
    await assert.rejects(pro.prepareAerialField({sourceCapability}),/not admitted/);
  await pro.prepareAerialField();pro.setAerialFieldEnabled(true);
  assert.ok(pro.getAerialFieldRuntime(groundView));await pro.stopCompilation();
  const legacy=await fixture({globalRelief:true,reliefSourceCapability:'single-point-v3'});
  assert.equal(legacy.pro.aerialFieldSourceCapability,'full');
  await assert.rejects(legacy.pro.prepareAerialField({sourceCapability:'single-point-v3'}),/not admitted/);
  await legacy.pro.stopCompilation();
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
  const context = { targetWidth: 25, targetHeight: 13, aerialField: null, aerialComparison: null, device: {}, currentViewSlot: 0,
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
  assert.equal(f.pro.canUseAerialFieldSource(),false);
  await assert.rejects(f.pro.prepareAerialField(),/full source/);
  assert.throws(()=>f.pro.setAerialFieldEnabled(true),/not ready/);
  assert.equal(f.events.filter(row=>row[0]==='field').length,0);
  await f.pro.stopCompilation();
});

test('single and pair transport reuse one full-clear aerial pair without mixing source banks', async()=>{
  for(const reliefSourceCapability of ['single-point-v3','point-pair-v3-v4']){
    const f=await fixture({globalRelief:true,reliefSourceCapability}),{pro}=f;
    const transport=pro.pipelines,original={...transport};
    assert.equal(pro.canUseAerialFieldSource(),true);
    assert.throws(()=>pro.setAerialFieldEnabled(true),/not ready/);
    await pro.prepareAerialField();
    assert.equal(pro.pipelines,transport);assert.deepEqual({...transport},original);
    assert.equal(transport.aerialFieldProduce,undefined);assert.equal(transport.aerialFieldResolve,undefined);
    const sources=f.events.filter(e=>e[0]==='source'&&e[2].pruneStageFunctions===false);
    assert.equal(sources.length,1);assert.equal(sources[0][1],'atmosphere');
    assert.equal(sources[0][2].worldGeometry,true);assert.equal(sources[0][2].primaryWater,false);
    assert.equal(sources[0][2].cloudTransport,false);
    assert.ok(sources[0][2].reliefSourceCapability===undefined||sources[0][2].reliefSourceCapability==='full');
    pro.setAerialFieldEnabled(true);const canonical=pro.getAerialFieldRuntime(groundView);assert.ok(canonical);
    assert.equal(canonical.producer.desc.compute.module.desc.code,'produce:aerialFieldMain');
    assert.equal(canonical.resolve.desc.compute.module.desc.code,'resolve:main');
    assert.deepEqual(Array.from(canonical.producerLayout.desc.entries,e=>e.binding),[0,2,10]);
    assert.deepEqual(Array.from(canonical.resolveLayout.desc.entries,e=>e.binding),[0,1,2,3,5,9,10]);
    assert.equal(pro.getAerialFieldRuntime({...groundView,bodyCoverage:0}),null);
    const full=await pro.prepareReliefSourceCapability('full');full.commit();
    assert.equal(pro.reliefSourceCapability,'full');
    await pro.prepareAerialField();const after=pro.getAerialFieldRuntime(groundView);
    for(const key of ['producer','resolve','producerLayout','resolveLayout'])assert.equal(after[key],canonical[key]);
    assert.equal(f.events.filter(e=>e[0]==='field').length,1);
    full.dispose();await pro.stopCompilation();
  }
});

test('specialized cloud demand excludes cloudy views and OFF recovers the same canonical clear pair',async()=>{
  for(const reliefSourceCapability of ['single-point-v3','point-pair-v3-v4']){
    const f=await fixture({globalRelief:true,reliefSourceCapability}),{pro}=f;
    await pro.prepareAerialField();pro.setAerialFieldEnabled(true);
    const canonical=pro.getAerialFieldRuntime(groundView);
    pro.setCloudTransportDemand(true);
    for(let i=0;i<100&&pro.getCloudTransportStatus().state==='compiling';i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(pro.getCloudTransportStatus().state,'prepared');assert.equal(pro.publishCloudTransport(),true);
    assert.equal(pro.cloudTransport,true);assert.equal(pro.reliefSourceCapability,reliefSourceCapability);
    assert.equal(pro.getAerialFieldRuntime({...groundView,cloudsEnabled:true}),null);
    await pro.prepareAerialField();
    assert.equal(pro.pipelines.aerialFieldProduce,undefined);assert.equal(pro.pipelines.aerialFieldResolve,undefined);
    const cloudBank=pro.pipelines;pro.setCloudTransportDemand(false);
    assert.equal(pro.publishCloudTransport(),false);assert.equal(pro.cloudTransport,true);
    assert.equal(pro.pipelines,cloudBank);assert.equal(pro.getCloudTransportStatus().requested,false);
    const recovered=pro.getAerialFieldRuntime(groundView);assert.ok(recovered);
    for(const key of ['producer','resolve','producerLayout','resolveLayout'])assert.equal(recovered[key],canonical[key]);
    assert.equal(f.events.filter(e=>e[0]==='field').length,1);await pro.stopCompilation();
  }
});

test('single to pair to single source publication and rollback reuse canonical aerial without recompilation',async()=>{
  const f=await fixture({globalRelief:true,reliefSourceCapability:'single-point-v3'}),{pro}=f;
  const singleBank=pro.pipelines;
  await pro.prepareAerialField();pro.setAerialFieldEnabled(true);
  const canonical=pro.getAerialFieldRuntime(groundView);
  const reused=async capability=>{
    assert.equal(pro.reliefSourceCapability,capability);await pro.prepareAerialField();
    const runtime=pro.getAerialFieldRuntime(groundView);assert.ok(runtime);
    for(const key of ['producer','resolve','producerLayout','resolveLayout'])assert.equal(runtime[key],canonical[key]);
    assert.equal(pro.pipelines.aerialFieldProduce,undefined);assert.equal(pro.pipelines.aerialFieldResolve,undefined);
    assert.equal(f.events.filter(e=>e[0]==='field').length,1);
    assert.equal(f.events.filter(e=>e[0]==='pipeline'&&['produce:aerialFieldMain','resolve:main'].includes(e[1].compute.module.desc.code)).length,2);
  };
  const pair=await pro.prepareReliefSourceCapability('point-pair-v3-v4');pair.commit();
  const pairBank=pro.pipelines;assert.notEqual(pairBank,singleBank);await reused('point-pair-v3-v4');
  const single=await pro.prepareReliefSourceCapability('single-point-v3');single.commit();
  assert.equal(pro.pipelines,singleBank);await reused('single-point-v3');
  const compiled=f.events.filter(e=>e[0]==='pipeline').length;
  single.rollback();assert.equal(pro.pipelines,pairBank);await reused('point-pair-v3-v4');
  single.commit();assert.equal(pro.pipelines,singleBank);await reused('single-point-v3');
  assert.equal(f.events.filter(e=>e[0]==='pipeline').length,compiled);
  single.dispose();pair.dispose();await pro.stopCompilation();
});

test('late specialized aerial preparation drains on stop without runtime publication or resolve compilation',async()=>{
  const f=await fixture({globalRelief:true,reliefSourceCapability:'point-pair-v3-v4'}),{pro}=f;
  let release,started=false;const gate=new Promise(resolve=>{release=resolve;}),create=f.device.createComputePipelineAsync;
  f.device.createComputePipelineAsync=async descriptor=>{
    if(descriptor.compute.entryPoint==='aerialFieldMain'){started=true;await gate;}
    return create(descriptor);
  };
  const preparing=pro.prepareAerialField(),rejected=assert.rejects(preparing,/disposed/);
  for(let i=0;i<100&&!started;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(started,true);
  let stopped=false;const stopping=pro.stopCompilation().then(()=>{stopped=true;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(stopped,false);
  release();await rejected;await stopping;
  assert.equal(pro.getAerialFieldRuntime(groundView),null);assert.equal(pro.canUseAerialFieldSource(),false);
  assert.equal(pro.pipelines.aerialFieldProduce,undefined);assert.equal(pro.pipelines.aerialFieldResolve,undefined);
  assert.equal(f.events.filter(e=>e[0]==='pipeline'&&e[1].compute.module.desc.code==='resolve:main').length,0);
  await assert.rejects(pro.prepareAerialField(),/disposed/);
});

test('rejected views dispatch one canonical pass and never construct field owner or encode its passes',()=>{
  const source=read('rhi/webgpu-frame-targets.js'),start=source.indexOf('      dispatchProRender(');
  const method=source.slice(start,source.indexOf('      dispose: destroyFrameTextures',start)).trim().replace(/,$/,'');
  let fieldCreates=0,canonical=0,dispatches=0;const pipeline={};
  const context={targetWidth:25,targetHeight:13,aerialField:null,aerialComparison:null,device:{},currentViewSlot:0,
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
  const context={targetWidth:25,targetHeight:13,aerialField:null,device:{},currentViewSlot:1,
    generation:7,comparisonFrameSerial:12,aerialComparisonMode:'canonical',aerialComparisonExpectedSource:null,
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

test('full/source field comparison selects actual separate banks and source mode rollback is atomic',async()=>{
  const f=await fixture({globalRelief:true,aerialSourceSpecialization:true,
    reliefSourceCapability:'single-point-v3'}),{pro}=f;
  await pro.prepareAerialField();pro.setAerialFieldEnabled(true);
  const specialized=pro.getAerialFieldRuntime(groundView);
  assert.throws(()=>pro.setAerialFieldSourceMode('full'),/not ready/);
  assert.equal(pro.aerialFieldSourceCapability,'single-point-v3');
  assert.equal(pro.getAerialFieldRuntime(groundView).producer,specialized.producer);
  assert.throws(()=>pro.getAerialFieldSourceDescriptors(),/not prepared/);
  await pro.prepareAerialField({sourceCapability:'full'});
  const descriptors=pro.getAerialFieldSourceDescriptors();
  assert.equal(descriptors.reference.capability,'full');
  assert.equal(descriptors.candidate.capability,'single-point-v3');
  assert.ok(Object.isFrozen(descriptors)&&Object.isFrozen(descriptors.reference));
  assert.equal(descriptors.candidate.producer,'produce:single-point-v3:aerialFieldMain');
  assert.equal(pro.setAerialFieldSourceMode('full'),true);
  assert.equal(pro.aerialFieldSourceCapability,'full');
  const full=pro.getAerialFieldRuntime(groundView);
  assert.notEqual(full.producer,specialized.producer);
  assert.equal(pro.getAerialFieldComparisonRuntime({sourceCapability:'full'}).producer,full.producer);
  assert.equal(pro.getAerialFieldComparisonRuntime({sourceCapability:'single-point-v3'}).producer,specialized.producer);
  assert.equal(pro.setAerialFieldSourceMode('full'),false);
  assert.equal(pro.setAerialFieldSourceMode('specialized'),true);
  assert.equal(pro.getAerialFieldRuntime(groundView).producer,specialized.producer);
  assert.throws(()=>pro.setAerialFieldSourceMode('bogus'),/not enabled|invalid/);
  await pro.stopCompilation();
  const legacy=await fixture({globalRelief:true});
  assert.throws(()=>legacy.pro.setAerialFieldSourceMode('full'),/not enabled/);
  assert.throws(()=>legacy.pro.getAerialFieldSourceDescriptors(),/not enabled/);
  await legacy.pro.stopCompilation();
});

test('frame source/omission request modes retain baseline identity and never redirect ordinary presentation',()=>{
  const source=read('rhi/webgpu-frame-targets.js'),start=source.indexOf('      dispatchProRender(');
  const method=source.slice(start,source.indexOf('      dispose: destroyFrameTextures',start)).trim().replace(/,$/,'');
  for(const mode of ['source','source-omit']) {
    const reference={},candidate={},events=[];
    const context={targetWidth:25,targetHeight:13,aerialField:null,device:{},currentViewSlot:0,
      generation:7,comparisonFrameSerial:14,aerialComparisonMode:mode,aerialComparisonExpectedSource:'single-point-v3',
      aerialComparison:{getStatus:()=>({state:'requested'}),encode(args){
        events.push('compare');assert.equal(args.referenceRuntime,reference);
        assert.equal(args.runtime,candidate);assert.equal(args.omitCandidateProducer,mode==='source-omit');
        assert.equal(args.metadata.mode,mode);assert.equal(args.metadata.source,'single-point-v3');
        assert.equal(args.metadata.referenceSource,'full');
      }}};
    const api=vm.runInNewContext(`({${method}})`,context);api.getProBufferViews=()=>({});
    const pipeline={},encoder={beginComputePass(){events.push('presentation');return {
      setPipeline(p){assert.equal(p,pipeline);},setBindGroup(){},dispatchWorkgroups(){},end(){}};}};
    const pro={pipelines:{atmosphere:pipeline},reliefSourceCapability:'single-point-v3',
      getDispatchPlan:()=>({passes:['atmosphere'],atmosphereInput:'fxTemp'}),
      getAerialFieldRuntime:()=>null,
      getAerialFieldComparisonRuntime:({sourceCapability})=>sourceCapability==='full'?reference:candidate};
    api.dispatchProRender(encoder,pro,{}, {atmosphere:{}},{viewWidth:9,viewHeight:13,aerialFieldView:groundView});
    assert.deepEqual(events,['compare','presentation']);
  }
});

test('source publication after capture request rejects before a full-vs-full false comparison',()=>{
  const source=read('rhi/webgpu-frame-targets.js'),start=source.indexOf('      dispatchProRender(');
  const method=source.slice(start,source.indexOf('      dispose: destroyFrameTextures',start)).trim().replace(/,$/,'');
  for(const actual of ['full','point-pair-v3-v4']) {
    let encoded=0,aborted=0;
    const context={targetWidth:25,targetHeight:13,aerialField:null,device:{},currentViewSlot:0,
      generation:7,comparisonFrameSerial:14,aerialComparisonMode:'source',aerialComparisonExpectedSource:'single-point-v3',
      aerialComparison:{getStatus:()=>({state:'requested'}),encode(){encoded++;},
        abortUnsubmitted(error){assert.match(error.message,/source changed/);aborted++;}}};
    const api=vm.runInNewContext(`({${method}})`,context);api.getProBufferViews=()=>({});
    const encoder={beginComputePass(){return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};}};
    const pro={pipelines:{atmosphere:{}},reliefSourceCapability:actual,
      getDispatchPlan:()=>({passes:['atmosphere'],atmosphereInput:'fxTemp'}),
      getAerialFieldRuntime:()=>null,getAerialFieldComparisonRuntime(){assert.fail('No stale runtime lookup');}};
    api.dispatchProRender(encoder,pro,{}, {atmosphere:{}},{viewWidth:9,viewHeight:13,aerialFieldView:groundView});
    assert.equal(encoded,0);assert.equal(aborted,1);
  }
});
