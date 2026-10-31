import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {chooseAerialField} from '../engine/render/aerial-field-policy.mjs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const groundView = Object.freeze({ cameraHeight: 2, atmosphereThickness: 1,
  atmosphereEnabled: true, cloudsEnabled: false, waterEnabled: false, worldRadius: 6371000, bodyCoverage: 1 });

async function fixture(extra = {}) {
  const events = [], layouts = [], stages = [{ id: 'directLeaf', file: 'direct.wgsl' }];
  const passes = ['trace', 'resolve', 'output', 'atmosphere'];
  const window = { EngineShaderChunks: { webgpuRay: {} }, EngineAerialFieldPolicy: {chooseAerialField}, EngineAerialField: {
    build(source) { events.push(['field', source]); return { producer: 'produce', resolve: 'resolve' }; },
  }, EngineWgslModuleSelector: { selectStageModuleSource: (source, entry) => source + ':' + entry, functionRange() {} },
  EngineReliefDirectionalBuilder:{applySolarSkyBodyDirectionalGraph:graph=>({...graph,files:{...graph.files,'specular-solar-lighting.wgsl':'solar-optimized'}})},
  EngineRayPassManifest: {
    buildRayPassWGSL: (_, id, params) => { events.push(['source', id, params]); return id; },
    buildDirectTransportWGSL: () => ({ files: { 'direct.wgsl': 'direct' }, manifest: { bytesPerPixel: 16 } }),
    buildSpecularTransportWGSL:()=>({files:{'specular-solar-lighting.wgsl':'solar','specular-compose.wgsl':'compose'},manifest:{bytesPerPixel:16}}),
    getGlassTransportStages: () => [], getDirectTransportStages: () => stages,
    DIRECT_TRANSPORT_STAGES: stages, SPECULAR_TRANSPORT_STAGES: [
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
    sceneBuffers: {}, sceneTextures: {}, ...extra,
  });
  return { pro, events, layouts, device };
}

test('Solar comparison explicitly prepares one separate leaf and never selects it for presentation',async()=>{
  const f=await fixture({globalRelief:true}),{pro}=f;
  assert.equal(pro.getSolarSkyComparisonRuntime(),null);
  await assert.rejects(pro.prepareSolarSkyComparison(),/fully prepared/);
  await pro.compilePass('specular');const original=pro.pipelines.specularSolarLighting;
  const before=f.events.filter(e=>e[0]==='pipeline').length;
  await pro.prepareSolarSkyComparison();const runtime=pro.getSolarSkyComparisonRuntime();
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
  const events=[],views={},scene={},runtime={},ordinary={};
  const context={targetWidth:25,targetHeight:13,aerialField:null,aerialComparison:null,specularTransport:null,currentViewSlot:0,
    comparisonFrameSerial:7,generation:9,device:{},solarSkyComparison:{getStatus:()=>({state:'requested'}),
      encode(args){events.push('pair');assert.equal(args.runtime,runtime);assert.equal(args.sceneBindGroup,scene);
        assert.equal(args.views,views);assert.equal(args.metadata.serial,7);assert.equal(args.metadata.generation,9);
        assert.deepEqual(Array.from(args.metadata.uniforms),[1,2,3]);},abortUnsubmitted(){assert.fail();}}};
  const api=vm.runInNewContext('({'+method+'})',context);api.getProBufferViews=()=>views;
  api.dispatchProRender({}, {pipelines:{},reliefSourceCapability:'full',getDispatchPlan:()=>({passes:['specular']}),
    createSpecularTransportResources:()=>({encode(_e,_p,_s,group){assert.equal(group,ordinary);events.push('ordinary');}}),
    getSolarSkyComparisonRuntime:()=>runtime},scene,{specular:ordinary},{aerialFieldView:groundView,solarSkyUniforms:[1,2,3]});
  assert.deepEqual(events,['ordinary','pair']);
});
