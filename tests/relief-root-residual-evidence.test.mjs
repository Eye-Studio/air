import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateReliefResiduals} from '../tools/relief-root-residual-evidence.mjs';
import {loadAuthenticatedCapture} from './helpers/authenticated-capture.mjs';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');

test('zero-distance hit is checked and empty/unwritten evidence fails',()=>{
  const state=Buffer.alloc(96),values=Buffer.alloc(16);
  state.writeUInt32LE(1,80);values.writeFloatLE(.2,4);values.writeFloatLE(.05,12);
  assert.equal(evaluateReliefResiduals(state,values,1).fullFieldFailures,1);
  state.writeUInt32LE(2,80);values.writeFloatLE(-1,0);
  assert.throws(()=>evaluateReliefResiduals(state,values,1),/empty-hit/);
  state.writeUInt32LE(1,80);values.writeFloatLE(NaN,0);
  assert.throws(()=>evaluateReliefResiduals(state,values,1),/fully written/);
});

test('authenticated GPU readbacks recompute residual success without promoting failed distance gate',()=>{
  const origin=loadAuthenticatedCapture('docs/evidence/relief-root-continuation-20261111');
  const actual=loadAuthenticatedCapture('docs/evidence/relief-root-residual-authenticated-20261111');
  const identity=actual.json('authenticated','probe/input-identity.json');
  assert.equal(origin.json('complete','probe/report.json').passed,false);
  assert.equal(origin.json('complete','owner.json').code,1);
  assert.equal(actual.json('authenticated','owner.json').code,0);
  assert.equal(origin.archive.promotion.approved,false);
  assert.equal(actual.archive.promotion.approved,false);
  assert.equal(identity.generator,sha(origin.file('complete','probe/source-shaders__webgpu__relief-root-continuation.mjs')));
  for(const field of ['uniforms','relief']){
    assert.equal(identity[field],sha(origin.file('complete','probe/'+field+'.bin')));
    assert.equal(identity[field],sha(actual.file('authenticated','probe/'+field+'.bin')));
  }
  for(const variant of [0,1]){
    const final=origin.file('complete',`probe/v${variant}-final.bin`);
    assert.equal(identity.states[variant],sha(final));
    const states=actual.file('authenticated',`probe/v${variant}-states.bin`);
    assert.ok(states.equals(final.subarray(0,10240*96)));
    const values=actual.file('authenticated',`probe/v${variant}-residuals.bin`);
    const result=evaluateReliefResiduals(states,values,10240);
    assert.equal(result.hits,7168);assert.equal(result.fullFieldFailures,0);assert.equal(result.traceFieldFailures,0);
    assert.deepEqual({variant,...result},actual.json('authenticated','probe/report.json').results[variant]);
    assert.ok(final.equals(origin.file('complete',`probe/v${variant}-split-final.bin`)));
    assert.ok(final.equals(origin.file('complete',`probe/v${variant}-terminal.bin`)));
    for(const name of ['wrong-epoch','wrong-view','invalid-sticky']){
      const invalid=origin.file('complete',`probe/v${variant}-${name}.bin`);
      for(let i=0;i<10240;i++)assert.equal(invalid.readUInt32LE(i*96+80),3);
    }
  }
});
