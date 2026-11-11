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
});
test('negative witness classifies occupancy without claiming first root or complete positive prefix',()=>{
  const r=classify({t0:0,t1:8,minSpan:1,query:(a,b)=>a>=4?bound(-3,-1):{status:'unknown'}});
  assert.equal(r.status,'blocked');assert.equal(r.witness.t0,4);assert.equal(r.witness.t1,8);
  assert.ok(r.leaves.some(l=>l.kind==='unknown'));assert.equal(r.firstRootCertified,false);
  const early=classify({t0:0,t1:8,query:(a,b)=>b<=4?bound(-2,-1):bound(-2,2)});
  assert.equal(early.status,'blocked');assert.equal(early.leaves.at(-1).t1,4);
  assert.ok(early.leaves.at(-1).t1<early.t1,'A blocked witness trace may omit the unvisited suffix');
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
  for(const v of [{t0:-1},{t1:NaN},{t1:1e7+1},{maxQueries:0},{minSpan:0},{maxDepth:65},{query:null}])assert.throws(()=>classify({...o,...v}),RangeError);
  for(const query of [()=>null,()=>({status:'clear'}),()=>bound(3,2),()=>bound(NaN,1)])assert.throws(()=>classify({...o,query}),RangeError);
});
