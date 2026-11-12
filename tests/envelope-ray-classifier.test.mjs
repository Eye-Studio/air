import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyEnvelopeRay as classify} from '../engine/world/envelope-ray-classifier.mjs';
const bound=(min,max)=>({status:'bounded',field:{min,max}});
function cover(result){
  assert.equal(result.leaves[0].t0,result.t0);assert.equal(result.leaves.at(-1).t1,result.t1);
  for(let i=1;i<result.leaves.length;i++)assert.equal(result.leaves[i-1].t1,result.leaves[i].t0);
}
test('full positive coverage is necessary for model-clear, with no gaps after subdivision',()=>{
  const r=classify({t0:0,t1:8,query:(a,b)=>b-a>1?{status:'unknown'}:bound(1,2)});
  assert.equal(r.status,'clear');assert.equal(r.queries,15);assert.equal(r.leaves.length,8);cover(r);
  assert.equal(r.gpuCertified,false);assert.equal(r.firstRootCertified,false);
  assert.equal(r.positivePrefix,undefined);
  const prefix=classify({t0:0,t1:8,stopAtFirstUnresolved:true,query:(a,b)=>b-a>1?{status:'unknown'}:bound(1,2)});
  assert.deepEqual(prefix.positivePrefix,{t0:0,t1:8});assert.equal(prefix.firstUnresolved,null);
});
test('negative witness classifies occupancy without claiming first root or complete positive prefix',()=>{
  const r=classify({t0:0,t1:8,minSpan:1,query:(a,b)=>a>=4?bound(-3,-1):{status:'unknown'}});
  assert.equal(r.status,'blocked');assert.equal(r.witness.t0,4);assert.equal(r.witness.t1,8);
  assert.ok(r.leaves.some(l=>l.kind==='unknown'));assert.equal(r.firstRootCertified,false);
  assert.equal(r.positivePrefix,undefined);
  const early=classify({t0:0,t1:8,query:(a,b)=>b<=4?bound(-2,-1):bound(-2,2)});
  assert.equal(early.status,'blocked');assert.equal(early.leaves.at(-1).t1,4);
  assert.ok(early.leaves.at(-1).t1<early.t1,'A blocked witness trace may omit the unvisited suffix');
  assert.equal(early.coverageComplete,undefined);
  const prefix=classify({t0:0,t1:8,stopAtFirstUnresolved:true,query:(a,b)=>b<=4?bound(-2,-1):bound(-2,2)});
  assert.equal(prefix.status,'blocked');cover(prefix);assert.equal(prefix.coverageComplete,true);
  assert.equal(prefix.firstUnresolved.kind,'blocked');
});

test('first-unresolved mode retains a positive prefix without searching beyond contact',()=>{
  const visited=[];
  const r=classify({t0:0,t1:8,minSpan:1,stopAtFirstUnresolved:true,query:(a,b)=>{
    visited.push([a,b]);return b<=2?bound(1,2):a>=4?bound(-2,-1):bound(-1,1);
  }});
  assert.equal(r.status,'unknown');cover(r);
  assert.equal(r.coverageComplete,true);
  assert.deepEqual(r.positivePrefix,{t0:0,t1:2});
  assert.equal(r.firstUnresolved.t0,2);assert.equal(r.firstUnresolved.t1,3);
  assert.ok(visited.every(([a])=>a<3),'No later blocked witness may skip the unresolved front');
  assert.ok(r.leaves.some(l=>l.reason==='unvisited after first unresolved segment'));
  assert.equal(r.firstRootCertified,false);assert.equal(r.gpuCertified,false);
});

test('first-unresolved mode preserves empty, point and exhausted-prefix distinctions',()=>{
  const unknown=classify({t0:2,t1:2,stopAtFirstUnresolved:true,query:()=>bound(0,0)});
  assert.equal(unknown.positivePrefix,null);assert.equal(unknown.firstUnresolved.t0,2);cover(unknown);
  const clear=classify({t0:2,t1:2,stopAtFirstUnresolved:true,query:()=>bound(1,1)});
  assert.deepEqual(clear.positivePrefix,{t0:2,t1:2});assert.equal(clear.firstUnresolved,null);
  const exhausted=classify({t0:0,t1:8,maxQueries:2,stopAtFirstUnresolved:true,
    query:(a,b)=>b<=4?bound(1,2):bound(-1,1)});
  assert.deepEqual(exhausted.positivePrefix,{t0:0,t1:4});
  assert.equal(exhausted.firstUnresolved.t0,4);cover(exhausted);
});
test('budget exhaustion, unsupported domains and zero contacts never become clear',()=>{
  for(const query of [()=>({status:'unknown',reason:'unsupported'}),()=>bound(-1,1),()=>bound(0,0)]){
    const r=classify({t0:1,t1:9,maxQueries:1,query});assert.equal(r.status,'unknown');assert.equal(r.queries,1);cover(r);
  }
  const r=classify({t0:0,t1:4,maxDepth:0,query:()=>bound(0,1)});assert.equal(r.status,'unknown');cover(r);
});
test('point intervals are queried once and immutable leaves do not alias callback bounds',()=>{
  const b=bound(1,2),r=classify({t0:2,t1:2,query:()=>b});assert.equal(r.status,'clear');assert.equal(r.queries,1);
  b.field.min=-1;assert.equal(r.leaves[0].field.min,1);assert.throws(()=>{r.leaves[0].field.min=0;},TypeError);
  assert.equal(classify({t0:2,t1:2,query:()=>bound(0,0)}).status,'unknown');
});
test('invalid policies and malformed query contracts fail rather than inventing geometry',()=>{
  const o={t0:0,t1:1,query:()=>bound(1,2)};
  for(const v of [{t0:-1},{t1:NaN},{t1:1e7+1},{maxQueries:0},{minSpan:0},{maxDepth:65},{query:null},{stopAtFirstUnresolved:1}])assert.throws(()=>classify({...o,...v}),RangeError);
  for(const query of [()=>null,()=>({status:'clear'}),()=>bound(3,2),()=>bound(NaN,1)])assert.throws(()=>classify({...o,query}),RangeError);
});
