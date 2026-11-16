import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createExactTerrainRootCache} from '../engine/render/exact-terrain-root-cache.mjs';
import {createExactTerrainRootProjection} from '../engine/render/exact-terrain-root-projection.mjs';

const context=vm.createContext({window:{}});
vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
const source=`struct FrameUniforms {ray:vec4f,source:vec4f,light:vec4f,phase:vec4f,}
@group(0) @binding(0) var<uniform> u:FrameUniforms;
fn proScreenUv()->vec2f{return u.ray.xy+u.phase.xy;}
fn proCameraRay()->vec3f{return u.ray.xyz;}
fn intersectGlobalReliefDistance()->f32{return u.source.x+u.source.y;}`;
const projection=createExactTerrainRootProjection(source,context.window.EngineWgslModuleSelector);
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function key(){return {source:{},sourceGeneration:1,shaderBank:{},view:{},width:2,height:1,viewport:[0,0,2,1],eye:0,
  uniforms:new Float32Array(16),sourceFrames:new Float32Array([100,200]),sourceKey:new Uint8Array([1,2]),rayKey:new Uint8Array([3,4]),samplePhase:new Uint8Array([0])};}
function copy(k){return {...k,viewport:k.viewport.slice(),uniforms:k.uniforms.slice(),sourceFrames:k.sourceFrames.slice(),
  sourceKey:k.sourceKey.slice(),rayKey:k.rayKey.slice(),samplePhase:k.samplePhase.slice()};}
const result=()=>({kind:'terrain-root',distances:new Float32Array([10,-1]),statuses:new Uint8Array([1,2]),overflow:0});
const owner=options=>createExactTerrainRootCache({projection,...options});
async function submitted(cache,k=key(),encoder={}){
  const ticket=cache.prepare(k,encoder),value=result();
  const settled=await cache.afterSubmit(ticket,encoder,{completion:value,validation:Promise.resolve(null),fence:Promise.resolve()});
  return {k,encoder,ticket,value,settled};
}

test('submitted completion and fence are both required, then publication is an explicit boundary',async()=>{
  const cache=owner(),k=key(),encoder={},ticket=cache.prepare(k,encoder),validation=deferred(),fence=deferred();
  const promise=cache.afterSubmit(ticket,encoder,{completion:result(),validation:validation.promise,fence:fence.promise});
  assert.equal(cache.acquire(k),null);assert.throws(()=>cache.publish(ticket),/fenced publication/);
  validation.resolve(null);await Promise.resolve();assert.equal(cache.acquire(k),null);
  fence.resolve();assert.equal((await promise).ready,true);assert.equal(cache.acquire(k),null);
  assert.equal(cache.publish(ticket),true);const snapshot=cache.acquire(k);
  assert.deepEqual(snapshot.sample(0),{status:'hit',distance:10});assert.deepEqual(snapshot.sample(1),{status:'miss',distance:-1});
  assert.ok(Object.isFrozen(snapshot)&&Object.isFrozen(snapshot.viewport)&&Object.isFrozen(snapshot.sample(0)));
  assert.throws(()=>snapshot.sample(2));assert.equal(cache.publish(ticket),false);
  assert.equal(cache.prepare(copy(k),{}).reuse,true);await cache.dispose();assert.throws(()=>snapshot.sample(0),/stale/);
});

test('keys and terrain arrays are copied; no final scene/color or approximate mesh payload is admitted',async()=>{
  const cache=owner(),k=key(),original=copy(k),encoder={},ticket=cache.prepare(k,encoder),value=result();
  k.sourceKey[0]++;k.sourceFrames[0]++;k.rayKey[0]++;k.uniforms[0]=3;
  const promise=cache.afterSubmit(ticket,encoder,{completion:value,validation:Promise.resolve(),fence:Promise.resolve()});
  value.distances[0]=999;value.statuses[0]=0;await promise;cache.publish(ticket);
  assert.equal(cache.acquire(k),null);assert.equal(cache.acquire(original).sample(0).distance,10);
  const second=owner(),k2=key(),e2={},t2=second.prepare(k2,e2);
  for(const bad of [{...result(),kind:'mesh-depth'},{...result(),color:new Float32Array(8)},{...result(),kind:'final-scene-hit'}])
    assert.throws(()=>second.afterSubmit(t2,e2,{completion:bad,validation:Promise.resolve(),fence:Promise.resolve()}),/terrain-root-only/);
  await cache.dispose();await second.dispose();
});

test('every independent exact identity/viewport/stereo/sample/source-frame change invalidates, Sun alone does not',async()=>{
  const cache=owner(),r=await submitted(cache);cache.publish(r.ticket);const original=cache.acquire(r.k);
  const sun=copy(r.k);sun.uniforms[8]=1;sun.uniforms[9]=123;assert.equal(cache.acquire(sun),original);
  const mutations=[k=>k.source={},k=>k.sourceGeneration++,k=>k.shaderBank={},k=>k.view={},k=>k.eye=1,
    k=>{k.width=3;k.viewport[0]=1;},k=>k.viewport[2]=1,k=>k.uniforms[0]=1,k=>k.uniforms[12]=1,
    k=>k.samplePhase[0]=1,k=>k.sourceKey[0]++,k=>k.rayKey[0]++,k=>k.sourceFrames[0]++];
  for(const change of mutations){const changed=copy(r.k);change(changed);assert.equal(cache.acquire(changed),null);}
  const changed=copy(r.k);changed.eye=1;cache.prepare(changed,{});assert.throws(()=>original.sample(0),/stale/);
  await cache.dispose();
});

test('signed zero is retained in physical F32 keys, generations are not rounded, NaN/shared/coercions reject',async()=>{
  const cache=owner(),k=key();k.sourceGeneration=2**24+1;const r=await submitted(cache,k);cache.publish(r.ticket);
  const wrong=copy(k);wrong.sourceGeneration=2**24;assert.equal(cache.acquire(wrong),null);
  const minusZero=copy(k);minusZero.uniforms[0]=-0;assert.equal(cache.acquire(minusZero),null);
  const minusFrame=copy(k);minusFrame.sourceFrames[0]=-0;assert.equal(cache.acquire(minusFrame),null);
  for(const change of [x=>x.uniforms[0]=NaN,x=>x.uniforms[8]=Infinity,x=>x.uniforms=Array.from(x.uniforms),
    x=>x.sourceFrames=new Float64Array([100,200]),x=>x.eye=-0,x=>x.viewport[0]=-.1,
    x=>x.uniforms=new Float32Array(new SharedArrayBuffer(64)),x=>x.sourceKey=new Uint8Array(new SharedArrayBuffer(2))]){
    const bad=copy(k);change(bad);assert.throws(()=>cache.acquire(bad));
  }
  assert.throws(()=>cache.prepare(wrong,{}),/must not rewind/);await cache.dispose();
});

test('pending, invalid and overflow settle but can never be published as a completed miss',async()=>{
  for(const edit of [v=>{v.statuses[0]=0;v.distances[0]=-1;},v=>{v.statuses[0]=3;v.distances[0]=-1;},v=>v.overflow=1]){
    const cache=owner(),k=key(),encoder={},ticket=cache.prepare(k,encoder),value=result();edit(value);
    const r=await cache.afterSubmit(ticket,encoder,{completion:value,validation:Promise.resolve(),fence:Promise.resolve()});
    assert.equal(r.ready,false);assert.equal(cache.publish(ticket),false);assert.equal(cache.acquire(k),null);await cache.dispose();
  }
  const cache=owner(),k=key(),encoder={},ticket=cache.prepare(k,encoder),value=result();value.statuses[1]=1;
  assert.throws(()=>cache.afterSubmit(ticket,encoder,{completion:value,validation:Promise.resolve(),fence:Promise.resolve()}),/sentinel/);
  await cache.dispose();
});

test('supersession/ABA/cancellation cannot publish old generations after their fences',async()=>{
  const cache=owner(),k=key(),e={},t=cache.prepare(k,e),fence=deferred();
  const work=cache.afterSubmit(t,e,{completion:result(),validation:Promise.resolve(),fence:fence.promise});
  const changed=copy(k);changed.samplePhase[0]++;
  const next=cache.prepare(changed,{});assert.ok(next.generation>t.generation);assert.equal(cache.publish(t),false);
  fence.resolve();assert.deepEqual(await work,{ready:false,stale:true});assert.equal(cache.acquire(k),null);
  assert.equal(cache.cancel(next),true);assert.equal(cache.cancel(next),false);assert.equal(cache.status().ownedBytes,0);
  const again=await submitted(cache,k);cache.publish(again.ticket);assert.ok(again.ticket.generation>t.generation);
  await cache.dispose();
});

test('wrong encoder, unknown tickets, early/failed validation and failed fences fail closed without skipping settlement',async()=>{
  const cache=owner(),k=key(),encoder={},ticket=cache.prepare(k,encoder);
  assert.equal(cache.prepare(copy(k),encoder),ticket);assert.throws(()=>cache.prepare(copy(k),{}),/original encoder/);
  assert.throws(()=>cache.afterSubmit(ticket,{},{}),/original submitted encoder/);assert.throws(()=>cache.publish({}),/known owner ticket/);
  const fence=deferred(),error=Error('GPU validation'),work=cache.afterSubmit(ticket,encoder,{completion:result(),validation:Promise.resolve(error),fence:fence.promise});
  let settled=false;work.catch(()=>{settled=true;});await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
  fence.resolve();await assert.rejects(work,AggregateError);assert.equal(cache.acquire(k),null);await cache.dispose();
  const second=owner(),k2=key(),e2={},t2=second.prepare(k2,e2);
  await assert.rejects(second.afterSubmit(t2,e2,{completion:result(),validation:Promise.resolve(),fence:Promise.reject(Error('fence'))}),AggregateError);
  assert.equal(second.publish(t2),false);await second.dispose();
});

test('dispose revokes synchronously, waits submitted fences, is idempotent, and frees all owned snapshots',async()=>{
  const cache=owner(),k=key(),encoder={},ticket=cache.prepare(k,encoder),fence=deferred();
  const work=cache.afterSubmit(ticket,encoder,{completion:result(),validation:Promise.resolve(),fence:fence.promise});
  const closing=cache.dispose();assert.equal(cache.dispose(),closing);assert.equal(cache.status().ownedBytes,0);
  assert.throws(()=>cache.acquire(k),/disposed/);assert.throws(()=>cache.prepare(k,encoder),/disposed/);
  let done=false;closing.then(()=>{done=true;});await new Promise(resolve=>setImmediate(resolve));assert.equal(done,false);
  fence.resolve();assert.equal((await work).stale,true);await closing;assert.equal(cache.status().waitingSubmissions,0);
});

test('bounded typed-byte budget and unsettled submission cap do not leak or alter current generation on admission failure',async()=>{
  assert.throws(()=>owner({maxBytes:0}));assert.throws(()=>owner({maxBytes:64*1024*1024+1}));
  const cache=owner({maxBytes:1024}),k=key();const bad=copy(k);bad.width=4096;bad.height=4096;bad.viewport=[0,0,4096,4096];
  assert.throws(()=>cache.prepare(bad,{}),/byte budget/);assert.equal(cache.status().generation,0);
  const waits=[];
  for(let i=0;i<4;i++){
    const changed=copy(k);changed.samplePhase[0]=i;const e={},t=cache.prepare(changed,e),fence=deferred();
    waits.push({fence,work:cache.afterSubmit(t,e,{completion:result(),validation:Promise.resolve(),fence:fence.promise})});
  }
  const generation=cache.status().generation,next=copy(k);next.samplePhase[0]=4;
  assert.throws(()=>cache.prepare(next,{}),/unsettled submissions/);assert.equal(cache.status().generation,generation);
  assert.ok(cache.status().reservedBytes<=1024);waits.forEach(x=>x.fence.resolve());await Promise.all(waits.map(x=>x.work));await cache.dispose();
  assert.equal(cache.status().ownedBytes,0);
});

test('projection is explicitly reused, selected bits cannot be forged and all qualification flags stay false',async()=>{
  let calls=0;const cache=owner({projection:{...projection,pack(u){calls++;return projection.pack(u);}}});
  const k=key(),r=await submitted(cache,k);cache.publish(r.ticket);const snapshot=cache.acquire(k);assert.ok(calls>=2);
  for(const key of ['gpuCompletionProven','sourceAuthenticityProven','currentGenerationProven','firstRootCertified','runtimeAdmitted']){
    assert.equal(cache[key],false);assert.equal(snapshot[key],false);
  }
  const wrong=owner({projection:{...projection,pack(){return new Uint32Array(projection.words.length).fill(7);}}});
  assert.throws(()=>wrong.prepare(key(),{}),/preserve exact/);await wrong.dispose();await cache.dispose();
});
