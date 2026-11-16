import test from 'node:test';
import assert from 'node:assert/strict';
import { createExactShadowRefitCache } from '../engine/character/exact-shadow-refit-cache.mjs';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';

const inputs = () => [new Float32Array([0,0,0,1,0,0,0,1,0]), new Float32Array(6), new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])];

test('exact copies hit; in-place pose, UV and rebasing changes miss', () => {
  let calls=0;
  const cache=createExactShadowRefitCache(()=>({call:++calls}));
  const values=inputs();
  const first=cache.refit(...values);
  assert.equal(cache.refit(...values.map(v=>v.slice())),first);
  for(const value of values){value[0]+=1;cache.refit(...values);}
  assert.equal(calls,4);
  values[0][1]=-0;
  cache.refit(...values);
  assert.equal(calls,5);
  cache.invalidate();cache.refit(...values);
  assert.equal(calls,6);
});

test('failed refit invalidates previous borrowed packet', () => {
  const packet={value:0};let calls=0;
  const cache=createExactShadowRefitCache(p=>{
    calls++;packet.value=p[0];if(p[0]===9)throw Error('partial write');return packet;
  });
  const values=inputs();cache.refit(...values);
  values[0][0]=9;
  assert.throws(()=>cache.refit(...values),/partial write/);
  values[0][0]=0;cache.refit(...values);
  assert.equal(packet.value,0);assert.equal(calls,3);
});

test('real BVH bytes match uncached refit after hits and mutations', () => {
  const values=inputs();const indices=new Uint32Array([0,1,2]);
  const raw=createCharacterShadowBvh(values[0],indices);
  const owned=createCharacterShadowBvh(values[0],indices);
  const cache=createExactShadowRefitCache((...args)=>owned.refit(...args));
  for(let frame=0;frame<8;frame++){
    if(frame===3)values[0][2]=0.25;
    if(frame===5)values[2][12]=100000;
    if(frame===6)values[1][0]=0.75;
    assert.deepEqual(cache.refit(...values).data,raw.refit(...values).data);
  }
  assert.ok(cache.getStats().hits>0);
});

test('non-Float32 inputs never bypass callback validation', () => {
  let calls=0;const cache=createExactShadowRefitCache(()=>++calls);
  const values=inputs();values[2]=Array.from(values[2]);
  cache.refit(...values);cache.refit(...values);
  assert.equal(calls,2);
});
