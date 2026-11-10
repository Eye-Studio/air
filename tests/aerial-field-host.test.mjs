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
  const passes = ['trace', 'resolve', 'output', 'atmosphere', 'indirect'];
  const window = { EngineShaderChunks: { webgpuRay: {} }, EngineAerialFieldPolicy: {chooseAerialField}, EngineAerialField: {
    build(source) { events.push(['field', source]); return { producer: 'produce', resolve: 'resolve' }; },
  }, EngineWgslModuleSelector: { selectStageModuleSource: (source, entry) => source + ':' + entry },
  EngineReliefPreparationLease: { create: createReliefPreparationLease },
  EngineRayPassManifest: {
    createRuntimeRaySourceProvider: ray => ray,
    buildRayPassWGSL: (_, id, params) => { events.push(['source', id, params]); return id; },
    buildDirectTransportWGSL: () => ({ files: { 'direct.wgsl': 'direct' }, manifest: { bytesPerPixel: 16 } }),
    getGlassTransportStages: () => [], getSpecularTransportStages: () => [], getDirectTransportStages: () => stages,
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
  return { pro, events, layouts, device, window };
}

test('tiled exact indirect is explicit, central-cache admitted, bank-pinned and owns actual scene bindings',async()=>{
  const calls=[],terrain={},relief={},geometry={terrain:{buffer:terrain,epoch:{}},relief:{buffer:relief,epoch:{}}};
  const f=await fixture({orbitalGeometry:false,globalRelief:true,sceneBuffers:{terrainBuffer:terrain,globalReliefBuffer:relief,getGeometrySnapshot:()=>geometry},
    pipelineCache:{async getCompute(device,request){calls.push(request);return {};}}});
  let creates=0,encodes=0,discards=0,submits=0,disposes=0;
  assert.equal(f.pro.getIndirectContinuationStatus(),null);assert.equal(f.pro.encodeIndirectContinuation({}),false);
  f.window.EngineIndirectContinuation={create(options){
    creates++;assert.equal(options.bodyRadius,6371000);assert.equal(options.maxFrames,2);
    return {async prepare(){await options.compile({code:'tiled-exact',entryPoint:'smallMain',label:'tile-test',
      bindGroups:[{entries:[{binding:8,visibility:4,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:32}}]}]});},
      status:()=>({ready:true}),encode(request){encodes++;assert.equal(request.geometry,geometry);
        assert.equal(request.sceneEntries.find(e=>e.binding===16).resource.buffer,terrain);
        assert.equal(request.sceneEntries.find(e=>e.binding===18).resource.buffer,relief);return true;},
      discard(){discards++;},afterSubmit(){submits++;},dispose(){disposes++;}};
  }};
  const config={bodyRadius:6371000,maxFrames:2};
  await Promise.all([f.pro.prepareIndirectContinuation(config),f.pro.prepareIndirectContinuation(config)]);assert.equal(creates,1);
  assert.equal(calls.filter(r=>r.code==='tiled-exact').length,1);
  assert.equal(calls.find(r=>r.code==='tiled-exact').bindGroups[0].entries[0].buffer.hasDynamicOffset,true);
  await assert.rejects(f.pro.prepareIndirectContinuation({...config,maxFrames:3}),/configured/);
  assert.equal(f.pro.getIndirectContinuationStatus().ready,true);
  assert.equal(f.pro.encodeIndirectContinuation({geometry:'forged',sceneEntries:'forged'}),true);assert.equal(encodes,1);
  f.pro.discardSkyIndirect({});const submitted=f.pro.afterSkyIndirectSubmit({});assert.equal(submits,1);await submitted;
  assert.equal(discards,1);
  f.pro.setCloudTransportDemand(true);
  for(let i=0;i<20&&f.pro.getCloudTransportStatus().state!=='prepared';i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.pro.publishCloudTransport(),true);assert.equal(f.pro.getIndirectContinuationStatus().ready,false);
  assert.equal(f.pro.encodeIndirectContinuation({}),false);assert.equal(encodes,1);
  await assert.rejects(f.pro.prepareIndirectContinuation(config),/clear dry/);
  await f.pro.stopCompilation();await f.pro.disposeSkyIndirect();assert.equal(disposes,1);
});

test('optional tiled sky policy selects the composed factory and remains bank/policy pinned',async()=>{
  const f=await fixture({orbitalGeometry:false,globalRelief:true}),packInput=()=>null;let creates=0;
  f.window.EngineIndirectContinuation={create(){throw Error('Wrong exact factory');},createWithSky(options){
    creates++;assert.equal(options.packInput,packInput);return{prepare:async()=>{},status:()=>({ready:true}),dispose:async()=>{}};}};
  await f.pro.prepareIndirectContinuation({bodyRadius:6371000,packInput});assert.equal(creates,1);
  await f.pro.prepareIndirectContinuation({bodyRadius:6371000,packInput});assert.equal(creates,1);
  await assert.rejects(f.pro.prepareIndirectContinuation({bodyRadius:6371000,packInput:()=>null}),/configured/);
  await f.pro.stopCompilation();await f.pro.disposeSkyIndirect();
  const missing=await fixture({orbitalGeometry:false});
  await assert.rejects(missing.pro.prepareIndirectContinuation({bodyRadius:6371000,packInput}),/factory unavailable/);
  await assert.rejects(missing.pro.prepareIndirectContinuation({bodyRadius:6371000,packInput:true}),/policy must be a function/);
  await missing.pro.stopCompilation();
});

test('reconstructed indirect uses central admission and publishes once at the frame boundary',async()=>{
  const geometry={terrain:{buffer:{},epoch:{}},relief:{buffer:{},epoch:{}}};
  const calls=[],f=await fixture({orbitalGeometry:false,globalRelief:true,sceneBuffers:{getGeometrySnapshot:()=>geometry},pipelineCache:{async getCompute(device,request){calls.push(request);return {};}}});
  let prepared=false,creates=0,encodes=0,submits=0,discards=0,disposes=0;
  f.window.EngineIndirectContinuation={create(){throw Error('Wrong exact factory');},createReconstructed(options){
    creates++;return {async prepare(){await options.compile({code:'reconstruct-test',entryPoint:'indirectReconstructMain',label:'reconstruct-test',bindGroups:[{entries:[]}]});prepared=true;},
      status:()=>({ready:prepared}),encode(){encodes++;return {coverageBuffer:{}};},afterSubmit(){submits++;return Promise.resolve();},discard(){discards++;},dispose(){disposes++;return Promise.resolve();}};
  }};
  const config={bodyRadius:6371000,reconstruction:true};
  assert.equal(f.pro.publishIndirectContinuation(),false);await f.pro.prepareIndirectContinuation(config);
  assert.equal(creates,1);assert.equal(calls.filter(c=>c.code==='reconstruct-test').length,1);
  assert.equal(f.pro.getIndirectContinuationStatus().prepared,true);assert.equal(f.pro.getIndirectContinuationStatus().ready,false);
  assert.equal(f.pro.getIndirectContinuationStatus().technique,'reconstructed');
  assert.equal(f.pro.encodeIndirectContinuation({}),false);assert.equal(encodes,0);
  assert.equal(f.pro.publishIndirectContinuation(),true);assert.equal(f.pro.publishIndirectContinuation(),false);
  assert.equal(f.pro.getIndirectContinuationStatus().ready,true);assert.ok(f.pro.encodeIndirectContinuation({}));assert.equal(encodes,1);
  assert.throws(()=>f.pro.setIndirectContinuationDemand(0),/boolean/);
  assert.equal(f.pro.setIndirectContinuationDemand(false),true);
  assert.equal(f.pro.getIndirectContinuationStatus().requested,false);
  assert.equal(f.pro.getIndirectContinuationStatus().ready,true,'request alone must not mutate the current frame');
  assert.equal(f.pro.publishIndirectContinuation(),false,'OFF waits for the exact fallback');
  f.pro.pipelines.indirect={};
  assert.equal(f.pro.publishIndirectContinuation(),true);
  assert.equal(f.pro.getIndirectContinuationStatus().ready,false);
  assert.equal(f.pro.encodeIndirectContinuation({}),false);
  assert.equal(f.pro.publishIndirectContinuation(),false);
  assert.equal(f.pro.setIndirectContinuationDemand(true),true);
  assert.equal(f.pro.getIndirectContinuationStatus().ready,false);
  assert.equal(f.pro.publishIndirectContinuation(),true);
  assert.equal(f.pro.getIndirectContinuationStatus().ready,true);
  assert.equal(creates,1,'re-enable reuses the prepared owner');
  assert.equal(calls.filter(c=>c.code==='reconstruct-test').length,1,'no implicit recompilation on toggles');
  await assert.rejects(f.pro.prepareIndirectContinuation({...config,reconstruction:false}),/configured/);
  f.pro.discardSkyIndirect({});await f.pro.afterSkyIndirectSubmit({});assert.equal(discards,1);assert.equal(submits,1);
  await f.pro.stopCompilation();await f.pro.disposeSkyIndirect();assert.equal(disposes,1);
  assert.throws(()=>f.pro.setIndirectContinuationDemand(false),/disposed/);
  const missing=await fixture({orbitalGeometry:false});
  await assert.rejects(missing.pro.prepareIndirectContinuation(config),/factory unavailable/);
  await assert.rejects(missing.pro.prepareIndirectContinuation({...config,packInput:()=>null}),/separate explicit/);
  await assert.rejects(missing.pro.prepareIndirectContinuation({...config,reconstruction:1}),/separate explicit/);
  await missing.pro.stopCompilation();
});

test('reconstruction requested OFF during preparation cannot publish a late result',async()=>{
  let releaseExact,exactStarted=false;
  const exact=new Promise(resolve=>{releaseExact=resolve;});
  const f=await fixture({orbitalGeometry:false,pipelineCache:{async getCompute(device,request){
    if(request.code==='indirect'){exactStarted=true;await exact;}
    return {};
  }}});
  let finish,creates=0;
  const ready=new Promise(resolve=>{finish=resolve;});
  let prepared=false;
  f.window.EngineIndirectContinuation={createReconstructed(){
    creates++;
    return {async prepare(){await ready;prepared=true;},status:()=>({ready:prepared}),dispose:async()=>{}};
  }};
  const preparation=f.pro.prepareIndirectContinuation({bodyRadius:6371000,reconstruction:true});
  f.pro.setIndirectContinuationDemand(false);
  finish();await preparation;
  assert.equal(f.pro.getIndirectContinuationStatus().prepared,true);
  assert.equal(f.pro.publishIndirectContinuation(),false);
  assert.equal(f.pro.getIndirectContinuationStatus().published,false);
  assert.equal(f.pro.getIndirectContinuationStatus().ready,false);
  f.pro.setIndirectContinuationDemand(true);
  assert.equal(f.pro.publishIndirectContinuation(),true);
  f.pro.setCloudTransportDemand(true);
  for(let i=0;i<20&&!exactStarted;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(exactStarted,true,'destination bank must prepare exact indirect even when the old bank has none');
  assert.equal(f.pro.publishCloudTransport(),false,'bank publication waits for exact indirect');
  assert.equal(f.pro.getIndirectContinuationStatus().ready,true);
  releaseExact();
  for(let i=0;i<20&&f.pro.getCloudTransportStatus().state!=='prepared';i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.pro.publishCloudTransport(),true);
  assert.ok(f.pro.pipelines.indirect,'the destination bank has a valid replacement');
  assert.equal(f.pro.getIndirectContinuationStatus().ready,false);
  assert.equal(f.pro.publishIndirectContinuation(),true,'bank retirement clears publication at the next boundary');
  assert.equal(f.pro.getIndirectContinuationStatus().published,false);
  f.pro.setIndirectContinuationDemand(false);
  f.pro.setIndirectContinuationDemand(true);
  assert.equal(f.pro.publishIndirectContinuation(),false,'settings cannot revive an owner from a different source bank');
  assert.equal(f.pro.getIndirectContinuationStatus().ready,false);
  assert.equal(creates,1);
  await f.pro.stopCompilation();await f.pro.disposeSkyIndirect();
});

test('already prepared destination bank catches newly published reconstruction demand',async()=>{
  const f=await fixture({orbitalGeometry:false});
  f.pro.setCloudTransportDemand(true);
  for(let i=0;i<20&&f.pro.getCloudTransportStatus().state!=='prepared';i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.pro.getCloudTransportStatus().state,'prepared');
  f.window.EngineIndirectContinuation={createReconstructed(){
    return {prepare:async()=>{},status:()=>({ready:true}),dispose:async()=>{}};
  }};
  await f.pro.prepareIndirectContinuation({bodyRadius:6371000,reconstruction:true});
  assert.equal(f.pro.publishIndirectContinuation(),true);
  assert.equal(f.pro.publishCloudTransport(),false,'prepared destination must catch new indirect demand');
  for(let i=0;i<20&&f.pro.getCloudTransportStatus().state!=='prepared';i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.pro.publishCloudTransport(),true);
  assert.ok(f.pro.pipelines.indirect);
  await f.pro.stopCompilation();await f.pro.disposeSkyIndirect();
});

test('pending destination compilation catches reconstruction published between its leaves',async()=>{
  let armed=false,started=false,release;
  const held=new Promise(resolve=>{release=resolve;});
  const f=await fixture({orbitalGeometry:false,pipelineCache:{async getCompute(device,request){
    if(armed&&request.code==='trace'){started=true;await held;}
    return {};
  }}});
  armed=true;f.pro.setCloudTransportDemand(true);
  for(let i=0;i<20&&!started;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(started,true);
  f.window.EngineIndirectContinuation={createReconstructed(){
    return {prepare:async()=>{},status:()=>({ready:true}),dispose:async()=>{}};
  }};
  await f.pro.prepareIndirectContinuation({bodyRadius:6371000,reconstruction:true});
  assert.equal(f.pro.publishIndirectContinuation(),true);
  assert.equal(f.pro.publishCloudTransport(),false);
  release();
  for(let i=0;i<20&&f.pro.getCloudTransportStatus().state!=='prepared';i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.pro.publishCloudTransport(),true);
  assert.ok(f.pro.pipelines.indirect);
  await f.pro.stopCompilation();await f.pro.disposeSkyIndirect();
});

test('tiled indirect rejects unsupported capabilities and malformed limits without creating an owner',async()=>{
  for(const options of [{worldGeometry:false},{primaryWater:true},{orbitalGeometry:true},{cloudTransport:true}]) {
    const f=await fixture({orbitalGeometry:false,...options});await assert.rejects(f.pro.prepareIndirectContinuation({bodyRadius:6371000}),/clear dry/);
    assert.equal(f.pro.getIndirectContinuationStatus(),null);await f.pro.stopCompilation();
  }
  const f=await fixture({orbitalGeometry:false});
  for(const args of [{},{bodyRadius:NaN},{bodyRadius:6371000,maxFrames:0},{bodyRadius:6371000,maxTiles:9999}])
    await assert.rejects(f.pro.prepareIndirectContinuation(args),/radius required/);
  assert.equal(f.pro.getIndirectContinuationStatus(),null);await f.pro.stopCompilation();
});

test('sky indirect stays demand-only and uses the central cache for both optional stages',async()=>{
  const calls=[],f=await fixture({pipelineCache:{getCompute:async(device,request)=>{calls.push(request);return {};}}});
  let creates=0,encodes=0,discards=0,retirements=0;
  assert.equal(f.pro.getSkyIndirectStatus(),null);
  f.window.EngineSkyIndirect={bakeBindGroups:()=>[{entries:['bake-scene']},{entries:['bake-output']}],
    inputLayout:()=>({entries:['sky-input']}),create(options){creates++;return {
      async prepare(){for(const entryPoint of ['bakeHouseSkyField','indirectMain'])
        await options.compile({code:'optional-'+entryPoint,entryPoint,label:entryPoint});},
      encode(){encodes++;return true;},status:()=>({ready:true}),discard(){discards++;},afterSubmit:()=>Promise.resolve(),dispose(){retirements++;},
    };}};
  await Promise.all([f.pro.prepareSkyIndirect({}),f.pro.prepareSkyIndirect({})]);assert.equal(creates,1);
  const optional=calls.filter(c=>c.code.startsWith('optional-'));assert.equal(optional.length,2);
  assert.equal(optional[0].bindGroups.length,2);assert.equal(optional[1].bindGroups.length,3);
  assert.equal(f.pro.encodeSkyIndirect({}),true);assert.equal(encodes,1);
  f.pro.discardSkyIndirect({});assert.equal(discards,1);await f.pro.afterSkyIndirectSubmit({});
  await f.pro.stopCompilation();assert.equal(f.pro.encodeSkyIndirect({}),false);assert.equal(encodes,1);
  await f.pro.disposeSkyIndirect();assert.equal(retirements,1);
  await assert.rejects(f.pro.prepareSkyIndirect({}),/disposed/);
  for(const options of [{worldGeometry:false},{globalRelief:true},{cloudTransport:true}]){
    const other=await fixture(options);await assert.rejects(other.pro.prepareSkyIndirect({}),/excludes/);
    assert.equal(other.pro.getSkyIndirectStatus(),null);await other.pro.stopCompilation();
  }
});

test('staged point sky is explicit, pins the source bank and forwards every small stage through central cache', async () => {
  const calls = [], f = await fixture({ globalRelief: true, pipelineCache: {
    async getCompute(device, request) { calls.push(request); return {}; },
  } });
  const packInput = () => null, groups = [{ entries: ['root-scene'] }, { entries: ['root-output'] }];
  let creates = 0, encodes = 0, discards = 0, submits = 0, disposes = 0;
  assert.equal(f.pro.getPointSkyIndirectStatus(), null);
  assert.equal(f.pro.encodePointSkyIndirect({}), false);
  f.window.EnginePointSkyIndirect = { create(options) {
    creates++; assert.equal(options.packInput, packInput); assert.equal(options.bodyRadius, 6371000);
    assert.ok(options.sceneLayoutDescriptor.entries.length > 0);
    assert.ok(options.indirectLayoutDescriptor.entries.length > 0);
    return { async prepare() {
      for (const entryPoint of ['pointSkyFirstGatherMain', 'bodyQueryMain', 'pointSkyVolumeGatherMain', 'pointSkyResolveMain', 'indirectMain']) {
        await options.compile({ code: 'point-' + entryPoint, entryPoint, label: entryPoint, bindGroups: groups });
      }
    }, encode() { encodes++; return true; }, status: () => ({ ready: true }),
    discard() { discards++; }, afterSubmit() { submits++; }, dispose() { disposes++; } };
  } };
  const request = { packInput, bodyRadius: 6371000 };
  await Promise.all([f.pro.preparePointSkyIndirect(request), f.pro.preparePointSkyIndirect(request)]);
  assert.equal(creates, 1);
  assert.equal(calls.filter(c => c.code.startsWith('point-')).length, 5);
  for (const c of calls.filter(c => c.code.startsWith('point-'))) assert.equal(c.bindGroups, groups);
  await assert.rejects(f.pro.preparePointSkyIndirect({ ...request, packInput: () => null }), /already prepared/);
  assert.equal(f.pro.encodePointSkyIndirect({}), true); assert.equal(encodes, 1);
  f.pro.discardSkyIndirect({}); const submitted = f.pro.afterSkyIndirectSubmit({});
  assert.equal(submits, 1, 'Register submitted ownership synchronously before a same-turn discard');
  await submitted;
  assert.equal(discards, 1); assert.equal(submits, 1);
  f.pro.setCloudTransportDemand(true);
  for (let i = 0; i < 20 && f.pro.getCloudTransportStatus().state !== 'prepared'; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.pro.publishCloudTransport(), true);
  assert.equal(f.pro.encodePointSkyIndirect({}), false, 'Changed bank cannot borrow the clear-source variant');
  assert.equal(encodes, 1);
  // Stop also keeps a previously prepared variant out of dispatch.
  await f.pro.stopCompilation(); assert.equal(f.pro.encodePointSkyIndirect({}), false);
  await f.pro.disposeSkyIndirect(); assert.equal(disposes, 1);
  await assert.rejects(f.pro.preparePointSkyIndirect(request), /disposed/);
});

test('point-sky preparation rejects missing policy/unsupported world without compiling or allocating an owner', async () => {
  for (const extra of [{ worldGeometry: false }, { cloudTransport: true }]) {
    const f = await fixture(extra);
    await assert.rejects(f.pro.preparePointSkyIndirect({ packInput: () => null, bodyRadius: 6371000 }), /clear world/);
    assert.equal(f.pro.getPointSkyIndirectStatus(), null); await f.pro.stopCompilation();
  }
  const f = await fixture({ globalRelief: true });
  await assert.rejects(f.pro.preparePointSkyIndirect({ bodyRadius: 6371000 }), /admission policy/);
  assert.equal(f.pro.getPointSkyIndirectStatus(), null); await f.pro.stopCompilation();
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

test('regional, single and pair transport reuse one full-clear aerial pair without mixing source banks', async()=>{
  for(const reliefSourceCapability of ['regional-v1','single-point-v3','point-pair-v3-v4']){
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
  for(const reliefSourceCapability of ['regional-v1','single-point-v3','point-pair-v3-v4']){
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
