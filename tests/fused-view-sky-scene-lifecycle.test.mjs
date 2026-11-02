import test from 'node:test';
import assert from 'node:assert/strict';
import {retireFusedSceneResources} from './helpers/fused-view-sky-scene.mjs';

test('runner failure still drains pending maps and retires owned probe/field',async()=>{
  let release;const events=[];
  const flight=new Promise(resolve=>{release=resolve;});
  const failure=Error('lost queue');
  const done=retireFusedSceneResources({runner:{dispose:async()=>{events.push('runner');throw failure;}},
    flights:new Set([flight]),pendingProbe:{buffer:{destroy(){events.push('probe');}}},
    field:{dispose:async()=>{events.push('field');}}});
  await Promise.resolve();assert.deepEqual(events,['runner']);
  release();await assert.rejects(done,error=>error===failure);
  assert.deepEqual(events,['runner','probe','field']);
});
test('failed readback retirement does not skip field cleanup',async()=>{
  let retired=0;
  await retireFusedSceneResources({runner:{dispose:async()=>{}},flights:new Set([Promise.reject(Error('map failed'))]),
    pendingProbe:null,field:{dispose:async()=>{retired++;}}});
  assert.equal(retired,1);
});
test('probe destruction failure still retires the field',async()=>{
  let retired=0;
  await assert.rejects(retireFusedSceneResources({runner:{dispose:async()=>{}},flights:new Set(),
    pendingProbe:{buffer:{destroy(){throw Error('probe failed');}}},field:{dispose:async()=>{retired++;}}}),/probe failed/);
  assert.equal(retired,1);
});
