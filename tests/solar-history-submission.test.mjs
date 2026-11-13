import test from 'node:test';
import assert from 'node:assert/strict';
import {createSolarHistorySubmission} from '../rhi/solar-history-submission.mjs';

function fixture() {
  const calls = [], encoder = {}, options = {width: 7};
  let resolve, reject;
  const scope = new Promise((a,b) => { resolve=a; reject=b; });
  const device = {pushErrorScope(v) { calls.push(['push',v]); }, popErrorScope() { calls.push(['pop']); return scope; }};
  const owner = {width: 7, encode(e,o) { calls.push(['encode',e,o]); return 'token'; },
    afterSubmit(e,v) { calls.push(['submit',e,v]); return v.then(error => { if(error) throw error; return 'done'; }); },
    discard(e) { calls.push(['discard',e]); }};
  return {bridge:createSolarHistorySubmission(device),calls,encoder,options,owner,resolve,reject};
}

test('wrapper preserves fields/arguments and commits only through submitted', async () => {
  const f=fixture(), wrapped=f.bridge.begin(f.owner,f.encoder);
  assert.equal(wrapped.width,7); assert.equal(wrapped.encode(f.encoder,f.options),'token');
  assert.deepEqual(f.calls[1],['encode',f.encoder,f.options]);
  assert.throws(()=>wrapped.encode(f.encoder,{}),/already/);
  const completion=f.bridge.submitted(f.encoder);
  assert.equal(f.calls[3][2] instanceof Promise,true);
  assert.equal(f.bridge.discard(f.encoder),false);
  assert.throws(()=>f.bridge.begin(f.owner,{}),/prior/);
  f.resolve(null); assert.equal(await completion,'done'); await f.bridge.drain();
  assert.deepEqual(f.bridge.status(),{pending:false,waiting:false,failed:false});
});

test('diagnostic counters count only validated completion and preserve captured token flags',async()=>{
 const f=fixture(),token={reuse:true,reset:false};f.owner.encode=()=>token;
 f.bridge.begin(f.owner,f.encoder).encode(f.encoder,{});
 const completion=f.bridge.submitted(f.encoder);token.reuse=false;token.reset=true;
 assert.deepEqual(f.bridge.counters(),{committed:0,reused:0,resets:0,discarded:0});
 f.resolve(null);await completion;
 assert.deepEqual(f.bridge.counters(),{committed:1,reused:1,resets:0,discarded:0});
 assert.ok(Object.isFrozen(f.bridge.counters()));
 const aborted=fixture();aborted.bridge.begin(aborted.owner,aborted.encoder);
 const discard=aborted.bridge.discard(aborted.encoder);aborted.resolve(null);await discard;
 assert.deepEqual(aborted.bridge.counters(),{committed:0,reused:0,resets:0,discarded:1});
 const failed=fixture();failed.owner.encode=()=>({reset:true,reuse:false});
 failed.bridge.begin(failed.owner,failed.encoder).encode(failed.encoder,{});
 const rejected=failed.bridge.submitted(failed.encoder);failed.resolve({message:'GPU error'});
 await assert.rejects(rejected);assert.deepEqual(failed.bridge.counters(),{committed:0,reused:0,resets:0,discarded:0});
});

test('wrong encoders do not pop scope; unencoded work requires discard', async () => {
  const f=fixture(), wrapped=f.bridge.begin(f.owner,f.encoder);
  assert.throws(()=>wrapped.encode({},{}),/mismatch/);
  assert.throws(()=>f.bridge.submitted({}),/mismatch/);
  assert.throws(()=>f.bridge.discard({}),/mismatch/);
  assert.throws(()=>f.bridge.submitted(f.encoder),/encoded/);
  const aborted=f.bridge.discard(f.encoder);f.resolve(null);assert.equal(await aborted,true);
  assert.equal(f.calls.filter(c=>c[0]==='pop').length,1);
  assert.equal(f.calls.some(c=>c[0]==='discard'),false);
  assert.equal(f.bridge.discard(f.encoder),false);
});

test('encode throw still discards owner and balances validation scope', async () => {
  const f=fixture();f.owner.encode=()=>{throw Error('encode failed');};
  const wrapped=f.bridge.begin(f.owner,f.encoder);
  assert.throws(()=>wrapped.encode(f.encoder,{}),/encode failed/);
  await assert.rejects(f.bridge.drain(),/pending/);
  const discarded=f.bridge.discard(f.encoder);f.resolve(null);await discarded;
  assert.equal(f.calls.filter(c=>c[0]==='discard').length,1);
  assert.equal(f.calls.filter(c=>c[0]==='pop').length,1);
});

test('resolved GPU error and rejected scope remain sticky, drain settles without rethrow', async () => {
  for (const reject of [false,true]) {
    const f=fixture(), error=Error('validation');f.bridge.begin(f.owner,f.encoder).encode(f.encoder,{});
    const completion=f.bridge.submitted(f.encoder);
    if(reject)f.reject(error);else f.resolve(error);
    await assert.rejects(completion,e=>e===error);await f.bridge.drain();
    assert.equal(f.bridge.status().failed,true);
    assert.throws(()=>f.bridge.begin(f.owner,{}),/failed/);
  }
});

test('synchronous afterSubmit failure still waits for validation settlement', async () => {
  const f=fixture();f.owner.afterSubmit=()=>{throw Error('submit failed');};
  f.bridge.begin(f.owner,f.encoder).encode(f.encoder,{});
  const completion=f.bridge.submitted(f.encoder);let drained=false;
  const drain=f.bridge.drain().then(()=>{drained=true;});await Promise.resolve();assert.equal(drained,false);
  f.resolve(null);await assert.rejects(completion,/submit failed/);await drain;
  assert.equal(f.bridge.status().failed,true);
});

test('null and undefined rejection reasons remain sticky failures', async () => {
  for (const reason of [null,undefined]) {
    const f=fixture();f.bridge.begin(f.owner,f.encoder).encode(f.encoder,{});
    const completion=f.bridge.submitted(f.encoder);
    f.reject(reason);
    let rejected=false;
    await completion.then(()=>assert.fail('Expected rejection'),actual=>{
      rejected=true;assert.equal(actual,reason);
    });
    assert.equal(rejected,true);await f.bridge.drain();
    assert.equal(f.bridge.status().failed,true);
    assert.throws(()=>f.bridge.begin(f.owner,{}),/failed/);
  }
});
