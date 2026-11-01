import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
const signature='async preparePlanetReliefScene(packet, scene, { signal: preparationSignal } = {}) {';
const begin=source.indexOf(signature),open=begin+signature.length-1;
assert.ok(begin>=0);let end=open+1,depth=1;
while(depth&&end<source.length){if(source[end]==='{')depth++;if(source[end]==='}')depth--;end++;}
assert.equal(depth,0);
const method=source.slice(begin,end);
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};}
async function flush(){for(let i=0;i<12;i++)await Promise.resolve();}
function setup(){
 const calls=[],transactions=[];
 const context={planetMeshAggregate:true,planetBindingTransaction:null,disposed:false,encoder:null,
  uniformBuffers:[{eye:0},{eye:1},{eye:2}],proSceneBindGroups:[{old:true}],outwardPacketQualification:{old:true},
  mutableRigidResources(){if(context.disposed||context.encoder)throw Error('renderer not idle');},
  qualifyOutwardPacket:packet=>({packet}),publishOutwardQualification:value=>{context.outwardPacketQualification=value;},
  proPipelines:{reliefSourceCapability:'full',createSceneBindGroup:(uniform,relief,terrain)=>({uniform,relief,terrain}),markReliefPublication(){calls.push('mark');}},
  sceneBuffers:{prepareGlobalRelief(packet,options){
   calls.push('prepare');const tx={buffer:{relief:transactions.length},terrainBuffer:{terrain:transactions.length},packet,options,
    commit(){calls.push('commit');},rollback(){calls.push('rollback');},dispose(){calls.push('dispose');return Promise.resolve();}};
   transactions.push(tx);return tx;
  }},
 };
 vm.runInNewContext('this.api=({'+method+'});',context);
 return {context,calls,transactions};
}

test('real cohort RHI publishes all three relief/terrain groups together and restores exact prior cohort',async()=>{
 const g=setup(),c=g.context,groups=c.proSceneBindGroups,qualification=c.outwardPacketQualification;
 const packet={},scene={},tx=await c.api.preparePlanetReliefScene(packet,scene);
 const low=g.transactions[0];assert.equal(low.packet,packet);assert.equal(low.options.planetMeshScene,scene);assert.equal(low.options.viewSlots,3);
 assert.equal(c.proSceneBindGroups,groups);tx.commit();
 for(let i=0;i<3;i++){assert.equal(c.proSceneBindGroups[i].uniform,c.uniformBuffers[i]);assert.equal(c.proSceneBindGroups[i].relief,low.buffer);assert.equal(c.proSceneBindGroups[i].terrain,low.terrainBuffer);}
 assert.equal(c.outwardPacketQualification.packet,packet);tx.commit();assert.equal(g.calls.filter(v=>v==='commit').length,1);
 tx.rollback();assert.equal(c.proSceneBindGroups,groups);assert.equal(c.outwardPacketQualification,qualification);
 await tx.dispose();assert.equal(c.planetBindingTransaction,null);assert.throws(()=>tx.commit(),/closed/);
});

test('capability, idle and pre-abort reject before allocation; late abort prevents publication but not cleanup',async()=>{
 const g=setup(),c=g.context,controller=new AbortController();controller.abort();
 await assert.rejects(c.api.preparePlanetReliefScene({},{},{signal:controller.signal}),e=>e.name==='AbortError');
 c.planetMeshAggregate=false;await assert.rejects(c.api.preparePlanetReliefScene({},{}),/capability/);
 c.planetMeshAggregate=true;c.proPipelines.reliefSourceCapability='single-point-v3';await assert.rejects(c.api.preparePlanetReliefScene({},{}),/capability/);
 c.proPipelines.reliefSourceCapability='full';c.encoder={};await assert.rejects(c.api.preparePlanetReliefScene({},{}),/idle/);assert.equal(g.transactions.length,0);
 c.encoder=null;const late=new AbortController(),groups=c.proSceneBindGroups;
 const tx=await c.api.preparePlanetReliefScene({},{},{signal:late.signal});late.abort();
 assert.throws(()=>tx.commit(),e=>e.name==='AbortError');assert.equal(c.proSceneBindGroups,groups);await tx.dispose();
});

test('post-commit publication failure rolls back both resources, groups and qualification',async()=>{
 const g=setup(),c=g.context,groups=c.proSceneBindGroups,qualification=c.outwardPacketQualification;
 c.proPipelines.markReliefPublication=()=>{throw Error('injected publication failure');};
 const tx=await c.api.preparePlanetReliefScene({},{});assert.throws(()=>tx.commit(),/publication failure/);
 assert.deepEqual(g.calls,['prepare','commit','rollback']);assert.equal(c.proSceneBindGroups,groups);assert.equal(c.outwardPacketQualification,qualification);
 await tx.dispose();
});

test('prior retirement is drained before allocation and asynchronous boundaries recheck abort/idle',async()=>{
 for(const invalidate of ['abort','idle','none']){
  const g=setup(),c=g.context,gate=deferred(),controller=new AbortController();
  c.planetBindingTransaction={dispose:()=>gate.promise};
  const pending=c.api.preparePlanetReliefScene({},{},{signal:controller.signal});await flush();assert.equal(g.transactions.length,0);
  if(invalidate==='abort')controller.abort();if(invalidate==='idle')c.encoder={};
  gate.resolve();
  if(invalidate==='none'){const tx=await pending;assert.equal(g.transactions.length,1);await tx.dispose();}
  else {await assert.rejects(pending);assert.equal(g.transactions.length,0);}
 }
});

test('failed binding cleanup stays reachable across a rejected fence and the next cohort retries it',async()=>{
 const g=setup(),c=g.context,prepare=c.sceneBuffers.prepareGlobalRelief;
 let failures=1,retired=0;
 c.sceneBuffers.prepareGlobalRelief=(...args)=>{const tx=prepare(...args);tx.dispose=()=>{retired++;if(failures>0){failures--;return Promise.reject(Error('fence failed'));}return Promise.resolve();};return tx;};
 const bind=c.proPipelines.createSceneBindGroup;c.proPipelines.createSceneBindGroup=()=>{throw Error('bind failed');};
 await assert.rejects(c.api.preparePlanetReliefScene({},{}),e=>e.name==='AggregateError'&&e.errors.length===2);
 assert.ok(c.planetBindingTransaction);assert.equal(retired,1);
 c.proPipelines.createSceneBindGroup=bind;
 const tx=await c.api.preparePlanetReliefScene({},{});assert.equal(retired,2);assert.equal(g.transactions.length,2);await tx.dispose();
});
