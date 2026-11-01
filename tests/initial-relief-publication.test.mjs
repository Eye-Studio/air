import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createInitialReliefPublication} from '../engine/terrain/initial-relief-publication.mjs';
import {chooseReliefSourcePolicy} from '../env/browser/relief-source-policy.mjs';

const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
test('ordinary and fixed planet-shadows loopback opt-ins select the validated initial packet schema',()=>{
  const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
  assert.match(app,/window\.EngineReliefSourcePolicy\.choose\(/);
  assert.match(app,/reliefSourceCapability: planetMeshRequested \? 'full' : initialReliefSourcePolicy\.capability/);
  assert.match(app,/reliefSourcePolicy: planetMeshRequested \? 'legacy' : initialReliefSourcePolicy\.mode/);
  const select=(precisionQA,policy,payload,location)=>chooseReliefSourcePolicy({
    precisionQA,globalRelief:policy.global,packet:payload?.packet,location}).capability;
  const location={hostname:'localhost',search:'?framePerf=1&reliefSourceCohorts=1'};
  const packet=new Float32Array(24);packet.set([1,1,4,2,-5,10,1,0,0]);
  assert.equal(select(false,{global:true},null,location),'overview-v1');
  assert.equal(select(false,{global:true},{packet},location),'overview-v1');
  for(const field of [9,15]) {
    packet[field]=16; assert.equal(select(false,{global:true},{packet},location),'full');packet[field]=0;
  }
  assert.equal(select(false,{global:true},null,{...location,hostname:'airengine.tech'}),'full');
  assert.equal(select(false,{global:true},null,{...location,search:'?reliefSourceCohorts=1'}),'full');
  assert.equal(select(true,{global:true},null,location),'full');
  assert.equal(select(false,{global:false},null,location),'full');
  const detailed=new Float32Array(73),d=24;detailed.set([3,1,4,2,-5,10,2,1,2]);detailed[15]=d;
  detailed[d]=1;detailed[d+2]=d+40;detailed[d+3]=2;detailed[d+11]=3;detailed[d+15]=3;detailed[d+32]=1;detailed[d+33]=3855;detailed[d+36]=100;
  assert.equal(select(false,{global:true},{packet:detailed},location),'single-point-v3');
  const pairLocation={...location,search:location.search+'&reliefPointPair=1'};
  assert.equal(select(false,{global:true},{packet:detailed},pairLocation),'point-pair-v3-v4');
  assert.equal(select(false,{global:true},null,pairLocation),'overview-v1');
  assert.equal(select(false,{global:true},{packet:detailed},{...pairLocation,hostname:'airengine.tech'}),'full');
  const fixed={...location,search:location.search+'&qa=planet-shadows'};
  for(const hostname of ['localhost','127.0.0.1','[::1]']) {
    const local={...fixed,hostname};
    assert.equal(select(true,{global:true},{packet:detailed},local),'single-point-v3');
    assert.equal(select(true,{global:true},{packet},local),'overview-v1');
  }
  for(const qa of ['planet-space','orbit-near','lab-front','planet-shadows-other','']) {
    assert.equal(select(true,{global:true},{packet:detailed},{...location,search:location.search+'&qa='+qa}),'full');
  }
  for(const excluded of [
    {...fixed,hostname:'airengine.tech'},
    {...fixed,search:'?qa=planet-shadows&reliefSourceCohorts=1'},
    {...fixed,search:'?qa=planet-shadows&framePerf=1'},
    {...fixed,search:'?qa=planet-shadows&framePerf=0&reliefSourceCohorts=1'},
    {...fixed,search:'?qa=planet-shadows&framePerf=1&reliefSourceCohorts=0'},
  ]) assert.equal(select(true,{global:true},{packet:detailed},excluded),'full');
  assert.equal(select(true,{global:false},{packet:detailed},fixed),'full');
  assert.equal(select(false,{global:true},{packet:detailed},{...location,search:''}),'full');
  detailed[d]=2;assert.equal(select(false,{global:true},{packet:detailed},location),'full');
  assert.equal(select(true,{global:true},{packet:detailed},fixed),'full');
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
  const job=deferred(); let source, prepares=0;
  const h=harness((packet,options)=>{
    prepares++; source=options.source;
    assert.equal(source,h.payload); assert.equal(packet,h.payload.packet);
    assert.deepEqual(h.events,[]); return job.promise;
  }); let ready=false;
  h.tx.isReady=()=>ready; h.owner.stage(h.payload);
  assert.equal(h.owner.publish(),false); job.resolve(h.tx); await h.owner.whenIdle();
  assert.deepEqual(h.events,[]); assert.equal(h.owner.publish(),false);
  ready=true; assert.equal(h.owner.publish(),true); assert.equal(h.owner.status(),'published');
  assert.equal(prepares,1); assert.equal(h.events.at(-1),source);
});

test('sync initial preparation receives the exact staged payload before publication', async()=>{
  const h=harness((packet,{source})=>{
    assert.equal(source,h.payload); assert.equal(packet,h.payload.packet);
    assert.deepEqual(h.events,[]); return h.tx;
  });
  h.owner.stage(h.payload); assert.equal(h.owner.publish(),true);
  assert.equal(h.events.at(-1),h.payload); await h.owner.whenIdle();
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
