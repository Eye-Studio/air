import test from 'node:test';
import assert from 'node:assert/strict';
import {createLiquidFilmIndexReference} from '../engine/water/liquid-film-index.mjs';
import {createLiquidFilmSpec,sampleLiquidFilmReference} from '../engine/water/liquid-film.mjs';
const spec=createLiquidFilmSpec({footprintM:.016}),options={pitch:.002};
const pack=records=>Float32Array.from(records.flat());

test('indexed film matches full kernel and slopes at arbitrary points, boundaries and outside support',()=>{
  const p=pack([[0,0,1e-6,0],[.016,.016,2e-6,0],[-.04,.02,1e-7,0],[.2,.1,1e-6,0]]);
  const queries=pack([[0,0,0,0],[.016,.016,0,0],[.0159,.0158,0,0],[-.04,.02,0,0],[.1,.1,0,0],[.21,.104,0,0]]);
  const index=createLiquidFilmIndexReference(p,spec,options),actual=index.sample(queries);
  assert.deepEqual(actual.samples,sampleLiquidFilmReference(queries,p,spec).samples);
  assert.ok(actual.visits<queries.length/4*p.length/4);
});

test('483 spread deposits reduce visits without dropping contribution or volume',()=>{
  const p=new Float32Array(483*4),q=new Float32Array(483*4);
  for(let i=0;i<483;i++){
    const x=Math.fround((i%23)*.01),z=Math.fround(Math.floor(i/23)*.01);
    p.set([x,z,Math.fround(1e-6),0],i*4);q.set([x,z,0,0],i*4);
  }
  const index=createLiquidFilmIndexReference(p,spec,options),actual=index.sample(q);
  assert.deepEqual(actual.samples,sampleLiquidFilmReference(q,p,spec).samples);
  assert.equal(actual.volumeM3,483*Math.fround(1e-6));
  assert.ok(actual.visits<483*483/4,`${actual.visits} visits`);
});

test('external deposit and diagnostic array mutation cannot invalidate a frozen sampling index',()=>{
  const p=pack([[0,0,1e-6,0]]),q=pack([[0,0,0,0]]),index=createLiquidFilmIndexReference(p,spec,options);
  const before=index.sample(q).samples;
  p.fill(NaN);index.plan.indices.fill(8192);index.plan.tileCoords.fill(8192);index.plan.offsets.fill(0);
  assert.deepEqual(index.sample(q).samples,before);
});

test('empty film queries remain zero and malformed empty queries still reject',()=>{
  const index=createLiquidFilmIndexReference(new Float32Array(),spec,options);
  const result=index.sample(pack([[0,0,0,0]]));assert.equal(result.visits,0);assert.ok(result.samples.every(x=>x===0));
  for(const q of [pack([[0,0,1,0]]),pack([[NaN,0,0,0]]),pack([[4097,0,0,0]])])assert.throws(()=>index.sample(q));
  assert.throws(()=>createLiquidFilmIndexReference(pack([[0,0,0,0]]),spec,options));
});

test('valid distant queries return zero before converting to a tiny occupied lattice',()=>{
  const p=pack([[0,0,1e-6,0]]),q=pack([[1000,0,0,0],[-1000,0,0,0]]);
  const index=createLiquidFilmIndexReference(p,spec,{pitch:.0001});
  const actual=index.sample(q);
  assert.deepEqual(actual.samples,sampleLiquidFilmReference(q,p,spec).samples);
  assert.equal(actual.visits,0);
});
