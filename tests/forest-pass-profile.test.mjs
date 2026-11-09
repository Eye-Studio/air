import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeForestPassTimings} from '../tools/forest-cascade-gpu.mjs';
const packet=words=>{const b=Buffer.alloc(words.length*8);words.forEach((v,i)=>b.writeBigUInt64LE(BigInt(v),i*8));return b;};
test('pass profile preserves quantized-zero stages but rejects an all-zero cost claim',()=>{
 const r=decodeForestPassTimings(packet([100,100,200,300,350,400]),['map','rigid','fog']);
 assert.equal(r.passes[0].quantizedZero,true);assert.equal(r.passTotalMs,.00015);assert.equal(r.spanMs,.0003);
 assert.throws(()=>decodeForestPassTimings(packet([100,100]),['fog']),/All-zero/);
});
test('profile timings reject stale/overlapping query ranges and malformed stage descriptors',()=>{
 for(const [words,labels]of [[[100,99],['map']],[[100,200,150,250],['a','b']],[[100,200],[]],[[100,200],['a','b']],[[100,200],[null]]])
  assert.throws(()=>decodeForestPassTimings(packet(words),labels));
});
