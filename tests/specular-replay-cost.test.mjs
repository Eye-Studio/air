import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeSpecularReplayCost } from '../rhi/specular-replay-cost.mjs';

test('cost uses central-pair median and interpolated p95 without mutating observations', () => {
  const a = Array.from({ length:64 },(_,i)=>64-i), original=[...a];
  const result = summarizeSpecularReplayCost(a,a.map(v=>v*.9));
  assert.equal(result.reference.median,32.5);
  assert.equal(result.reference.p95,60.849999999999994);
  assert.equal(result.acceptedComponent,true);
  assert.deepEqual(a,original);
});
test('cost refuses median-only gain with a worse p95 and any speed regression', () => {
  const a=Array(64).fill(20), b=Array(64).fill(18); b.splice(60,4,40,40,40,40);
  assert.equal(summarizeSpecularReplayCost(a,b).acceptedComponent,false);
  assert.equal(summarizeSpecularReplayCost(a,Array(64).fill(21)).acceptedComponent,false);
});
test('cost refuses insufficient, invalid and nonpositive timings', () => {
  const a=Array(64).fill(20);
  for(const b of [[],a.slice(1),[...a,20],a.map((v,i)=>i? v:NaN),a.map((v,i)=>i?v:0),a.map((v,i)=>i?v:Infinity)]) {
    assert.throws(()=>summarizeSpecularReplayCost(a,b),/64 positive GPU/);
  }
});
