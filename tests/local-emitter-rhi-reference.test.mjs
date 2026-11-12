import test from 'node:test';
import assert from 'node:assert/strict';
import {installLocalEmitterRhiReference as install} from '../tools/helpers/local-emitter-rhi-reference.mjs';
const off={headlamp:false,lineLights:false};
function fixture(){
  const calls=[];let current={usable:true,changed:false,published:true,effectivePolicy:off,pipelinePolicy:off},wait=null;
  const pipelines={id:1};
  const api={get pipelines(){return pipelines;},beginLocalEmitterFrame(input){calls.push(input);current={...current,effectivePolicy:{headlamp:input.headlamp,lineLights:input.lineLights}};return current;},
    getEffectiveLocalEmitterSnapshot:()=>current,whenLocalEmitterPrepared:async()=>{if(wait)await wait;return true;}};
  const options=[];let releaseFactory;
  const window={EngineWebGPUProPipelines:{async createWebGPUProRenderPipelines(device,o){options.push({device,o});await new Promise(r=>releaseFactory=r);return api;}}};
  const original=window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines;
  return {window,api,options,calls,original,release:()=>releaseFactory(),setWait:p=>wait=p};
}
async function ready(){
  const f=fixture(),helper=install(f.window,{now:()=>5}),device={},options=Object.freeze({other:42});
  const pending=f.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,options);
  f.release();const api=await pending;return {...f,helper,device,callerOptions:options,proxy:api};
}

test('explicit installation forces demand only; preserves getters/options and initial OFF receipt',async()=>{
  const f=await ready();assert.equal(f.callerOptions.localEmitterDemand,undefined);
  assert.equal(f.options[0].device,f.device);assert.deepEqual(f.options[0].o,{other:42,localEmitterDemand:true});
  assert.equal(f.proxy.whenLocalEmitterPrepared,f.api.whenLocalEmitterPrepared);
  assert.equal(f.proxy.pipelines,f.api.pipelines);
  assert.deepEqual(Object.getOwnPropertyDescriptor(f.proxy,'pipelines'),Object.getOwnPropertyDescriptor(f.api,'pipelines'));
  assert.deepEqual(f.helper.snapshot().initialPreparation.snapshot.effectivePolicy,off);
  assert.equal(f.helper.snapshot().initialPreparation.mode,'candidate');assert.equal(f.calls.length,0);
  f.helper.restore();assert.equal(f.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines,f.original);
});

test('canonical changes requested bits only, candidate preserves actual bits and errors',async()=>{
  const f=await ready(),input=Object.freeze({realFrame:true,...off,extra:17});
  f.helper.select('canonical');f.helper.beginFrame();f.proxy.beginLocalEmitterFrame(input);
  assert.deepEqual(f.calls[0],{...input,headlamp:true,lineLights:true});assert.deepEqual(input,{realFrame:true,...off,extra:17});
  assert.throws(()=>f.helper.select('candidate'));assert.throws(()=>f.proxy.beginLocalEmitterFrame(input));f.helper.endFrame();
  f.helper.select('candidate');f.helper.beginFrame();f.proxy.beginLocalEmitterFrame(input);f.helper.endFrame();
  assert.deepEqual(f.calls[1],input);assert.deepEqual(f.helper.snapshot().frames[0].requested,off);
  const snap=f.helper.snapshot();snap.frames[0].requested.headlamp=true;assert.equal(f.helper.snapshot().frames[0].requested.headlamp,false);
  f.helper.restore();
});

test('waiting never publishes and rejection preserves original error without retry',async()=>{
  const f=await ready();let release;
  f.setWait(new Promise(r=>release=r));const p=f.helper.whenPrepared();assert.equal(f.calls.length,0);release();await p;assert.equal(f.calls.length,0);
  const error=Error('late compiler');f.setWait(Promise.reject(error));await assert.rejects(f.helper.whenPrepared(),e=>e===error);
  assert.equal(f.calls.length,0);assert.equal(f.helper.snapshot().error,'late compiler');f.helper.restore();
});

test('frame guards, construction and lifecycle errors remain explicit',async()=>{
  const f=fixture(),helper=install(f.window);assert.throws(()=>helper.select('canonical'));
  const p=f.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines({},{});assert.throws(()=>helper.restore(),/construction/);f.release();const api=await p;
  assert.throws(()=>api.beginLocalEmitterFrame({realFrame:true,...off}));assert.throws(()=>helper.endFrame());
  helper.beginFrame();assert.throws(()=>helper.beginFrame());assert.throws(()=>helper.restore());assert.throws(()=>helper.endFrame());
  const error=Error('publication failed');f.api.beginLocalEmitterFrame=()=>{throw error;};helper.beginFrame();
  assert.throws(()=>api.beginLocalEmitterFrame({realFrame:true,...off}),e=>e===error);helper.endFrame();
  assert.equal(helper.snapshot().frames[0].error,'publication failed');
  await assert.rejects(f.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines({},{}),/one actual RHI/);
  helper.restore();assert.throws(()=>helper.beginFrame());
});

test('factory failure is preserved and never retried automatically',async()=>{
  const error=Error('factory rejected');let calls=0;
  const window={EngineWebGPUProPipelines:{async createWebGPUProRenderPipelines(){calls++;throw error;}}};
  const helper=install(window);
  await assert.rejects(window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines({},{}),e=>e===error);
  assert.equal(calls,1);assert.equal(helper.snapshot().error,'factory rejected');helper.restore();
});

test('renderer factory capture must occur after explicit installation',async()=>{
  const f=fixture(),capturedTooEarly=f.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines;
  const helper=install(f.window),capturedInHook=f.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines;
  assert.notEqual(capturedTooEarly,capturedInHook);
  const pending=capturedInHook({},{});f.release();await pending;
  assert.equal(f.options[0].o.localEmitterDemand,true);assert.equal(helper.snapshot().state,'ready');
  helper.restore();
});
