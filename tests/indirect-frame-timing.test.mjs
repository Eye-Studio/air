import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeIndirectFrameTiming,summarizeIndirectStageTiming} from '../tools/helpers/indirect-frame-timing.mjs';

test('full-frame timing preserves each measured span and reports ordered median/p95',()=>{
  const words=BigUint64Array.from([1,2,3,7,10,12,13,19,20,23,24,32].map(v=>BigInt(v)*1000000n));
  const result=summarizeIndirectFrameTiming(words,3);
  assert.deepEqual(result.rows,[{traceMs:1,indirectMs:4,totalMs:6},{traceMs:2,indirectMs:6,totalMs:9},{traceMs:3,indirectMs:8,totalMs:12}]);
  assert.deepEqual(result.indirect,{min:4,median:6,p95:8,max:8});
  assert.equal(result.traceAndIndirect.median,9);
});

test('diagnostic stage timing keeps repeated root stages separate and accepts quantized zero spans',()=>{
  const words=new BigUint64Array(40);for(let i=0;i<20;i++){words[i*2]=100n;words[i*2+1]=100n+BigInt(i%10)*1000000n;}
  const result=summarizeIndirectStageTiming(words,2);
  assert.equal(result.totals.classify,0);assert.equal(result.totals.hitRoot,6);
  assert.equal(result.totals.viewRoot,12);assert.equal(result.totals.sunRoot,16);
  assert.throws(()=>summarizeIndirectStageTiming(words,3));
  assert.throws(()=>summarizeIndirectStageTiming(new BigUint64Array(40),2),/cannot be quantized/);
});

test('timing rejects missing, zero, reversed or unbounded sample contracts',()=>{
  for(const [words,samples] of [[new BigUint64Array(12),3],[new BigUint64Array(11),3],
    [BigUint64Array.from([4,3,2,1,4,3,2,1,4,3,2,1],BigInt),3],[new Uint32Array(12),3],[new BigUint64Array(4),1]])
    assert.throws(()=>summarizeIndirectFrameTiming(words,samples));
});
