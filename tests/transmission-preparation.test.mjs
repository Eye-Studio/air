import test from 'node:test';
import assert from 'node:assert/strict';
import {createTransmissionPreparation} from '../rhi/transmission-preparation.mjs';
const pending=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('negative observations never prepare, mark ready or remove the mandatory fallback',async()=>{
 let calls=0;const state=createTransmissionPreparation({prepare:()=>{calls++;}});
 for(let i=0;i<100;i++)state.observe(false);
 assert.equal(calls,0);assert.equal(state.getStatus().state,'unrequested');assert.equal(state.isReady(),false);
 assert.equal(state.getStatus().fallbackRequired,true);assert.equal(state.publish(true),false);await state.close();
});
test('positive/unknown demand latches one preparation; only a real frame publishes',async()=>{
 const job=pending();let calls=0;const state=createTransmissionPreparation({prepare:()=>{calls++;return job.promise;}});
 const ready=state.observe(true);state.request('readback-error');state.observe(true);state.observe(false);
 await Promise.resolve();assert.equal(calls,1);assert.equal(state.getStatus().state,'compiling');
 assert.equal(state.getStatus().requestedBy,'primary-hit');assert.equal(state.publish(true),false);
 job.resolve();await ready;assert.equal(state.needsRealFrame(),true);assert.equal(state.getStatus().fallbackRequired,true);
 assert.equal(state.publish(false),false);assert.equal(state.isReady(),false);
 assert.equal(state.publish(true),true);assert.equal(state.isReady(),true);assert.equal(state.publish(true),false);
 state.observe(false);assert.equal(state.isReady(),true);await state.close();
});
test('falsey compiler failure cannot become ready, auto-retry or a permanent successful fallback',async()=>{
 let calls=0;const state=createTransmissionPreparation({prepare:()=>{calls++;return Promise.reject(null);}});
 await state.request('unknown-hit-flags').then(()=>assert.fail('Failure hidden'),error=>assert.equal(error,null));
 state.observe(false);await state.observe(true).catch(()=>{});
 assert.equal(calls,1);assert.equal(state.getStatus().state,'error');assert.equal(state.getStatus().error,'null');
 assert.equal(state.getStatus().fallbackRequired,true);assert.equal(state.publish(true),false);await state.close();
});
test('explicit concurrent retry reuses one drained successor and can publish recovery',async()=>{
 let calls=0;const recovery=pending();const state=createTransmissionPreparation({prepare:()=>++calls===1?Promise.reject(Error('bad shader')):recovery.promise});
 await assert.rejects(state.request(),/bad shader/);const a=state.retry(),b=state.retry();
 await Promise.resolve();await Promise.resolve();assert.equal(calls,2);recovery.resolve();await a;await b;
 assert.equal(state.publish(true),true);assert.equal(state.isReady(),true);await state.close();
});
test('closing during the same compiler job waits for retirement and prevents late publication',async()=>{
 const job=pending(),state=createTransmissionPreparation({prepare:()=>job.promise});
 const ready=state.request();await Promise.resolve();let drained=false;
 const close=state.close().then(()=>{drained=true;});await assert.rejects(ready,/disposed/);
 await Promise.resolve();assert.equal(drained,false);job.resolve();await close;
 assert.equal(state.publish(true),false);assert.equal(state.getStatus().state,'closed');await assert.rejects(state.retry(),/disposed/);
});
test('bad inputs reject without accidentally turning ambiguous observations into misses',async()=>{
 const state=createTransmissionPreparation({prepare:()=>{assert.fail('Unexpected preparation');}});
 for(const value of [undefined,null,0,1,'false',{}]){
  assert.throws(()=>state.observe(value),/boolean/);assert.throws(()=>state.publish(value),/real-frame/);
 }
 assert.throws(()=>state.request(''),/reason/);await assert.rejects(state.retry(),/failed preparation/);await state.close();
});
test('retirement observes an already queued retry without creating a late successor',async()=>{
 let calls=0;const state=createTransmissionPreparation({prepare:()=>{calls++;return Promise.reject(Error('bad'));}});
 await assert.rejects(state.request(),/bad/);const retry=state.retry();const stopped=state.close();
 await assert.rejects(retry,/disposed/);await stopped;assert.equal(calls,1);assert.equal(state.getStatus().state,'closed');
});
