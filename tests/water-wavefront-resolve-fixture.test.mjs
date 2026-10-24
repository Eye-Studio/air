import test from 'node:test';
import assert from 'node:assert/strict';
import {createResolveCases,checkResolveResult} from './water-wavefront-resolve-fixture.mjs';

test('resolver corpus has fresh independent ABI-sized records and targeted failures',()=>{
  const cases=createResolveCases();assert.equal(cases.length,54);
  assert.equal(new Set(cases.map(x=>x.name)).size,cases.length);
  assert.equal(cases.filter(x=>x.outcome==='fallback').length,39);
  assert.equal(cases.filter(x=>x.outcome==='stopped').length,6);
  assert.equal(cases.slice(0,44).filter(x=>x.outcome==='fallback').length,35);
  for(const c of cases){assert.equal(c.query.byteLength,112);assert.equal(c.queue.byteLength,80);assert.equal(c.candidates.byteLength,192);}
  cases[0].query[0]=99;assert.equal(cases[1].query[0],11);assert.equal(createResolveCases()[0].query[0],11);
});

test('result oracle rejects stale output, missing fallback and changes in final defined lane',()=>{
  const cases=createResolveCases(),c=cases[0],hits=c.candidates.slice(0,24),admission=new Uint32Array(24),queue=c.queue.slice();
  hits[3]=2;hits[6]=7;hits[7]=4;admission.set([11,29,1,2],20);
  checkResolveResult(c,hits,admission,queue);
  hits[23]=1;assert.throws(()=>checkResolveResult(c,hits,admission,queue),/defined word 23/);hits[23]=0;
  hits[1]=28;assert.throws(()=>checkResolveResult(c,hits,admission,queue),/lineage/);hits[1]=29;
  const failure=cases.find(x=>x.outcome==='fallback');
  hits[3]=0;admission[23]=0;assert.throws(()=>checkResolveResult(failure,hits,admission,queue),/marker/);
});

test('UNKNOWN oracle requires the stop-point counters and zero payload, not completed traversal counters',()=>{
  const c=createResolveCases().find(x=>x.name==='unknown precise candidate');
  const hits=new Uint32Array(24),admission=new Uint32Array(24),queue=c.queue.slice();
  hits.set([11,29,1,0]);hits[6]=6;hits[7]=2;admission.set([11,29,1,0],20);
  checkResolveResult(c,hits,admission,queue);
  hits[6]=c.query[24];assert.throws(()=>checkResolveResult(c,hits,admission,queue),/unknown defined word 6/);
  hits[6]=6;hits[16]=1;assert.throws(()=>checkResolveResult(c,hits,admission,queue),/unknown defined word 16/);
});

test('stopped oracle is final UNKNOWN with q counts, never CLEAR/HIT, and earlier UNKNOWN keeps candidate counters',()=>{
  const cases=createResolveCases(),visit=cases.find(x=>x.name==='visit-stop');
  const hitStop=cases.find(x=>x.name==='HIT-before-stop'),earlier=cases.find(x=>x.name==='earlier-UNKNOWN-before-stop');
  const hits=new Uint32Array(24),admission=new Uint32Array(24),queue=visit.queue.slice();
  hits.set([11,29,1,0]);hits[6]=7;hits[7]=4;admission.set([11,29,1,0],20);
  checkResolveResult(visit,hits,admission,queue);checkResolveResult(hitStop,hits,admission,queue);
  hits[3]=1;admission[23]=1;assert.throws(()=>checkResolveResult(visit,hits,admission,queue),/marker/);
  hits[3]=2;admission[23]=2;assert.throws(()=>checkResolveResult(hitStop,hits,admission,queue),/marker/);
  hits[3]=0;admission[23]=0;hits[6]=6;hits[7]=2;checkResolveResult(earlier,hits,admission,queue);
  hits[6]=earlier.query[24];hits[7]=earlier.query[25];
  assert.throws(()=>checkResolveResult(earlier,hits,admission,queue),/stopped defined word 6/);
});
