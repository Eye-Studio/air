import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMemoRecords, verifyMemoOutputs } from '../tools/point-statistics-memo-gpu.mjs';

test('real query preparation is bounded, immutable and explicitly duplicates adjacent queries',()=>{
  const input=new Float32Array([1,2,3,0,0,1,0,.5,4,5,6,0,1,0,0,.5]);
  const before=input.slice(),records=buildMemoRecords(input,42);
  assert.deepEqual(input,before);assert.equal(records.length,32);
  for(let i=0;i<4;i++) {
    assert.equal(records[i*8+3],42);assert.equal(records[i*8+7],0);
    assert.deepEqual(records.slice(i*8,i*8+3),before.slice(Math.floor(i/2)*8,Math.floor(i/2)*8+3));
  }
  for(const value of [new Float32Array(),new Float32Array(7),new Float32Array(20000),new Float32Array([NaN,0,0,0,0,0,0,0])])
    assert.throws(()=>buildMemoRecords(value,42),/Bounded/);
  assert.throws(()=>buildMemoRecords(input,16777216),/Bounded/);
});

function fixture() {
  const canonical=Buffer.alloc(128),instrumented=Buffer.alloc(128);
  for(let i=0;i<4;i++) {
    for(let j=0;j<4;j++) canonical.writeFloatLE(j===3?1:j+2,i*32+j*4);
    canonical.copy(instrumented,i*32,i*32,i*32+16);
    instrumented.writeFloatLE(i%2, i*32+16);instrumented.writeFloatLE(1,i*32+20);
  }
  const poisoned=Buffer.from(canonical);poisoned.writeFloatLE(9,0);
  return {canonical,cached:Buffer.from(canonical),instrumented,repeated:Buffer.from(instrumented),poisoned};
}
test('GPU reader rejects stale outputs, no hits, non-reset state and vacuous poison control',()=>{
  assert.deepEqual(verifyMemoOutputs(fixture(),2),{hits:1,misses:1,changed:1});
  for(const mutate of [
    x=>x.cached.writeFloatLE(7,0),
    x=>x.repeated.writeFloatLE(5,16),
    x=>{for(const b of [x.instrumented,x.repeated])b.writeFloatLE(5,80);},
    x=>{x.poisoned=Buffer.from(x.canonical);},
    x=>{for(const b of [x.instrumented,x.repeated])for(const at of [48,112])b.writeFloatLE(0,at);},
    x=>{for(const b of [x.instrumented,x.repeated])for(const at of [16,80])b.writeFloatLE(99,at);},
    x=>{for(const b of [x.instrumented,x.repeated])for(const at of [16,80])b.writeFloatLE(NaN,at);},
    x=>{for(const b of [x.canonical,x.cached,x.instrumented,x.repeated])b.writeFloatLE(NaN,0);},
  ]) {const f=fixture();mutate(f);assert.throws(()=>verifyMemoOutputs(f,2));}
});
