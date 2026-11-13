import test from 'node:test';
import assert from 'node:assert/strict';
import {createSolarCycleLifecycle} from '../engine/render/solar-cycle-lifecycle.mjs';

test('static history advances only after commit and reuses a complete cycle', () => {
  const owner=createSolarCycleLifecycle(), key=new Uint8Array([1,2,3]);
  for(let phase=0;phase<12;phase++) {
    const token=owner.prepare(key);
    assert.deepEqual(token,{phase,reset:phase===0,reuse:false});
    assert.ok(Object.isFrozen(token));
    assert.throws(()=>owner.prepare(key),/pending/);
    owner.commit(token);
  }
  for(let i=0;i<3;i++) {
    const token=owner.prepare(key);
    assert.deepEqual(token,{phase:11,reset:false,reuse:true});
    owner.commit(token);
  }
});

test('discard retries phase and changed input resets without overwriting committed key', () => {
  const owner=createSolarCycleLifecycle(), a=new Uint8Array([1]),b=new Uint8Array([2]);
  let token=owner.prepare(a);owner.discard(token);
  token=owner.prepare(a);assert.equal(token.reset,true);owner.commit(token);
  token=owner.prepare(b);assert.equal(token.reset,true);owner.discard(token);
  token=owner.prepare(a);assert.equal(token.phase,1);assert.equal(token.reset,false);owner.commit(token);
  token=owner.prepare(b);assert.equal(token.phase,0);owner.commit(token);
  token=owner.prepare(a);assert.equal(token.reset,true);owner.discard(token);
});

test('snapshot prevents later caller mutation and byte length participates in identity', () => {
  const owner=createSolarCycleLifecycle(), key=new Uint8Array([1,2]);
  const token=owner.prepare(key);key[0]=9;owner.commit(token);
  let next=owner.prepare(new Uint8Array([1,2]));assert.equal(next.reset,false);owner.discard(next);
  next=owner.prepare(key);assert.equal(next.reset,true);owner.discard(next);
  next=owner.prepare(new Uint8Array([1,2,0]));assert.equal(next.reset,true);owner.discard(next);
});

test('tokens cannot cross owners and lifecycle cannot silently abandon pending work', () => {
  const a=createSolarCycleLifecycle(),b=createSolarCycleLifecycle(),key=new Uint8Array([0]);
  const token=a.prepare(key),other=b.prepare(key);
  for(const operation of ['commit','discard']) assert.throws(()=>a[operation](other),/mismatch/);
  assert.throws(()=>a.invalidate(),/pending/);assert.throws(()=>a.dispose(),/pending/);
  a.discard(token);b.discard(other);a.invalidate();
  const reset=a.prepare(key);assert.equal(reset.reset,true);a.commit(reset);
  assert.throws(()=>a.commit(reset),/mismatch/);
  a.dispose();a.dispose();
  assert.throws(()=>a.prepare(key),/disposed/);assert.throws(()=>a.invalidate(),/disposed/);
  for(const value of [null,[],new Uint8Array(),new Float32Array([1])])
    assert.throws(()=>b.prepare(value),/fingerprint/);
});
