import test from 'node:test';
import assert from 'node:assert/strict';
import {createSolarHistorySession} from '../engine/render/solar-history-session.mjs';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
const spec=(more={})=>({eligible:true,width:20,height:12,sourceKey:'bank-a',...more});
function fixture(){
  const prepares=[],releases=[],errors=[];let ready=true;
  const rhi={getCoreCompilationStatus:()=>({state:ready?'ready':'preparing'}),
    createAtmosphereSolarHistoryPass(options){const d=deferred();prepares.push({options,...d});return d.promise;},
    releaseAtmosphereSolarHistoryPass(owner){const d=deferred();releases.push({owner,...d});return d.promise;}};
  return {session:createSolarHistorySession({rhi,onError:e=>errors.push(e)}),prepares,releases,errors,setReady:v=>{ready=v;}};
}
const owner=()=>({current:true,isSourceCurrent(){return this.current;}});

test('Sun must remain exact F32-stable before preparing; movement returns immediately to canonical',async()=>{
 const f=fixture();
 for(let i=0;i<120;i++)f.session.update(spec({sunDirection:{x:i*.000001,y:1,z:0}}));
 await flush();assert.equal(f.prepares.length,0);assert.equal(f.session.status().sunStableFrames,1);
 for(let i=0;i<11;i++)f.session.update(spec({sunDirection:{x:1,y:0,z:0}}));
 await flush();assert.equal(f.prepares.length,0);
 f.session.update(spec({sunDirection:{x:1,y:0,z:0}}));await flush();assert.equal(f.prepares.length,1);
 f.prepares[0].resolve(owner());await flush();assert.equal(f.session.status().ready,true);
 f.session.update(spec({sunDirection:{x:.999,y:0,z:0}}));assert.deepEqual(f.session.viewOptions(),{});
 await flush();assert.equal(f.releases.length,1);f.releases[0].resolve();await flush();await f.session.close();
});

test('ready core prepares exact options; only prepared eligible views receive private stable key',async()=>{
  const f=fixture();f.setReady(false);f.session.update(spec());await flush();assert.equal(f.prepares.length,0);
  f.setReady(true);f.session.update(spec());await flush();
  assert.deepEqual(f.prepares[0].options,{width:20,height:12,trackSceneContent:true,manageSubmission:true,projectUniforms:true});
  assert.deepEqual(f.session.viewOptions({primarySurfaces:[]}),{primarySurfaces:[]});
  const o=owner();f.prepares[0].resolve(o);await flush();
  const a=f.session.viewOptions(),b=f.session.viewOptions();assert.equal(a.atmosphereSolarHistory.owner,o);
  assert.deepEqual(a.atmosphereSolarHistory.fingerprint,b.atmosphereSolarHistory.fingerprint);
  a.atmosphereSolarHistory.fingerprint[0]=99;assert.equal(f.session.viewOptions().atmosphereSolarHistory.fingerprint[0],1);
  f.session.update({eligible:false});assert.deepEqual(f.session.viewOptions(),{});await flush();
  f.releases[0].resolve();await flush();await f.session.close();
});

test('superseded prepare retires before newest coalesced resize/source prepare',async()=>{
  const f=fixture();f.session.update(spec());await flush();
  f.session.update(spec({width:30}));f.session.update(spec({width:40,sourceKey:'bank-b'}));
  const old=owner();f.prepares[0].resolve(old);await flush();assert.equal(f.prepares.length,1);
  assert.equal(f.releases[0].owner,old);assert.deepEqual(f.session.viewOptions(),{});
  f.releases[0].resolve();await flush();assert.equal(f.prepares.length,2);assert.equal(f.prepares[1].options.width,40);
  f.prepares[1].resolve(owner());await flush();const close=f.session.close();await flush();f.releases[1].resolve();await close;
});

test('ineligible during preparation prevents publication and closes late owner',async()=>{
  const f=fixture();f.session.update(spec());await flush();f.session.update({eligible:false});
  f.prepares[0].resolve(owner());await flush();assert.deepEqual(f.session.viewOptions(),{});
  f.releases[0].resolve();await flush();assert.equal(f.prepares.length,1);await f.session.close();
});

test('source guard removes active reference and serializes replacement',async()=>{
  const f=fixture(),old=owner();f.session.update(spec());await flush();f.prepares[0].resolve(old);await flush();
  old.current=false;assert.deepEqual(f.session.viewOptions(),{});f.session.update(spec({sourceKey:'bank-b'}));await flush();
  assert.equal(f.releases[0].owner,old);assert.equal(f.prepares.length,1);
  f.releases[0].resolve();await flush();f.prepares[1].resolve(owner());await flush();
  const close=f.session.close();await flush();f.releases[1].resolve();await close;
});

test('prepare failure is reported once; same spec and eligibility toggles do not retry',async()=>{
  const f=fixture();f.session.update(spec());await flush();const error=Error('compile');f.prepares[0].reject(error);await flush();
  for(let i=0;i<3;i++){f.session.update({eligible:false});await flush();f.session.update(spec());await flush();}
  assert.equal(f.prepares.length,1);assert.deepEqual(f.errors,[error]);assert.equal(f.session.status().ready,false);
  f.session.update(spec({height:14}));await flush();assert.equal(f.prepares.length,2);
  f.prepares[1].resolve(owner());await flush();const close=f.session.close();await flush();f.releases[0].resolve();await close;
});

test('close awaits late preparation and retirement, is idempotent and forbids updates',async()=>{
  const f=fixture();f.session.update(spec());await flush();const closing=f.session.close();assert.equal(f.session.close(),closing);
  assert.throws(()=>f.session.update(spec()),/closed/);assert.deepEqual(f.session.viewOptions(),{});
  f.prepares[0].resolve(owner());await flush();assert.equal(f.releases.length,1);
  let done=false;closing.then(()=>{done=true;});await flush();assert.equal(done,false);
  f.releases[0].resolve();await closing;assert.equal(f.session.status().state,'closed');
});

test('stale prepared owner never publishes and failed retirement blocks subsequent prepare',async()=>{
  const f=fixture(),o=owner();o.current=false;f.session.update(spec());await flush();f.prepares[0].resolve(o);await flush();
  assert.equal(f.session.status().state,'failed');assert.deepEqual(f.session.viewOptions(),{});
  f.session.update(spec({width:30}));await flush();assert.equal(f.releases.length,1);
  f.releases[0].reject(Error('retire'));await flush();assert.equal(f.prepares.length,1);
  const closing=f.session.close();await flush();assert.equal(f.releases.length,2);f.releases[1].resolve();await closing;
});

test('failure after a resize coalesces during retirement blocks the actual attempted spec',async()=>{
  const f=fixture();f.session.update(spec());await flush();f.prepares[0].resolve(owner());await flush();
  f.session.update(spec({width:30}));await flush();
  f.session.update(spec({width:40}));f.releases[0].resolve();await flush();
  assert.equal(f.prepares[1].options.width,40);f.prepares[1].reject(Error('new compile'));await flush();
  f.session.update(spec({width:40}));await flush();assert.equal(f.prepares.length,2);
  await f.session.close();
});
