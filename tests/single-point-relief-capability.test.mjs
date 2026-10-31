import test from 'node:test';
import assert from 'node:assert/strict';
import {assertSinglePointReliefPacket} from '../tools/candidates/single-point-relief-capability.mjs';
function packet(fine=false){
 const d=24+(fine?602*602:0),p=new Float32Array(d+49);
 p.set([3,1,4,2,-5,10,2,1,2]);p[15]=d;
 if(fine)p.set([24,602,0,1,.5,10800],9);
 p[d]=1;p[d+2]=d+40;p[d+3]=2;p[d+11]=3;p[d+15]=3;p[d+32]=1;p[d+33]=3855;p[d+36]=100;
 return p;
}
test('admits exact v3 single-point parent1 with or without primary fine data; retains no mutable packet reference',()=>{
 for(const fine of [false,true]){
  const p=packet(fine),before=p.slice(),result=assertSinglePointReliefPacket(p);
  assert.ok(Object.isFrozen(result));assert.equal(result.hasFine,fine);assert.equal(result.pointWidth,3);
  assert.deepEqual(p,before);p[0]=4;assert.equal(result.kind,'single-point-v3/parent-v1');
  const storage=new Float32Array(before.length+4);storage.set(before,2);
  assert.deepEqual(assertSinglePointReliefPacket(storage.subarray(2,2+before.length)),result);
 }
});
test('v4, camera parent2, extra tables, poison and incompatible layouts reject instead of dropping detail',()=>{
 for(const change of [p=>p[0]=4,p=>p[1]=0,p=>p[2]=4.5,p=>p[4]=NaN,p=>p[6]=.9,
  p=>p[p[15]]=2,p=>p[p[15]+1]=5,p=>p[p[15]+2]++,p=>p[p[15]+11]=2,
  p=>p[p[15]+32]=0,p=>p[p[15]+33]=4326,p=>p[p[15]+36]=0,
  p=>p[p[15]+34]=1,p=>p[p[15]+37]=1,p=>p[p[15]+38]=1,
  p=>p[p[15]+4]=Infinity,p=>p[16]=11,p=>p[p.length-1]=-6]){
  const p=packet();change(p);assert.throws(()=>assertSinglePointReliefPacket(p));
 }
 const p=packet();assert.throws(()=>assertSinglePointReliefPacket(new Float32Array([...p,0])));
 assert.throws(()=>assertSinglePointReliefPacket(Array.from(p)));
 if(typeof SharedArrayBuffer!=='undefined')assert.throws(()=>assertSinglePointReliefPacket(new Float32Array(new SharedArrayBuffer(p.byteLength))));
});
