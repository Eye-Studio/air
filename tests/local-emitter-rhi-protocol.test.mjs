import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadHeadlessRhiHost} from '../tools/helpers/headless-rhi-host.mjs';
const gpu={requestAdapter(){throw Error('No GPU work in loader protocol test');},getPreferredCanvasFormat(){return 'rgba8unorm';}};
test('headless reference hook runs exactly before renderer capture, with production modules registered',async()=>{
  let calls=0;
  const host=await loadHeadlessRhiHost({gpu,beforeRendererLoad(window){
    calls++;assert.equal(window.EngineWebGPURHI,undefined);
    assert.equal(typeof window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines,'function');
    assert.equal(typeof window.EngineLocalEmitterAbsence.build,'function');
    assert.equal(typeof window.EngineLocalEmitterFrame.resolve,'function');
  }});
  assert.equal(calls,1);assert.equal(host.provenance.qaHooks.beforeRendererLoad,true);
  await assert.rejects(loadHeadlessRhiHost({gpu,beforeRendererLoad:1}),/Synchronous/);
  await assert.rejects(loadHeadlessRhiHost({gpu,beforeRendererLoad:()=>Promise.resolve()}),/synchronous/);
});
test('emitter full-RHI protocol rejects missing complete inputs and overlapping variants before output creation',()=>{
  for(const overrides of [{AIR_PIPELINE_TIMING:'0'},{AIR_ROCKET_NEAR_GROUND:'0'},{AIR_ROCKET_SUN_SWEEP:'1'}]){
    const env={...process.env,AIR_LOCAL_EMITTER_DEMAND_RHI:'1',AIR_PIPELINE_TIMING:'1',AIR_ROCKET_NEAR_GROUND:'1',
      AIR_ROCKET_UI_LIGHTING:'1',AIR_ROCKET_CAMERA_RESIDENCY:'1',AIR_ROCKET_VIEW_SWEEP:'1',...overrides};
    const result=spawnSync(process.execPath,['tools/rocket-rhi-frame-gpu.mjs','missing-dawn','missing-output','missing-root',
      'https://localhost:4173','child'],{env,encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(result.status,1);assert.match(result.stderr,/Emitter demand requires exclusive/);assert.doesNotMatch(result.stderr,/ENOENT/);
  }
});

test('actual preparation check distinguishes compiled OFF leaves from real-frame publication without weakening default readiness',async()=>{
  const source=readFileSync(new URL('../tools/rocket-rhi-frame-gpu.mjs',import.meta.url),'utf8');
  const start=source.indexOf('      const completePreparation=async()=>{');
  const end=source.indexOf('\n      if(!pairBootstrap',start);
  assert.ok(start>0&&end>start);
  async function run(emitterDemand){
    const status={base:'idle',baseError:null,localEmitters:{state:'ready'}};
    const context={assert,emitterDemand,traceCounters:false,specularRetainedPair:false,cameraResidency:false,
      save:async()=>{},rhi:{ensureReflectionPasses:async()=>{},getCoreCompilationStatus:()=>({state:'ready'}),
        getReflectionCompilationStatus:()=>status,getFrameGpuTimingStatus:()=>({available:true})}};
    vm.createContext(context);vm.runInContext(source.slice(start,end)+'\nthis.prepare=completePreparation;',context);
    return context.prepare();
  }
  await run(true);await assert.rejects(run(false),/Do not time a reflection preview/);
  assert.match(source,/First real emitter frame must publish complete reflections/);
  assert.match(source,/firstSubmittedMs:stamp.submittedAt-creationStart/);
});
