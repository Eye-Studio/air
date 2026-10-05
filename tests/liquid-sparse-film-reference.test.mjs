import test from 'node:test';
import assert from 'node:assert/strict';
import {createSparseFilmFieldReference} from '../engine/water/liquid-sparse-film-reference.mjs';
import {createLiquidFilmSpec,sampleLiquidFilmReference} from '../engine/water/liquid-film.mjs';
const pose=Float32Array.of(0,.1,0,0,0,0,0,1,0,0,0,0);
const spec=createLiquidFilmSpec({footprintM:.016});
const options={depositCapacity:8,referenceCapacity:128,tileCapacity:32,nodeCapacity:2592,pitch:.008,tileCells:8};
test('sparse film packet contains the same kernel heights/slopes, exact pose and zero tails',()=>{
  const deposits=Float32Array.of(.03,.02,1e-6,0,.04,.02,2e-6,0);
  const result=createSparseFilmFieldReference(deposits,pose,spec,options);
  const [version,tiles,nodes,count]=result.words;assert.equal(version,4);assert.equal(count,2);
  assert.equal(nodes,tiles*81);assert.deepEqual([...result.status],[0,nodes,tiles,result.plan.referenceCount*81]);
  assert.deepEqual(result.words.slice(16,28),new Uint32Array(pose.buffer));
  const actual=new Float32Array(result.words.buffer).subarray(32+options.tileCapacity*4,32+options.tileCapacity*4+nodes*4);
  const expected=Float32Array.from(sampleLiquidFilmReference(result.queries,deposits,spec).samples);
  assert.deepEqual(actual,expected);
  assert.ok(result.words.slice(32+options.tileCapacity*4+nodes*4).every(x=>x===0));
});
test('zero film publishes a valid model4 header and current changed pose',()=>{
  const moved=pose.slice();moved[0]=.04;moved[8]=.125;
  const result=createSparseFilmFieldReference(new Float32Array(),moved,spec,options);
  assert.deepEqual([...result.words.slice(0,4)],[4,0,0,0]);
  assert.deepEqual(result.words.slice(16,28),new Uint32Array(moved.buffer));
});
test('node, tile visits and total visits reject rather than truncate',()=>{
  const p=Float32Array.of(0,0,1e-6,0,0,0,1e-6,0);
  assert.throws(()=>createSparseFilmFieldReference(p,pose,spec,{...options,nodeCapacity:1}),/capacity/);
  assert.throws(()=>createSparseFilmFieldReference(p,pose,spec,{...options,maxTotalVisits:1}),/capacity/);
  assert.throws(()=>createSparseFilmFieldReference(p,pose,createLiquidFilmSpec({footprintM:.016,maxVisits:1}),options),/capacity/);
  assert.throws(()=>createSparseFilmFieldReference(p,pose,spec,{...options,pitch:1e-40}),/normal float32/);
});
