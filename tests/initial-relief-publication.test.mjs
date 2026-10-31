import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createInitialReliefPublication} from '../engine/terrain/initial-relief-publication.mjs';

const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
test('ordinary loopback opt-in never compiles overview first for already loaded detailed packets',()=>{
  const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
  const expression=app.match(/reliefSourceCapability: ([\s\S]*?),\s*proPrimarySkyMiss:/)[1];
  const select=new Function('precisionQA','planetReliefPolicy','globalReliefPayload','location',`return (${expression});`);
  const location={hostname:'localhost',search:'?framePerf=1&reliefSourceCohorts=1'};
  const packet=new Float32Array(16);packet[0]=1;
  assert.equal(select(false,{global:true},null,location),'overview-v1');
  assert.equal(select(false,{global:true},{packet},location),'overview-v1');
  for(const field of [9,15]) {
    packet[field]=16; assert.equal(select(false,{global:true},{packet},location),'full');packet[field]=0;
  }
  assert.equal(select(false,{global:true},null,{...location,hostname:'airengine.tech'}),'full');
  assert.equal(select(false,{global:true},null,{...location,search:'?reliefSourceCohorts=1'}),'full');
  assert.equal(select(true,{global:true},null,location),'full');
  assert.equal(select(false,{global:false},null,location),'full');
});
function harness(prepare) {
  const events=[], errors=[];
  const tx={commit(){events.push('commit');},rollback(){events.push('rollback');},dispose(){events.push('dispose');}};
  const owner=createInitialReliefPublication({prepare:prepare ?? (()=>tx),
    onPublished(value){events.push(value);},onError(error){errors.push(error);}});
  const payload={packet:new Float32Array([1]),source:'test'};
  return {owner,events,errors,tx,payload};
}
test('loader stages only; sync preparation and publication happen at the frame boundary once', async()=>{
  const h=harness(); h.owner.stage(h.payload); assert.deepEqual(h.events,[]);
  assert.equal(h.owner.publish(),true);
  assert.deepEqual(h.events,['commit','dispose',h.payload]);
  assert.equal(h.owner.publish(),false); await h.owner.whenIdle();
});
test('compiler completion does not publish, and growing demand waits for another ready frame', async()=>{
  const job=deferred(); const h=harness(()=>job.promise); let ready=false;
  h.tx.isReady=()=>ready; h.owner.stage(h.payload);
  assert.equal(h.owner.publish(),false); job.resolve(h.tx); await h.owner.whenIdle();
  assert.deepEqual(h.events,[]); assert.equal(h.owner.publish(),false);
  ready=true; assert.equal(h.owner.publish(),true); assert.equal(h.owner.status(),'published');
});
test('menu closure drains a late transaction without committing or notifying',async()=>{
  const job=deferred(); const h=harness(()=>job.promise); h.owner.stage(h.payload); h.owner.publish();
  h.owner.dispose(); job.resolve(h.tx); await h.owner.whenIdle();
  assert.deepEqual(h.events,['dispose']); assert.equal(h.owner.publish(),false);
  assert.equal(h.owner.stage(h.payload),false);
});
test('prepared menu closure retires exactly once',async()=>{
  const job=deferred(); const h=harness(()=>job.promise); h.owner.stage(h.payload); h.owner.publish();
  job.resolve(h.tx); await h.owner.whenIdle(); h.owner.dispose(); h.owner.dispose();
  await h.owner.whenIdle(); assert.deepEqual(h.events,['dispose']);
});
test('reentrant closure during readiness cannot commit a retired transaction',async()=>{
  const h=harness(); h.tx.isReady=()=>{h.owner.dispose();return true;};
  h.owner.stage(h.payload); assert.equal(h.owner.publish(),false);
  await h.owner.whenIdle(); assert.deepEqual(h.events,['dispose']);
});
test('falsey compilation failure is explicit and never automatically retried',async()=>{
  let calls=0; const h=harness(()=>{calls++;return Promise.reject(null);});
  h.owner.stage(h.payload); h.owner.publish(); await h.owner.whenIdle();
  assert.deepEqual(h.errors,[null]); assert.equal(h.owner.status(),'error');
  assert.equal(h.owner.publish(),false); assert.equal(calls,1);
});
test('failed commit rolls back and disposes before reporting; bad cleanup is observable',async()=>{
  const h=harness(); const failure=Error('commit'); h.tx.commit=()=>{throw failure;};
  h.tx.dispose=()=>Promise.reject(Error('cleanup'));
  h.owner.stage(h.payload); assert.equal(h.owner.publish(),false);
  assert.deepEqual(h.events,['rollback']); assert.deepEqual(h.errors,[failure]);
  await assert.rejects(h.owner.whenIdle(),/Initial relief cleanup/);
});
test('post-publication notification failure never rolls back a committed GPU cohort',async()=>{
  const events=[]; const owner=createInitialReliefPublication({prepare:()=>({
    commit(){events.push('commit');},rollback(){events.push('rollback');},dispose(){}}),
    onPublished(){throw Error('notification');},onError(error){events.push(error.message);}});
  owner.stage({packet:[]}); assert.equal(owner.publish(),true);
  assert.deepEqual(events,['commit','notification']); assert.equal(owner.status(),'published');
  await owner.whenIdle();
});
