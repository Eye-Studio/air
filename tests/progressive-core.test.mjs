import test from 'node:test';
import assert from 'node:assert/strict';
import { createProgressiveCore } from '../rhi/progressive-core.mjs';
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };

test('first submitted preview starts one preparation; compiler cannot publish mid-frame', async () => {
  const pending=deferred(); let calls=0;
  const core=createProgressiveCore({prepare:()=>{calls++;return pending.promise;}});
  assert.equal(core.getStatus().state,'preview'); assert.equal(core.beginFrame(),false);
  const first=core.start(); assert.equal(core.start(),first);
  await Promise.resolve(); assert.equal(calls,1); assert.equal(core.isReady(),false);
  assert.equal(core.getStatus().state,'compiling'); assert.equal(core.beginFrame(),false);
  pending.resolve(); await first;
  assert.equal(core.getStatus().state,'prepared'); assert.equal(core.isReady(),false);
  assert.equal(core.beginFrame(),true); assert.equal(core.isReady(),true);
  assert.equal(core.beginFrame(),false); assert.equal(core.start(),first); core.stop();
});
test('failure, including falsey rejection, remains explicit and never publishes', async () => {
  for(const error of [new Error('compiler diagnostic'),undefined,null,0]){
    const core=createProgressiveCore({prepare:()=>Promise.reject(error)});
    await core.start().then(()=>assert.fail('Unexpected readiness'),actual=>assert.equal(actual,error));
    assert.equal(core.getStatus().state,'error'); assert.equal(core.beginFrame(),false);
    assert.equal(typeof core.getStatus().error,'string');
    assert.equal(core.isReady(),false); await core.whenIdle(); core.stop();
  }
});
test('abort before start, during preparation, or after prepared blocks late publication', async () => {
  for(const phase of ['before','during','prepared']){
    const abort=new AbortController(),pending=deferred(); let calls=0;
    if(phase==='before')abort.abort();
    const core=createProgressiveCore({signal:abort.signal,prepare:()=>{calls++;return pending.promise;}});
    const ready=core.start(); await Promise.resolve();
    if(phase==='prepared'){pending.resolve();await ready;}
    abort.abort(); pending.resolve();
    if(phase!=='prepared')await assert.rejects(ready,/disposed/);
    await core.whenIdle(); assert.equal(core.beginFrame(),false); assert.equal(core.isReady(),false);
    assert.equal(core.getStatus().state,'closed'); assert.equal(calls,phase==='before'?0:1);
    core.stop();core.stop();
  }
});
test('stop during pending compilation keeps a drain handle until the same job settles', async () => {
  const pending=deferred(),core=createProgressiveCore({prepare:()=>pending.promise});
  const ready=core.start(); await Promise.resolve(); core.stop();
  await assert.rejects(ready,/disposed/); let drained=false;
  const idle=core.whenIdle().then(()=>{drained=true;}); await Promise.resolve(); assert.equal(drained,false);
  pending.reject(new Error('late compiler failure')); await idle;
  assert.equal(core.getStatus().state,'closed'); assert.equal(core.beginFrame(),false);
});
