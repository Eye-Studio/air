import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildPointSkyQueryGraph} from '../shaders/webgpu/point-sky-query-graph.mjs';
import {createWebGPUPointSkyProducer} from '../rhi/webgpu-point-sky-producer.mjs';
const h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
const canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{maxSpheres:1,worldGeometry:true,globalRelief:true,
  primaryWater:false,orbitalGeometry:false,cloudTransport:false,lineLighting:false,pruneStageFunctions:false});
const graph=buildPointSkyQueryGraph({canonical,selector,sceneLayout:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:512}},
  ...[16,18].map(binding=>({binding,visibility:4,buffer:{type:'read-only-storage',minBindingSize:512}}))]});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {resolve,reject,promise};};
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test.before(()=>{globalThis.GPUBufferUsage={UNIFORM:64,STORAGE:128,COPY_DST:8,COPY_SRC:4};
  globalThis.GPUTextureUsage={STORAGE_BINDING:8,TEXTURE_BINDING:4,COPY_SRC:1,COPY_DST:2};});
test.after(()=>{delete globalThis.GPUBufferUsage;delete globalThis.GPUTextureUsage;});
function fixture(options={}){
  const fence=deferred(),lost=deferred(),events=[],resources=[],compiles=[];
  const make=spec=>{const r={spec,destroyed:0,destroy(){this.destroyed++;},createView:()=>({resource:r})};resources.push(r);return r;};
  const device={lost:lost.promise,queue:{writeBuffer(){},onSubmittedWorkDone:()=>fence.promise},
    createBuffer:make,createTexture:make,createBindGroupLayout:spec=>({spec}),createPipelineLayout:spec=>({spec}),createBindGroup:spec=>({spec})};
  const owner=createWebGPUPointSkyProducer({device,graph,selector,compile:async request=>{compiles.push(request);return {};},...options});
  const frame=new Float32Array(128);frame[57]=-6371000;frame[59]=10;frame[89]=6371000;
  const config=new Float32Array([0,18,0,0,1,0,0,0,0,1,0,0,0,0,1,0]);
  const input={frame,config,renderOrigin:new Float64Array(3),resolution:[64,32],
    terrain:{buffer:{terrain:true},epoch:Object.freeze({})},relief:{buffer:{relief:true},epoch:Object.freeze({})}};
  const encoder=(fail=false)=>({clearBuffer(){},copyBufferToBuffer(){},copyBufferToTexture(){},beginComputePass({label}){
    events.push(label);if(fail&&label==='point-sky-volumeRoot')throw Error('partial encode');
    return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};
  }});
  return {owner,encode:(e,extra={})=>owner.encode({...input,...extra,encoder:e}),encoder,input,events,resources,compiles,fence,lost};
}

test('explicit preparation deduplicates root pipeline, and Sun-only views reuse geometry without a CPU fence',async()=>{
  const m=fixture(),e=m.encoder();assert.equal(m.encode(e),null);assert.equal(m.resources.length,0);
  await Promise.all([m.owner.prepare(),m.owner.prepare()]);assert.equal(m.compiles.length,4);
  assert.equal(m.encode(e).geometryReused,false);
  const sun=m.input.frame.slice();sun[40]=.5;sun[43]=72;sun[47]=2;sun[48]=3;sun[64]=1;
  assert.equal(m.encode(e,{frame:sun}).geometryReused,true);
  assert.deepEqual(m.events,['point-sky-firstGather','point-sky-firstRoot','point-sky-volumeGather','point-sky-volumeRoot','point-sky-resolve',
    'point-sky-volumeGather','point-sky-volumeRoot','point-sky-resolve']);
  assert.equal(m.encode(m.encoder(),{frame:sun}),null,'unsubmitted geometry cannot cross encoders');
  await assert.rejects(m.owner.dispose(),/Submit or discard/);
  const submitted=m.owner.afterSubmit(e),next=m.encoder();assert.equal(m.encode(next,{frame:sun}).geometryReused,true);
  assert.equal(m.encode(m.encoder()),null,'frame slots stay pinned');
  const submittedNext=m.owner.afterSubmit(next);assert.equal(m.owner.status().liveTickets,3);
  m.fence.resolve();await Promise.all([submitted,submittedNext]);await m.owner.dispose();
  assert.ok(m.resources.every(r=>r.destroyed===1));
});

test('camera, epochs, GPU buffers and config invalidate geometry; discarded prefixes rebuild safely',async()=>{
  const m=fixture();await m.owner.prepare();const e=m.encoder();m.encode(e);m.owner.discard(e);
  const retry=m.encoder();assert.equal(m.encode(retry).geometryReused,false);m.owner.discard(retry);
  const changes=[{frame:(()=>{const f=m.input.frame.slice();f[59]+=1;return f;})()},
    {config:(()=>{const c=m.input.config.slice();c[0]+=1;return c;})()},
    {terrain:{...m.input.terrain,epoch:Object.freeze({})}},
    {relief:{...m.input.relief,buffer:{newBuffer:true}}}];
  for(const change of changes){const encoder=m.encoder();assert.equal(m.encode(encoder,change).geometryReused,false);m.owner.discard(encoder);}
  assert.ok(m.owner.status().geometryEntries<=2);await m.owner.dispose();
});

test('partial encode remains discardable after an invalid submit attempt',async()=>{
  const m=fixture();await m.owner.prepare();const e=m.encoder(true);assert.throws(()=>m.encode(e),/partial encode/);
  assert.throws(()=>m.owner.afterSubmit(e),/Invalid/);assert.equal(m.owner.status().pendingEncoders,1);
  m.owner.discard(e);assert.equal(m.owner.status().liveTickets,0);
  const retry=m.encoder();assert.ok(m.encode(retry));m.owner.discard(retry);await m.owner.dispose();
});

test('failed completion quarantines slots until device loss and forbids new work',async()=>{
  const m=fixture();await m.owner.prepare();const e=m.encoder();m.encode(e);const done=m.owner.afterSubmit(e);
  m.fence.reject(Error('fence failed'));await turn();assert.equal(m.owner.status().liveTickets,1);assert.equal(m.encode(m.encoder()),null);
  const disposing=m.owner.dispose();assert.ok(m.resources.every(r=>r.destroyed===0));
  m.lost.resolve({reason:'destroyed'});await assert.rejects(done,/fence failed/);await assert.rejects(disposing,/retirement failed/);
  assert.ok(m.resources.every(r=>r.destroyed===1));
});

test('geometry cache saturation rejects rather than destroying in-flight entries',async()=>{
  const m=fixture({maxGeometry:1});await m.owner.prepare();const e=m.encoder();m.encode(e);
  const moved=m.input.frame.slice();moved[4]=1;assert.equal(m.encode(e,{frame:moved}),null);
  assert.equal(m.owner.status().geometryEntries,1);assert.ok(m.resources.every(r=>r.destroyed===0));
  m.owner.discard(e);await m.owner.dispose();
});
