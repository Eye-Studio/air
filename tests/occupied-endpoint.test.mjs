import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {endpointPairCases,uniqueEndpointPairs} from './occupied-endpoint-fixture.mjs';
import {createOccupiedIntervalWGSL} from '../engine/water/occupied-interval-source.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';

test('unique enumeration preserves the ordered first occurrence of each exact operand pair',()=>{
  const counts={};
  for(const record of endpointPairCases()){
    const a=record.slice(0,2).map(v=>v>>>0),b=record.slice(4,6).map(v=>v>>>0);
    const old=[[a[0],b[0]],[a[0],b[1]],[a[1],b[0]],[a[1],b[1]]];
    const seen=new Set(),expected=old.filter(p=>{const key=p.join(',');if(seen.has(key))return false;seen.add(key);return true;});
    const actual=uniqueEndpointPairs(a,b);assert.deepEqual(actual,expected);
    counts[actual.length]=(counts[actual.length]??0)+1;
  }
  assert.ok(counts[1]>100);assert.ok(counts[2]>100);assert.ok(counts[4]>100);
  assert.equal(uniqueEndpointPairs([0,0x80000000],[1,1]).length,2);
});

test('actual hull admits before deduplication and preserves scalar failure and extrema',()=>{
  const body=extractUniqueFunction(createOccupiedIntervalWGSL(),'occupiedIntervalEndpointHull');
  assert.ok(body.indexOf('if(!occupiedIntervalAdmitted(a)||!occupiedIntervalAdmitted(b))')<body.indexOf('let sameA='));
  assert.match(body,/if\(divide&&b.lo<=0.0\)\{return bad;\}/);
  assert.match(body,/sameA=bitcast<u32>\(a.lo\)==bitcast<u32>\(a.hi\)/);
  assert.match(body,/sameB=bitcast<u32>\(b.lo\)==bitcast<u32>\(b.hi\)/);
  assert.match(body,/count=min\(a.valid,1u\)\*select\(2u,1u,sameA\)\*select\(2u,1u,sameB\)/);
  assert.match(body,/xMask=select\(2u,1u,sameB\)/);
  assert.match(body,/select\(a.lo,a.hi,\(k&xMask\)!=0u\)/);
  assert.match(body,/select\(b.lo,b.hi,\(k&1u\)!=0u&&!sameB\)/);
  assert.match(body,/if\(r.valid==0u\)\{return bad;\}/);
  assert.match(body,/lo=min\(lo,r.lo\);hi=max\(hi,r.hi\)/);
});

test('point-interval addition stays unchanged after a measured-no-benefit experiment',()=>{
  const body=extractUniqueFunction(createOccupiedIntervalWGSL(),'occupiedIntervalAdd');
  assert.equal(createHash('sha256').update(body).digest('hex'),
    '468239564cb62a2013f8d267f617f46a5baa84623b4e7e8dc5f778c7d4cdd1d8');
  assert.match(body,/if\(lower.valid==0u\|\|upper.valid==0u\)\{return bad;\}/);
  assert.doesNotMatch(body,/return lower;/);
});
