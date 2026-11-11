import test from 'node:test';
import assert from 'node:assert/strict';
import {createReliefWavefront} from '../tools/relief-wavefront.mjs';
const results = (b, lo=1) => b.map(q=>({epoch:q.epoch,id:q.id,status:'known',lo,hi:lo+1}));
test('bounded subdivision preserves complete coverage and never treats exhaustion as clear',()=>{
  const w=createReliefWavefront([{lo:0,hi:16}],{epoch:7,maxQueries:3});
  let b=w.take(4); w.complete(b,results(b,-1)); b=w.take(4); w.complete(b,results(b,-1));
  assert.deepEqual(w.take(4),[]);
  const s=w.snapshot()[0], leaves=s.leaves.sort((a,b)=>a.lo-b.lo);
  assert.equal(s.status,'unknown'); assert.equal(s.queries,3);
  assert.equal(leaves[0].lo,0); assert.equal(leaves.at(-1).hi,16);
  for(let i=1;i<leaves.length;i++)assert.equal(leaves[i-1].hi,leaves[i].lo);
});
test('only strictly positive complete bounds prove clearance; zero remains unknown',()=>{
  const w=createReliefWavefront([{lo:0,hi:1},{lo:0,hi:1}],{epoch:1,maxDepth:0});
  const b=w.take(2), r=results(b);r[1].lo=0;w.complete(b,r);
  assert.deepEqual(w.snapshot().map(s=>s.status),['clear','unknown']);
});
test('stale, reordered, nonfinite and partial results reject atomically',()=>{
  const w=createReliefWavefront([{lo:0,hi:2},{lo:0,hi:2}],{epoch:2}), b=w.take(2);
  for(const r of [results(b).reverse(),results(b).slice(1),results(b).map(r=>({...r,epoch:1})),results(b).map(r=>({...r,lo:NaN}))])assert.throws(()=>w.complete(b,r));
  assert.throws(()=>w.complete([...b],results(b)));
  assert.ok(w.snapshot().every(s=>s.leaves.length===0));
  w.complete(b,results(b));assert.throws(()=>w.complete(b,results(b)));
});
test('cancellation invalidates in-flight work and snapshots cannot mutate ownership',()=>{
  const w=createReliefWavefront([{lo:0,hi:1}],{epoch:3}), b=w.take(1);
  assert.throws(()=>w.take(1));w.cancel();assert.throws(()=>w.complete(b,results(b)));
  assert.equal(w.snapshot()[0].status,'cancelled');assert.throws(()=>w.take(1));
});
