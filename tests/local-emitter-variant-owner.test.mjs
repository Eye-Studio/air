import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalEmitterVariantOwner as create} from '../rhi/local-emitter-variant-owner.mjs';
const off={headlamp:false,lineLights:false},on={headlamp:true,lineLights:true};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
  const calls=[];
  const owner=create({prepare(bank,pass,policy,{signal}){
    return new Promise((resolve,reject)=>calls.push({bank,pass,policy,signal,resolve,reject}));
  }});
  const frame=(bank,policy=off,requiredPasses=['direct'])=>owner.beginFrame({realFrame:true,bank,policy,requiredPasses});
  return {owner,calls,frame,ready:async()=>{await tick();for(const c of calls)c.resolve({pass:c.pass,bank:c.bank});await tick();}};
}

test('atomic real-frame publication, generated frames and immutable snapshots',async()=>{
  const f=fixture(),bank={};let s=f.frame(bank,on,['specular','direct']);
  assert.equal(s.usable,false);await tick();
  f.calls[0].resolve({id:1});await tick();assert.equal(f.frame(bank,on,['direct','specular']).usable,false);
  f.calls[1].resolve({id:2});await tick();
  assert.equal(f.owner.getSnapshot().usable,false,'async completion never publishes');
  assert.equal(f.owner.beginFrame({realFrame:false}),f.owner.getSnapshot());
  s=f.frame(bank,on,['direct','specular']);assert.equal(s.usable,true);assert.equal(s.changed,true);
  assert.deepEqual(s.effectivePolicy,on);assert.ok(Object.isFrozen(s.pipelines));assert.ok(Object.isFrozen(s.effectivePolicy));
  assert.equal(f.owner.beginFrame({realFrame:false,bank:{},policy:off}),s);
  assert.equal(f.frame(bank,on,['specular','direct']).changed,false);
  await f.owner.dispose();
});

test('OFF immediately withholds uniforms, toggles reuse cache and newest request wins',async()=>{
  const f=fixture(),bank={};f.frame(bank,on);await f.ready();f.frame(bank,on);
  let s=f.frame(bank,off);assert.equal(s.usable,true);assert.deepEqual(s.effectivePolicy,off);assert.deepEqual(s.pipelinePolicy,on);
  assert.equal(s.effectiveChanged,true);assert.equal(s.requiresHistoryReset,true);
  await tick();const pending=f.calls[1];
  s=f.frame(bank,on);assert.deepEqual(s.effectivePolicy,on);assert.equal(s.changed,false);
  pending.resolve({off:true});await tick();assert.deepEqual(f.frame(bank,on).pipelinePolicy,on);
  s=f.frame(bank,off);assert.equal(s.changed,true);assert.deepEqual(s.pipelinePolicy,off);
  assert.equal(f.calls.length,2);await f.owner.dispose();
});

test('bank and newly required stages block completeness and do not publish stale jobs',async()=>{
  const f=fixture(),a={},b={};f.frame(a);await f.ready();f.frame(a);
  f.frame(a,on);await tick();const stale=f.calls[1];
  let s=f.frame(b,on,['direct']);assert.equal(s.usable,false);await tick();
  f.calls[2].resolve({b:true});await tick();
  s=f.frame(b,on,['direct','glass']);assert.equal(s.usable,false);await tick();
  stale.resolve({a:true});await tick();assert.equal(f.owner.getSnapshot().bank,a);
  f.calls[3].resolve({glass:true});await tick();s=f.frame(b,on,['direct','glass']);
  assert.equal(s.bank,b);assert.equal(s.usable,true);assert.equal(s.pipelines.length,2);
  await f.owner.dispose();
});

test('partial errors explicit, no automatic retry, active variant remains safe',async()=>{
  const f=fixture(),bank={};f.frame(bank);await f.ready();f.frame(bank);
  f.frame(bank,on,['direct','specular']);await tick();
  f.calls[1].resolve({direct:true});f.calls[2].reject(Error('driver failed'));await tick();
  const s=f.frame(bank,on,['direct','specular']);assert.equal(s.usable,false);assert.deepEqual(s.effectivePolicy,off);
  assert.equal(f.owner.getStatus().state,'error');assert.equal(f.owner.getStatus().error[0].passId,'specular');
  f.frame(bank,on,['direct','specular']);await tick();assert.equal(f.calls.length,3);
  await f.owner.dispose();
});

test('dispose aborts publication, drains jobs and never destroys borrowed handles',async()=>{
  const f=fixture(),bank={};f.frame(bank);await tick();let destroyed=0,done=false;
  const p=f.owner.abort();assert.equal(f.calls[0].signal.aborted,true);p.then(()=>done=true);
  await tick();assert.equal(done,false);assert.throws(()=>f.frame(bank));
  f.calls[0].resolve({destroy(){destroyed++;}});await p;
  assert.equal(f.owner.getSnapshot(),null);assert.equal(f.owner.getStatus().state,'disposed');assert.equal(destroyed,0);
  assert.equal(f.owner.dispose(),p);
});

test('strict admission and caller mutation cannot change captured demand',async()=>{
  const f=fixture(),bank={},p={...on},passes=['direct'];f.frame(bank,p,passes);p.headlamp=false;passes.push('glass');
  await tick();assert.deepEqual(f.calls[0].policy,on);assert.ok(Object.isFrozen(f.calls[0].policy));
  for(const args of [{realFrame:1},{realFrame:true,bank,requiredPasses:[],policy:off},
    {realFrame:true,bank,requiredPasses:['direct','direct'],policy:off},
    {realFrame:true,bank,requiredPasses:['direct'],policy:{headlamp:1,lineLights:false}}])assert.throws(()=>f.owner.beginFrame(args));
  f.calls[0].resolve({});await f.owner.dispose();
});

test('ready OFF fallback keeps new leaves usable without replacing pending ON demand',async()=>{
  const f=fixture(),bank={};f.frame(bank,on);await f.ready();f.frame(bank,on);
  const fallback=[{passId:'direct',pipeline:{off:1}},{passId:'glass',pipeline:{off:2}}];
  const s=f.owner.beginFrame({realFrame:true,bank,policy:on,requiredPasses:['direct','glass'],fallbackPipelines:fallback});
  assert.equal(s.usable,true);assert.deepEqual(s.effectivePolicy,off);assert.equal(s.requiresHistoryReset,true);
  assert.deepEqual(f.owner.getStatus().requested,on);assert.equal(f.owner.getStatus().state,'preparing');
  await f.ready();assert.equal(f.owner.getSnapshot(),s);
  assert.deepEqual(f.frame(bank,on,['direct','glass']).effectivePolicy,on);await f.owner.dispose();
});
