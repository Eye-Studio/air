import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlanetMeshSceneResidency} from '../engine/terrain/planet-mesh-scene-residency.mjs';
import {createPlanetReliefCohorts} from '../engine/terrain/planet-relief-cohorts.mjs';
const radius=6371000;
const source=()=>({packet:new Float32Array(16),relief:{sampleHeight:()=>0}});
const input=source=>({source,radius,cells:2,maxLeaves:32});
const scene=input=>({radius:input.radius,generation:input.generation,frame(){}});
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};}
async function flush(){for(let i=0;i<32;i++)await Promise.resolve();}
function setup(overrides={}){
 const calls={invalidations:0,snapshots:[],cooks:[],gpu:[],commits:0,rollbacks:0,disposals:0};let world=null;
 const snapshot=(source,options)=>{calls.snapshots.push({source,options});return {captured:source};};
 const cook=(input,options)=>{calls.cooks.push({input,options});return overrides.cook?.(input,options)??scene(input);};
 const residency=createPlanetMeshSceneResidency({snapshot,cook,invalidate(){calls.invalidations++;},
  prepareGpu:()=>({commit(){},rollback(){},dispose(){}})});
 const cohorts=createPlanetReliefCohorts({residency,snapshot,cook,prepareGpu(packet,mesh,options){
  calls.gpu.push({packet,mesh,options});const previous=world;
  return {commit(){world={packet,mesh};calls.commits++;if(overrides.failCommit)throw Error('injected commit');},
   rollback(){world=previous;calls.rollbacks++;},dispose(){calls.disposals++;return overrides.retire?.();}};
 }});
 return {calls,residency,cohorts,world:()=>world};
}
async function active(g,s){g.residency.request(input(s));await g.residency.whenIdle();g.residency.publish();await g.residency.whenIdle();assert.equal(g.residency.publish(),true);await g.residency.whenIdle();}
async function ready(tx){assert.equal(tx.isReady(),false);await flush();assert.equal(tx.isReady(),false);await flush();assert.equal(tx.isReady(),true);}

test('pending source uses one lease, GPU preparation only on publication poll, and exact adoption prevents immediate invalidation',async()=>{
 const g=setup(),a=source(),b=source();await active(g,a);const old=g.residency.getStatus().activeGeneration,n=g.calls.invalidations;
 const tx=g.cohorts.prepare(b.packet,input(b));assert.equal(tx.isReady(),false);await flush();
 assert.equal(g.residency.getStatus().activeGeneration,old);assert.equal(g.calls.gpu.length,0,'CPU completion must not allocate GPU');
 assert.equal(g.residency.request({...input(a),cells:4}),false,'LOD demand is suspended');
 assert.equal(tx.isReady(),false);await flush();assert.equal(tx.isReady(),true);assert.equal(g.calls.commits,0);
 tx.commit();assert.equal(g.world().packet,b.packet);assert.equal(g.calls.invalidations,n);
 const generation=g.residency.getStatus().activeGeneration;assert.match(generation,/planet-source-/);
 await tx.dispose();assert.equal(g.residency.request(input(b)),false,'identical accepted source and LOD already adopted');
 g.residency.request({...input(b),cells:4});await g.residency.whenIdle();assert.equal(g.calls.invalidations,n);
 assert.equal(g.calls.snapshots.length,2,'initial and new source only, not another LOD snapshot');
 assert.equal(g.calls.cooks.at(-1).input.source,g.calls.cooks[1].input.source,'reuse transferred worker source identity');
 await g.cohorts.dispose();await g.residency.dispose();
});

test('competing source publishers wait for the real retirement before acquiring the shared worker',async()=>{
 const gate=deferred(),g=setup({retire:()=>gate.promise}),a=source(),b=source();
 const first=g.cohorts.prepare(a.packet,input(a)),second=g.cohorts.prepare(b.packet,input(b));await ready(first);first.commit();
 assert.equal(second.isReady(),false);const disposed=first.dispose();await flush();assert.equal(second.isReady(),false);assert.equal(g.calls.cooks.length,1);
 gate.resolve();await disposed;await ready(second);second.commit();await second.dispose();await g.cohorts.dispose();await g.residency.dispose();
});

test('cancellation drains an uncooperative cook and never prepares or publishes its GPU result',async()=>{
 const gate=deferred(),g=setup({cook:()=>gate.promise}),s=source(),controller=new AbortController();
 const tx=g.cohorts.prepare(s.packet,{...input(s),signal:controller.signal});tx.isReady();await flush();
 controller.abort();const done=tx.dispose();let settled=false;done.then(()=>settled=true);await flush();assert.equal(settled,false);
 const request=g.calls.cooks[0].input;assert.equal(g.calls.cooks[0].options.signal.aborted,true);
 gate.resolve(scene(request));await done;assert.equal(g.calls.gpu.length,0);assert.equal(g.calls.commits,0);
 await g.cohorts.dispose();await g.residency.dispose();
});

test('commit failure and later caller rollback restore both GPU and residency identity',async()=>{
 for(const failCommit of [false,true]){
  const g=setup({failCommit}),a=source(),b=source();await active(g,a);const old=g.residency.getStatus().activeGeneration;
  const tx=g.cohorts.prepare(b.packet,input(b));await ready(tx);
  if(failCommit)assert.throws(()=>tx.commit(),/injected commit/);else{tx.commit();tx.rollback();}
  assert.equal(g.residency.getStatus().activeGeneration,old);assert.equal(g.world(),null);assert.equal(g.calls.rollbacks,1);
  await tx.dispose();assert.equal(g.residency.request(input(a)),false);await g.cohorts.dispose();await g.residency.dispose();
 }
});

test('failed GPU retirement retains source lease and is retryable rather than permitting overlapping LOD allocation',async()=>{
 let attempts=0;const g=setup({retire(){if(++attempts===1)return Promise.reject(Error('fence failed'));}}),s=source();
 const tx=g.cohorts.prepare(s.packet,input(s));await ready(tx);tx.commit();
 await assert.rejects(tx.dispose(),/fence failed/);assert.equal(g.residency.getStatus().state,'source-preparing');
 await tx.dispose();assert.equal(g.residency.getStatus().state,'active');assert.equal(g.cohorts.getStatus().pending,0);
 await g.cohorts.dispose();await g.residency.dispose();
});

test('source identity, malformed scene, source lease shutdown and closed ports reject without publication',async()=>{
 assert.throws(()=>createPlanetReliefCohorts(),/ports/);
 const g=setup(),s=source();assert.throws(()=>g.cohorts.prepare(new Float32Array(16),input(s)),/source/);
 const controller=new AbortController();controller.abort();assert.throws(()=>g.cohorts.prepare(s.packet,{...input(s),signal:controller.signal}),e=>e.name==='AbortError');
 const tx=g.cohorts.prepare(s.packet,input(s));tx.isReady();await flush();await g.residency.dispose();
 assert.throws(()=>tx.isReady());await tx.dispose();assert.equal(g.calls.commits,0);await g.cohorts.dispose();
 assert.throws(()=>g.cohorts.prepare(s.packet,input(s)),/closed/);
 const bad=setup({cook:()=>({radius,generation:'bad'})}),b=source(),invalid=bad.cohorts.prepare(b.packet,input(b));
 invalid.isReady();await flush();assert.throws(()=>invalid.isReady(),/identity|adoption/);await invalid.dispose();await bad.cohorts.dispose();await bad.residency.dispose();
});
