import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createProgressiveCore} from '../rhi/progressive-core.mjs';
import {createLocalEmitterVariantOwner} from '../rhi/local-emitter-variant-owner.mjs';
import {buildLocalEmitterAbsenceSource} from '../shaders/webgpu/local-emitter-absence-source.mjs';
import {resolveLocalEmitterFrame} from '../rhi/local-emitter-effective-frame.mjs';
import {createPrimarySkyViewOwner} from '../rhi/primary-sky-view-owner.mjs';
import {splitPrimarySkyViewWGSL} from '../shaders/webgpu/primary-sky-view-split.mjs';

const off={headlamp:false,lineLights:false},on={headlamp:true,lineLights:true};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const pipelineSource=readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
const hostSource=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
async function fixture(extra={},configuration={}){
  const h=await loadRayTransport('direct'),requests=[],holds=[],skyOwners=[],events=[],passes=[];
  let coreHeld=true,onHeld=false,optionalHeld=false,producerHeld=configuration.holdProducer===true;
  h.window.EngineProgressiveCore={create:createProgressiveCore};
  h.window.EngineLocalEmitterAbsence={build:buildLocalEmitterAbsenceSource};
  h.window.EngineLocalEmitterVariantOwner={create:createLocalEmitterVariantOwner};
  h.window.EnginePrimarySkyView={split:splitPrimarySkyViewWGSL,createOwner(config){
    const owner=createPrimarySkyViewOwner(config);skyOwners.push(owner);return owner;
  }};
  const context={window:h.window,GPUShaderStage:{COMPUTE:4},GPUBufferUsage:{STORAGE:128,UNIFORM:64},performance,console:{info(){}}};
  for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js'])
    vm.runInNewContext(readFileSync(new URL('../rhi/'+file,import.meta.url),'utf8'),context);
  vm.runInNewContext(pipelineSource,context);
  const device={createBindGroupLayout:descriptor=>({descriptor}),createPipelineLayout:descriptor=>({descriptor}),
    createBindGroup:descriptor=>({descriptor}),queue:{async onSubmittedWorkDone(){events.push('fence');}},
    createBuffer(descriptor){const bytes=new ArrayBuffer(descriptor.size);return {size:descriptor.size,
      getMappedRange:()=>bytes,unmap(){},destroy(){events.push(['destroy',descriptor.label]);}};}};
  const pipelineCache={async getCompute(_device,r){
    const p={code:r.code,entryPoint:r.entryPoint,bindGroups:r.bindGroups,stage:r.diagnosticStageId};requests.push(p);
    const absent=r.code.includes('localEmitterAbsenceSource:');
    const local=/\bfn\s+shadeLocalInternal\s*\(/.test(r.code);
    if(coreHeld&&r.entryPoint==='directMain'&&local&&absent
      ||onHeld&&r.code.includes('fn headlampShadow(')
      ||optionalHeld&&r.entryPoint==='specularMain'&&local&&absent
      ||producerHeld&&r.entryPoint==='primarySkyViewPrepareMain')
      await new Promise(resolve=>holds.push(resolve));
    r.assertOpen();return p;
  }};
  const api=await h.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,{
    maxSpheres:32,sceneBuffers:{},sceneTextures:{},primaryTransmission:false,primaryWater:false,
    worldGeometry:false,orbitalGeometry:false,cloudTransport:false,
    progressiveCore:true,localEmitterDemand:true,pipelineCache,...extra});
  return {api,requests,holds,skyOwners,events,passes,holdOn(){onHeld=true;},holdOptional(){optionalHeld=true;},
    encoder(){return {beginComputePass(descriptor){const pass={descriptor,operations:[]};passes.push(pass);return {
      setPipeline(p){pass.operations.push(['pipeline',p]);},setBindGroup(...args){pass.operations.push(['bind',...args]);},
      dispatchWorkgroups(...args){pass.operations.push(['dispatch',...args]);},end(){pass.operations.push(['end']);}};}};},
    release(){coreHeld=false;onHeld=false;optionalHeld=false;producerHeld=false;for(const done of holds.splice(0))done();},
    async prepare(){const ready=api.requestCoreCompilation();await tick();this.release();await ready;}};
}

test('preview returns immediately without emitter demand and remains an immutable three-pipeline view',async()=>{
  const f=await fixture(),preview=f.api.pipelines;
  assert.deepEqual(Object.keys(preview),['trace','preview','output']);assert.ok(Object.isFrozen(preview));
  assert.equal(f.api.getLocalEmitterStatus().state,'idle');assert.equal(f.api.getEffectiveLocalEmitterSnapshot(),null);
  assert.equal(f.api.beginLocalEmitterFrame({realFrame:true,...on}),null);
  assert.equal(f.api.beginLocalEmitterFrame({realFrame:false,...on}),null);
  const ready=f.api.requestCoreCompilation();await tick();assert.ok(f.holds.length>0);
  assert.equal(f.api.publishCore(),false);assert.equal(f.api.pipelines,preview);
  f.release();await ready;
  assert.equal(f.api.isCoreReady(),false);assert.equal(f.api.pipelines,preview);
  assert.equal(f.api.getLocalEmitterStatus().state,'idle');
  assert.deepEqual(Array.from(f.api.getDispatchPlan().passes),['trace','preview','output']);
  await f.api.stopCompilation();
});

test('real-frame core publication has complete ready OFF fallback while ON stays pending; stereo/generated views stay fixed',async()=>{
  const f=await fixture();await f.prepare();f.holdOn();
  assert.equal(f.api.publishCore({realFrame:false,...on}),false);
  assert.equal(f.api.getEffectiveLocalEmitterSnapshot(),null);
  assert.equal(f.api.publishCore({realFrame:true,...on}),true);
  const snapshot=f.api.getEffectiveLocalEmitterSnapshot(),view=f.api.pipelines;
  assert.equal(snapshot.usable,true);assert.deepEqual(snapshot.effectivePolicy,off);
  assert.equal(snapshot.requiresHistoryReset,true);assert.ok(!view.directLighting.code.includes('fn headlampShadow('));
  await tick();assert.ok(f.holds.length>0);
  assert.equal(f.api.beginLocalEmitterFrame({realFrame:false,...off}),snapshot);
  f.release();await f.api.whenLocalEmitterPrepared();
  assert.equal(f.api.pipelines,view,'Compiler completion cannot switch second-eye pipelines');
  assert.equal(f.api.beginLocalEmitterFrame({realFrame:false,...on}),snapshot);
  const ready=f.api.beginLocalEmitterFrame({realFrame:true,...on});
  assert.deepEqual(ready.effectivePolicy,on);assert.equal(ready.requiresHistoryReset,true);
  assert.ok(f.api.pipelines.directLighting.code.includes('fn headlampShadow('));
  await f.api.stopCompilation();
});

test('late optional base leaves do not appear mid-frame and new complete leaf sets republish at real boundary',async()=>{
  const f=await fixture();await f.prepare();f.api.publishCore({realFrame:true,...off});
  f.api.beginLocalEmitterFrame({realFrame:true,...on});await f.api.whenLocalEmitterPrepared();f.api.beginLocalEmitterFrame({realFrame:true,...on});
  const view=f.api.pipelines;f.holdOptional();
  const preparing=f.api.compileReflectionPasses({skipGlossy:true,skipIndirect:true,skipSpecular:false});await tick();
  assert.ok(f.holds.length>0);assert.equal(f.api.pipelines,view);assert.equal(view.specularLighting,undefined);
  f.release();await preparing;assert.equal(f.api.pipelines,view);
  const fallback=f.api.beginLocalEmitterFrame({realFrame:true,...on});assert.deepEqual(fallback.effectivePolicy,off);
  assert.ok(f.api.pipelines.specularLighting);assert.equal(fallback.usable,true);
  await f.api.whenLocalEmitterPrepared();f.api.beginLocalEmitterFrame({realFrame:true,...on});
  assert.ok(f.api.pipelines.specularLighting.code.includes('fn headlampShadow('));await f.api.stopCompilation();
});

test('cloud-bank publication rejects stale emitter view until complete current-bank fallback is captured',async()=>{
  const f=await fixture({worldGeometry:true,globalRelief:true});await f.prepare();f.api.publishCore({realFrame:true,...off});
  f.api.setCloudTransportDemand(true);await tick();
  assert.equal(f.api.publishCloudTransport(),true);
  assert.throws(()=>f.api.pipelines,/not published/);
  const next=f.api.beginLocalEmitterFrame({realFrame:true,...on});assert.equal(next.usable,true);assert.deepEqual(next.effectivePolicy,off);
  await f.api.whenLocalEmitterPrepared();await f.api.stopCompilation();
});

test('stop before start and during core preparation prevents publication and drains started jobs',async()=>{
  const idle=await fixture();await idle.api.stopCompilation();assert.equal(idle.api.publishCore(),false);
  assert.throws(()=>idle.api.pipelines);assert.throws(()=>idle.api.beginLocalEmitterFrame({realFrame:true,...off}));
  const f=await fixture(),ready=f.api.requestCoreCompilation();ready.catch(()=>{});await tick();
  let drained=false;const stopped=f.api.stopCompilation().then(()=>{drained=true;});await tick();assert.equal(drained,false);
  f.release();await stopped;await assert.rejects(ready,/disposed/);
  assert.equal(f.api.publishCore(),false);assert.equal(f.api.getLocalEmitterStatus().state,'disposed');
});

test('combined disposal also drains a pending ON variant without late publication',async()=>{
  const f=await fixture();await f.prepare();f.holdOn();f.api.publishCore({realFrame:true,...on});await tick();
  assert.ok(f.holds.length>0);let drained=false;
  const stop=f.api.stopCompilation().then(()=>{drained=true;});await tick();assert.equal(drained,false);
  f.release();await stop;assert.equal(f.api.getLocalEmitterStatus().state,'disposed');
  assert.throws(()=>f.api.pipelines);assert.equal(f.api.publishCore(),false);
});

test('combined host preview scene uploads bypass resolve; transition masks pending ON and preserves exposure/history reset',async()=>{
  const f=await fixture();let resolveCalls=0,invalidations=0;
  const context={proPipelines:f.api,localEmitterDemand:true,localEmitterFrameActive:false,localEmitterFrameSnapshot:null,
    frame:null,nextScene:{lineLightCount:2},exposureMeter:{invalidate(){invalidations++;}},
    window:{EngineLocalEmitterFrame:{resolve(...args){resolveCalls++;return resolveLocalEmitterFrame(...args);}}}};
  vm.createContext(context);
  const coreStart=hostSource.indexOf('        if (!frame.skipSceneRender && proPipelines.publishCore(');
  const coreEnd=hostSource.indexOf('        if (primaryHitDiagnostics)',coreStart);
  const emitterStart=hostSource.indexOf('        if(localEmitterDemand&&proPipelines.isCoreReady()){',coreEnd);
  const emitterEnd=hostSource.indexOf('        const indirectRequestedByGame',emitterStart);
  const sceneStart=hostSource.indexOf('        if(localEmitterDemand&&localEmitterFrameActive){');
  const sceneEnd=hostSource.indexOf('        if (opticalFrameInput',sceneStart);
  assert.ok(coreStart>0&&coreEnd>coreStart&&emitterStart>coreEnd&&sceneStart>0&&sceneEnd>sceneStart);
  const admit=()=>vm.runInContext(hostSource.slice(coreStart,coreEnd)+hostSource.slice(emitterStart,emitterEnd),context);
  const scene=()=>vm.runInContext(hostSource.slice(sceneStart,sceneEnd),context);
  context.frame={playerLightIntensity:25,playerLensIntensity:5,lineLightCount:2,skipSceneRender:false};
  admit();context.scene={lineLightCount:2};scene();assert.equal(resolveCalls,0);
  assert.equal(context.frame.playerLightIntensity,25);assert.equal(context.localEmitterFrameSnapshot,null);
  await f.prepare();f.holdOn();
  context.localEmitterFrameActive=false;
  context.frame={playerLightIntensity:25,playerLensIntensity:5,lineLightCount:2,skipSceneRender:false,frameAlpha:.5};
  admit();assert.equal(context.frame.playerLightIntensity,0);assert.equal(context.frame.playerLensIntensity,0);
  assert.equal(context.frame.lineLightCount,0);assert.equal(context.frame.frameAlpha,1);assert.equal(context.frame.resetMotionBlur,true);
  assert.ok(invalidations>0,'Core transition must invalidate exposure even when recapture clears snapshot.changed');
  context.scene={lineLightCount:2};scene();assert.equal(context.scene.lineLightCount,0);
  const stable=f.api.pipelines;await tick();f.release();await f.api.whenLocalEmitterPrepared();assert.equal(f.api.pipelines,stable);
  const snapshot=context.localEmitterFrameSnapshot;
  context.frame={...context.frame,skipSceneRender:true};context.localEmitterFrameActive=false;
  admit();assert.equal(context.localEmitterFrameSnapshot,snapshot);assert.equal(f.api.pipelines,stable);
  assert.ok(hostSource.includes('if(localEmitterDemand)return frame;'));
  await f.api.stopCompilation();
});

const skyOptions={worldGeometry:true,globalRelief:true,primarySkyViewState:true,lineLighting:false};

test('sky-view producer is required before progressive/emitter core publication and preview stays immutable',async()=>{
  const f=await fixture(skyOptions,{holdProducer:true}),preview=f.api.pipelines;
  assert.deepEqual(Object.keys(preview),['trace','preview','output']);
  assert.equal(f.skyOwners.length,0);assert.equal(f.api.getLocalEmitterStatus().state,'idle');
  const ready=f.api.requestCoreCompilation();
  for(let i=0;i<30&&!f.requests.some(r=>r.stage==='primarySkyViewPrepare');i++)await tick();
  assert.ok(f.requests.some(r=>r.stage==='primarySkyViewPrepare'));assert.ok(f.holds.length>0);
  assert.equal(f.requests.some(r=>r.stage==='directPrepare'),false,'Consumer must not prepare before producer readiness');
  assert.equal(f.api.publishCore({realFrame:true,...off}),false);assert.equal(f.api.isCoreReady(),false);
  assert.equal(f.api.beginLocalEmitterFrame({realFrame:true,...on}),null);
  assert.equal(f.api.pipelines,preview);assert.deepEqual(Object.keys(preview),['trace','preview','output']);
  f.release();await ready;
  assert.equal(f.api.pipelines,preview);assert.equal(f.api.publishCore({realFrame:false,...off}),false);
  assert.equal(f.api.publishCore({realFrame:true,...off}),true);
  const view=f.api.pipelines,snapshot=f.api.getEffectiveLocalEmitterSnapshot();
  assert.equal(snapshot.usable,true);assert.deepEqual(snapshot.effectivePolicy,off);
  assert.ok(view.primarySkyViewPrepare);assert.ok(view.directPrepare);
  assert.ok(!view.directLighting.code.includes('fn headlampShadow('));
  const status=Array.from(f.api.getPreparationStatus().stages);
  assert.equal(status.find(s=>s.id==='primarySkyViewPrepare').state,'ready');
  const producer=f.requests.find(r=>r.stage==='primarySkyViewPrepare');
  const consumer=f.requests.find(r=>r.stage==='directPrepare');
  assert.equal(producer.bindGroups.length,4);assert.equal(consumer.bindGroups.length,4);
  assert.equal(producer.bindGroups[3].entries[0].buffer.type,'storage');
  assert.equal(consumer.bindGroups[3].entries[0].buffer.type,'uniform');
  await f.api.stopCompilation();await f.api.disposePrimarySkyView();
});

test('combined actual Direct plan runs one sky producer and binds its uniform per distinct view',async()=>{
  const f=await fixture(skyOptions);await f.prepare();f.api.publishCore({realFrame:true,...off});
  const plan=f.api.createDirectTransportResources(8,8),encoder=f.encoder(),left={},right={},effects={};
  const pipelines=f.api.pipelines;
  plan.beginFrame();
  plan.encode(encoder,pipelines,left,effects,8,8,0);
  plan.encode(encoder,pipelines,right,effects,8,8,1);
  assert.equal(f.skyOwners.length,1);
  const producers=f.passes.filter(p=>p.descriptor.label.startsWith('Primary sky view prepare'));
  const direct=f.passes.filter(p=>!p.descriptor.label.startsWith('Primary sky view prepare'));
  assert.equal(producers.length,2);assert.equal(direct.length,2);
  for(let i=0;i<2;i++){
    const p=producers[i],ops=p.operations;
    assert.ok(f.passes.indexOf(p)<f.passes.indexOf(direct[i]),'View producer must precede its consumer');
    if(i===1)assert.ok(f.passes.indexOf(direct[0])<f.passes.indexOf(p),'Each view keeps its own producer-consumer ordering');
    assert.equal(ops.find(o=>o[0]==='pipeline')[1],pipelines.primarySkyViewPrepare);
    assert.deepEqual(ops.find(o=>o[0]==='dispatch'),['dispatch',1,1,1]);
    assert.equal(ops.find(o=>o[0]==='bind'&&o[1]===0)[2],i===0?left:right);
    const storage=ops.find(o=>o[0]==='bind'&&o[1]===3)[2];
    const d=direct[i].operations,index=d.findIndex(o=>o[0]==='pipeline'&&o[1]===pipelines.directPrepare);
    assert.ok(index>=0);assert.equal(d[index+1][0],'bind');assert.equal(d[index+1][1],3);
    const uniform=d[index+1][2];
    assert.equal(storage.descriptor.entries[0].resource.buffer,uniform.descriptor.entries[0].resource.buffer);
    assert.equal(uniform.descriptor.entries[0].resource.buffer.size,16);
    assert.equal(d.filter(o=>o[0]==='dispatch').length,5,'Unchanged five-stage Direct plan');
  }
  const firstUniform=direct[0].operations.find(o=>o[0]==='bind'&&o[1]===3)[2];
  const secondUniform=direct[1].operations.find(o=>o[0]==='bind'&&o[1]===3)[2];
  assert.notEqual(firstUniform,secondUniform);
  plan.encode(encoder,pipelines,left,effects,8,8,0);
  assert.equal(f.passes.filter(p=>p.descriptor.label.startsWith('Primary sky view prepare')).length,2,'Exact repeated view reuses current-frame producer');
  assert.equal(f.api.beginLocalEmitterFrame({realFrame:false,...on}),f.api.getEffectiveLocalEmitterSnapshot());
  assert.equal(f.api.pipelines,pipelines);
  f.api.discardPrimarySkyView(encoder);plan.dispose();await f.api.stopCompilation();
  assert.equal(f.events.includes('fence'),false,'Stopping compilation does not destroy sky resources');
  await f.api.disposePrimarySkyView();assert.equal(f.events.filter(e=>e==='fence').length,1);
});

test('aborting combined core with sky producer held drains it and prevents late publication',async()=>{
  const f=await fixture(skyOptions,{holdProducer:true}),ready=f.api.requestCoreCompilation();ready.catch(()=>{});
  for(let i=0;i<30&&!f.requests.some(r=>r.stage==='primarySkyViewPrepare');i++)await tick();
  assert.ok(f.requests.some(r=>r.stage==='primarySkyViewPrepare'));assert.ok(f.holds.length>0);
  let drained=false;const stop=f.api.stopCompilation().then(()=>{drained=true;});await tick();assert.equal(drained,false);
  f.release();await stop;await assert.rejects(ready,/disposed/);
  assert.equal(f.api.publishCore({realFrame:true,...off}),false);assert.equal(f.skyOwners.length,0);
  assert.equal(f.requests.some(r=>r.stage==='directPrepare'),false);
  assert.throws(()=>f.api.pipelines);await f.api.disposePrimarySkyView();
});
