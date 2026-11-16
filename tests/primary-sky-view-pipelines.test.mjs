import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createPrimarySkyViewOwner} from '../rhi/primary-sky-view-owner.mjs';
import {splitPrimarySkyViewWGSL} from '../shaders/webgpu/primary-sky-view-split.mjs';

const actual = await loadRayTransport('direct');
const script = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture({cache = true, realSource = false, holdProducer = false} = {}) {
  const requests=[], descriptors=[], layouts=[], splits=[], owners=[], events=[], transports=[];
  let release, hold=holdProducer;
  const manifest = {...actual.manifest};
  if (!realSource) {
    manifest.buildRayPassWGSL = (_ray,id,p) => `${p.cloudTransport ? 'cloud' : 'clear'}:${p.reliefSourceCapability}:${id}`;
    manifest.buildDirectTransportWGSL = (_ray,p) => ({manifest:{bytesPerPixel:16,tileABI:{bytes:16}},
      files:Object.fromEntries(actual.manifest.DIRECT_TRANSPORT_STAGES.map(s =>
        [s.file,`${p.cloudTransport ? 'cloud' : 'clear'}:${p.reliefSourceCapability}:${s.id}`]))});
  }
  const window = {EngineRayPassManifest:manifest,EngineShaderChunks:{webgpuRay:actual.ray},
    EngineWgslModuleSelector:actual.window.EngineWgslModuleSelector,
    EngineReflectionDemand:{foldColorPasses:ids => ids},
    EngineReliefPreparationLease:{create(_signal,onRelease) {
      return {wait:p=>p,check(){},dispose(){onRelease();}};
    }},
    EnginePrimarySkyView:{split(source,selector) {
      splits.push(source);
      return realSource ? splitPrimarySkyViewWGSL(source,selector)
        : {producer:`producer:${source}`,consumer:`consumer:${source}`};
    },createOwner(config) {
      const owner=createPrimarySkyViewOwner(config), record={config,calls:[],owner}; owners.push(record);
      return Object.fromEntries(Object.entries(owner).map(([name,fn]) => [name,(...args) => {
        record.calls.push([name,...args]); return fn(...args);
      }]));
    }},
    EngineWebGPUGlassTransport:{createWebGPUTransport(config) {
      const canonical={beginFrame(){events.push(['transport-begin']);},dispose(){events.push(['transport-dispose']);},
        encode(encoder,pipelines,scene,effects,_width,_height,slot) {
          events.push(['transport-encode',encoder,slot]);
          const pass=encoder.beginComputePass({label:'canonical'});
          for (const stage of config.stages) {
            pass.setPipeline(pipelines[stage.id]);
            pass.setBindGroup(0,scene); pass.setBindGroup(1,effects); pass.setBindGroup(2,{});
            pass.dispatchWorkgroups(1,1,1);
          }
          pass.end(); return 'encoded';
        }};
      transports.push({config,canonical}); return canonical;
    }},
  };
  vm.runInNewContext(script,{window,GPUShaderStage:{COMPUTE:4},performance,console:{info(){}}});
  const device={
    queue:{onSubmittedWorkDone:async()=>events.push(['fence'])},
    createBuffer(d){events.push(['buffer',d]);return {destroy(){events.push(['destroy']);}};},
    createBindGroupLayout(d){layouts.push(d);return {descriptor:d};},
    createBindGroup:d=>({descriptor:d}),
    createPipelineLayout:d=>({descriptor:d}),
    createShaderModule:d=>({...d,getCompilationInfo:async()=>({messages:[]})}),
    async createComputePipelineAsync(d) {descriptors.push(d);return {descriptor:d,code:d.compute.module.code};},
  };
  const pipelineCache={async getCompute(_device,r) {
    requests.push(r); r.assertOpen();
    if (hold && r.diagnosticStageId === 'primarySkyViewPrepare') await new Promise(resolve=>{release=resolve;});
    r.assertOpen(); return {code:r.code,entryPoint:r.entryPoint,bindGroups:r.bindGroups};
  }};
  const create = (extra = {}) => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,
    {maxSpheres:32,sceneBuffers:{},sceneTextures:{},primaryTransmission:false,primaryWater:false,
      worldGeometry:true,orbitalGeometry:false,lineLighting:false,cloudTransport:false,
      primarySkyViewState:true,pipelineCache:cache ? pipelineCache : null,...extra});
  const encoder = () => ({beginComputePass(d) {
    events.push(['pass',d.label]);return {
      setPipeline(p){events.push(['pipeline',p]);}, setBindGroup(...args){events.push(['bind',...args]);},
      dispatchWorkgroups(...xyz){events.push(['dispatch',...xyz]);},end(){events.push(['end']);},
    };
  }});
  return {create,window,requests,descriptors,layouts,splits,owners,events,transports,encoder,
    release(){hold=false;release?.();}};
}

test('flag false leaves source, descriptor shapes and canonical transport identity unchanged',async()=>{
  for (const cache of [true,false]) {
    const f=fixture({cache}), api=await f.create({primarySkyViewState:false});
    const implicit=fixture({cache}), defaultApi=await implicit.create({primarySkyViewState:undefined});
    const fingerprint = item => JSON.parse(JSON.stringify(cache
      ? item.requests.map(r=>({code:r.code,entryPoint:r.entryPoint,bindGroups:r.bindGroups}))
      : item.descriptors));
    assert.deepEqual(fingerprint(f),fingerprint(implicit));
    assert.equal(f.splits.length,0); assert.equal(f.owners.length,0);
    assert.equal(api.pipelines.directPrepare.code,'clear:full:directPrepare');
    if (cache) {
      assert.ok(!f.requests.some(r=>r.diagnosticStageId==='primarySkyViewPrepare'));
      assert.equal(f.requests.find(r=>r.diagnosticStageId==='directPrepare').bindGroups.length,3);
    } else {
      const d=f.descriptors.find(d=>d.label==='pro-directPrepare-pipeline');
      assert.equal(d.layout.descriptor.bindGroupLayouts.length,3);
    }
    const resource=api.createDirectTransportResources(8,8);
    assert.equal(resource,f.transports[0].canonical);
    api.afterPrimarySkyViewSubmit({});api.discardPrimarySkyView({});await api.disposePrimarySkyView();
    await assert.rejects(api.compilePass('primarySkyViewPrepare'),/unavailable/);
    await api.stopCompilation();
    await defaultApi.stopCompilation();
  }
});

test('diagnostic preparation snapshot is immutable, bank scoped and read-only',async()=>{
  const f=fixture(),api=await f.create();
  const requests=f.requests.length,events=f.events.length;
  const a=api.getPreparationStatus(),b=api.getPreparationStatus();
  assert.ok(Object.isFrozen(a));assert.ok(Object.isFrozen(a.stages));
  assert.equal(a.stages,b.stages);assert.equal(a.reliefSourceCapability,'full');
  assert.equal(a.cloudTransport,false);assert.ok(a.stages.length>0);
  for(const row of a.stages){
    assert.ok(Object.isFrozen(row));assert.equal(typeof row.id,'string');
    assert.ok(['queued','preparing','ready','error','cancelled'].includes(row.state),row.state);
  }
  assert.equal(f.requests.length,requests);assert.equal(f.events.length,events);
  await api.stopCompilation();
});

test('strict admission rejects unsupported capabilities before layouts or compilation',async()=>{
  for (const change of [{primarySkyViewState:1},{worldGeometry:false},{primaryWater:true},
    {proPrimarySkyMiss:false},{cooperativeAtmosphere:true},{cloudTransport:true},
    {primarySkyQueries:true},{primarySolarQueries:true},{localShadowQueries:true},{secondaryTransportOrigins:true}]) {
    const f=fixture(); await assert.rejects(f.create(change),/Primary sky view state/);
    assert.equal(f.layouts.length,0);assert.equal(f.requests.length,0);
  }
  const missing=fixture();delete missing.window.EnginePrimarySkyView;
  await assert.rejects(missing.create(),/Shared primary sky view/);
  const f=fixture(),api=await f.create(),count=f.requests.length;
  assert.throws(()=>api.setCloudTransportDemand(true),/cannot enable cloud/);
  api.setCloudTransportDemand(false);assert.equal(f.requests.length,count);
  assert.equal(api.getCloudTransportStatus().requested,false);await api.stopCompilation();
});

test('producer is an admitted named leaf in Direct readiness and preparation checklist',async()=>{
  const f=fixture({holdProducer:true});let ready=false;
  const pending=f.create().then(api=>{ready=true;return api;});
  for(let i=0;i<20&&!f.requests.some(r=>r.diagnosticStageId==='primarySkyViewPrepare');i++) await tick();
  assert.equal(ready,false);
  assert.ok(f.requests.some(r=>r.diagnosticStageId==='primarySkyViewPrepare'));
  assert.ok(!f.requests.some(r=>r.diagnosticStageId==='directPrepare'));
  f.release();const api=await pending;
  const prep=Array.from(api.getReliefSourceStatus().preparation);
  assert.equal(prep.find(p=>p.id==='primarySkyViewPrepare').state,'ready');
  assert.ok(api.pipelines.direct);assert.ok(api.pipelines.primarySkyViewPrepare);
  const producer=f.requests.find(r=>r.diagnosticStageId==='primarySkyViewPrepare');
  assert.equal(producer.entryPoint,'primarySkyViewPrepareMain');
  assert.equal(producer.bindGroups.length,4);
  assert.equal(producer.bindGroups[1].entries.length,0);assert.equal(producer.bindGroups[2].entries.length,0);
  assert.equal(producer.bindGroups[3].entries[0].buffer.type,'storage');
  assert.equal(producer.bindGroups[3].entries[0].buffer.minBindingSize,16);
  const consumer=f.requests.find(r=>r.diagnosticStageId==='directPrepare');
  assert.equal(consumer.bindGroups.length,4);assert.equal(consumer.bindGroups[3].entries[0].buffer.type,'uniform');
  for(const id of ['directLighting','directSolarVisibility','directSolarLighting','directCompose'])
    assert.equal(f.requests.find(r=>r.diagnosticStageId===id).bindGroups.length,3);
  assert.equal(f.owners.length,0);await api.stopCompilation();
});

test('explicit layouts match cache descriptors without binding20 or auto layout',async()=>{
  const f=fixture({cache:false}),api=await f.create();
  const producer=f.descriptors.find(d=>d.label==='pro-primarySkyViewPrepare-pipeline');
  assert.equal(producer.compute.entryPoint,'primarySkyViewPrepareMain');
  const groups=producer.layout.descriptor.bindGroupLayouts;
  assert.equal(groups.length,4);assert.equal(groups[1],groups[2]);
  assert.equal(groups[3].descriptor.entries[0].buffer.type,'storage');
  assert.ok(!groups[0].descriptor.entries.some(e=>e.binding===20));
  const consumer=f.descriptors.find(d=>d.label==='pro-directPrepare-pipeline');
  assert.equal(consumer.layout.descriptor.bindGroupLayouts.length,4);
  assert.equal(consumer.layout.descriptor.bindGroupLayouts[3].descriptor.entries[0].buffer.type,'uniform');
  await api.stopCompilation();
});

test('wrapped encoding shares owner across plans, original encoder and two distinct eyes',async()=>{
  const f=fixture(),api=await f.create(),a=api.createDirectTransportResources(8,8),b=api.createDirectTransportResources(9,9);
  const encoder=f.encoder(),left={},right={},effects={};a.beginFrame();b.beginFrame();
  assert.equal(a.encode(encoder,api.pipelines,left,effects,8,8,0),'encoded');
  b.encode(encoder,api.pipelines,right,effects,9,9,1);
  assert.equal(f.owners.length,1);const record=f.owners[0];
  assert.equal(record.config.maxViews,3);
  const preparations=record.calls.filter(c=>c[0]==='prepare');
  assert.equal(preparations.length,2);assert.equal(preparations[0][1],encoder);
  assert.equal(preparations[1][1],encoder);assert.equal(preparations[0][2].sourceToken,preparations[1][2].sourceToken);
  const beginCount=record.calls.filter(c=>c[0]==='beginFrame').length;
  assert.equal(beginCount,1);
  assert.ok(f.events.filter(c=>c[0]==='bind'&&c[1]===3).length>=4);
  const buffers=f.events.filter(c=>c[0]==='buffer').length;
  const producerDispatches=f.events.filter(c=>c[0]==='pass'&&c[1].startsWith('Primary sky view prepare')).length;
  a.encode(encoder,api.pipelines,left,effects,8,8,0);
  assert.equal(f.events.filter(c=>c[0]==='buffer').length,buffers);
  assert.equal(f.events.filter(c=>c[0]==='pass'&&c[1].startsWith('Primary sky view prepare')).length,producerDispatches);
  assert.throws(()=>a.encode(f.encoder(),api.pipelines,left,effects,8,8,0),/encoder mismatch/);
  assert.throws(()=>a.encode(encoder,api.pipelines,{},effects,8,8,0),/already used/);
  assert.throws(()=>api.afterPrimarySkyViewSubmit(f.encoder()),/encoder mismatch/);
  assert.throws(()=>api.disposePrimarySkyView(),/Close/);
  api.afterPrimarySkyViewSubmit(encoder);
  const next=f.encoder();a.encode(next,api.pipelines,left,effects,8,8,0);
  assert.equal(record.calls.filter(c=>c[0]==='beginFrame').length,2);
  assert.throws(()=>api.discardPrimarySkyView(encoder),/encoder mismatch/);
  api.discardPrimarySkyView(next);
  a.dispose();assert.ok(!record.calls.some(c=>c[0]==='dispose'));
  assert.throws(()=>a.encode(next,api.pipelines,left,effects,8,8,0),/disposed/);
  await api.stopCompilation();assert.ok(!record.calls.some(c=>c[0]==='dispose'));
  await api.disposePrimarySkyView();assert.equal(record.calls.filter(c=>c[0]==='dispose').length,1);
  b.dispose();
});

test('new source banks prepare their own producer and reject retained wrong-bank consumers',async()=>{
  const f=fixture(),api=await f.create({globalRelief:true,reliefSourceCapability:'overview-v1'});
  const old=api.pipelines,resource=api.createDirectTransportResources(8,8);
  const transaction=await api.prepareReliefSourceCapability('full');assert.equal(transaction.commit(),true);
  assert.equal(f.splits.length,2);
  const producers=f.requests.filter(r=>r.diagnosticStageId==='primarySkyViewPrepare');
  assert.equal(producers.length,2);assert.notEqual(producers[0].code,producers[1].code);
  const encoder=f.encoder();
  assert.throws(()=>resource.encode(encoder,old,{}, {},8,8,0),/active bank/);
  resource.encode(encoder,api.pipelines,{}, {},8,8,0);api.discardPrimarySkyView(encoder);
  transaction.dispose();resource.dispose();await api.stopCompilation();await api.disposePrimarySkyView();
});

test('actual shared source split changes only DirectPrepare and preserves transport allocation ABI',async()=>{
  const f=fixture({realSource:true}),api=await f.create();
  const p=f.requests.find(r=>r.diagnosticStageId==='primarySkyViewPrepare');
  const c=f.requests.find(r=>r.diagnosticStageId==='directPrepare');
  assert.match(p.code,/@group\(3\) @binding\(0\) var<storage, read_write>/);
  assert.match(c.code,/@group\(3\) @binding\(0\) var<uniform>/);
  const resource=api.createDirectTransportResources(8,8);
  assert.equal(f.transports[0].config.recordStride,16);
  assert.equal(f.transports[0].config.stages.length,5);
  resource.dispose();await api.stopCompilation();
});
