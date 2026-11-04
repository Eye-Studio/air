import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateSecondaryPermutation,validateSecondaryRows,secondaryCanonicalWords,
  secondaryProbeSchedule,secondaryProbeMedian} from './helpers/captured-secondary-runner.mjs';

test('permutation admission requires a byte-exact bijection, snapshots its map and rejects omitted/aliased records',()=>{
 const input=Uint8Array.from({length:3*32},(_,i)=>i),map=new Uint32Array([2,0,1]);
 const sorted=new Uint8Array(input.length);for(let i=0;i<3;i++)sorted.set(input.subarray(map[i]*32,(map[i]+1)*32),i*32);
 const snapshot=validateSecondaryPermutation(input,sorted,map,3);map[0]=1;assert.deepEqual(Array.from(snapshot),[2,0,1]);
 assert.throws(()=>validateSecondaryPermutation(input,sorted,map,3),/bijective|bytes/);
 sorted[32]^=1;assert.throws(()=>validateSecondaryPermutation(input,sorted,snapshot,3),/bytes/);
 assert.throws(()=>validateSecondaryPermutation(input,sorted,new Uint32Array([3,0,1]),3),/bijective/);
 assert.throws(()=>validateSecondaryPermutation(input,sorted.subarray(1),snapshot,3),/extent/);
});

test('candidate rows compare inverse-mapped geometry AND individual query counts, not aggregates',()=>{
 const reference=new Uint32Array(3*8),sorted=reference.slice(),map=new Uint32Array([2,0,1]);
 for(let i=0;i<3;i++){
  new Float32Array(reference.buffer,i*32,4).set([i+10,.01*i,i/4,50+i]);
  reference.set([i,837891,0,10+i],i*8+4);
 }
 for(let i=0;i<3;i++){sorted.set(reference.subarray(map[i]*8,map[i]*8+8),i*8);sorted[i*8+4]=i;sorted[i*8+6]=1;}
 const stats=validateSecondaryRows(sorted,reference,1,3,837891,true,map);
 assert.equal(stats.queries,33);assert.equal(stats.warpMaxQuerySum,12);
 const a=secondaryCanonicalWords(reference,3),b=secondaryCanonicalWords(sorted,3,map);
 assert.deepEqual(a.geometry,b.geometry);assert.deepEqual(a.queries,b.queries);
 for(const slot of [0,1,2,3,4,5,6,7]){
  const bad=sorted.slice();bad[slot]^=1;
  assert.throws(()=>validateSecondaryRows(bad,reference,1,3,837891,true,map),/geometry|identity|per-ray/);
 }
 const poison=new Uint32Array(24).fill(0x7fc00000);
 assert.throws(()=>validateSecondaryRows(poison,reference,1,3,837891,true,map),/identity/);
 const timing=sorted.slice();for(let i=0;i<3;i++)timing[i*8+7]=0;
 assert.equal(validateSecondaryRows(timing,reference,1,3,837891,false,map).rows,3);
 timing[7]=1;assert.throws(()=>validateSecondaryRows(timing,reference,1,3,837891,false,map),/Counter-free/);
});

test('fixed AB/BA schedule, sixteen samples and separate poisoned timed ranges remain mandatory',()=>{
 const s=secondaryProbeSchedule();assert.equal(s.length,20);assert.equal(s.filter(v=>v.warmup).length,4);
 assert.deepEqual(s[0].arms,[0,1]);assert.deepEqual(s[1].arms,[1,0]);
 assert.equal(secondaryProbeMedian(Array(16).fill(4)),4);
 assert.throws(()=>secondaryProbeMedian(Array(16).fill(0)),/timestamp/);
 const code=readFileSync(new URL('./helpers/captured-secondary-runner.mjs',import.meta.url),'utf8');
 assert.match(code,/slot\*stride,size\/4/);assert.match(code,/state\.inverse/);
 assert.match(code,/checkedDispatches\+\+/);assert.match(code,/maxCostRatio===\.85/);
 assert.match(code,/return bounded\(r\.arrayBuffer\(\)/);
});
