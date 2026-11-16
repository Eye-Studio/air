import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createProgressiveCore} from '../rhi/progressive-core.mjs';
import {createLocalEmitterVariantOwner} from '../rhi/local-emitter-variant-owner.mjs';
import {buildLocalEmitterAbsenceSource} from '../shaders/webgpu/local-emitter-absence-source.mjs';
import {resolveLocalEmitterFrame} from '../rhi/local-emitter-effective-frame.mjs';

const off={headlamp:false,lineLights:false},on={headlamp:true,lineLights:true};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const pipelineSource=readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
const hostSource=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
async function fixture(extra={}){
  const h=await loadRayTransport('direct'),requests=[],holds=[];
  let coreHeld=true,onHeld=false,optionalHeld=false;
  h.window.EngineProgressiveCore={create:createProgressiveCore};
  h.window.EngineLocalEmitterAbsence={build:buildLocalEmitterAbsenceSource};
  h.window.EngineLocalEmitterVariantOwner={create:createLocalEmitterVariantOwner};
  vm.runInNewContext(pipelineSource,{window:h.window,GPUShaderStage:{COMPUTE:4},performance,console:{info(){}}});
  const device={createBindGroupLayout:descriptor=>({descriptor}),createPipelineLayout:descriptor=>({descriptor})};
  const pipelineCache={async getCompute(_device,r){
    const p={code:r.code,entryPoint:r.entryPoint,bindGroups:r.bindGroups};requests.push(p);
    const absent=r.code.includes('localEmitterAbsenceSource:');
    const local=/\bfn\s+shadeLocalInternal\s*\(/.test(r.code);
    if(coreHeld&&r.entryPoint==='directMain'&&local&&absent
      ||onHeld&&r.code.includes('fn headlampShadow(')
      ||optionalHeld&&r.entryPoint==='specularMain'&&local&&absent)
      await new Promise(resolve=>holds.push(resolve));
    r.assertOpen();return p;
  }};
  const api=await h.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,{
    maxSpheres:32,sceneBuffers:{},sceneTextures:{},primaryTransmission:false,primaryWater:false,
    worldGeometry:false,orbitalGeometry:false,cloudTransport:false,
    progressiveCore:true,localEmitterDemand:true,pipelineCache,...extra});
  return {api,requests,holds,holdOn(){onHeld=true;},holdOptional(){optionalHeld=true;},
    release(){coreHeld=false;onHeld=false;optionalHeld=false;for(const done of holds.splice(0))done();},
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
