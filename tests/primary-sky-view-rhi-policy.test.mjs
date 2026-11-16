import test from 'node:test';
import assert from 'node:assert/strict';
import {readPrimarySkyViewRhiMode as read} from '../tools/helpers/primary-sky-view-rhi-policy.mjs';
const enabled={AIR_PRIMARY_SKY_VIEW_RHI:'1'},pair={...enabled,AIR_PRIMARY_SKY_VIEW_PAIR_RHI:'1'};
test('camera residency is allowed only in the explicit isolated paired route',()=>{
  assert.deepEqual(read({}),{enabled:false,pair:false,cameraResidency:false});
  assert.equal(read({...pair,AIR_ROCKET_CAMERA_RESIDENCY:'1'}).cameraResidency,true);
  assert.throws(()=>read({...enabled,AIR_ROCKET_CAMERA_RESIDENCY:'1'}),/isolated/);
  assert.throws(()=>read({...pair,AIR_SOME_OTHER_CANDIDATE:'1'}),/isolated/);
  assert.throws(()=>read({AIR_PRIMARY_SKY_VIEW_PAIR_RHI:'1'}),/requires/);
  assert.equal(read({AIR_SOME_OTHER_CANDIDATE:'1'}).enabled,false);
});
test('flags fail closed on malformed values without mutating caller environment',()=>{
  for(const key of ['AIR_PRIMARY_SKY_VIEW_RHI','AIR_PRIMARY_SKY_VIEW_PAIR_RHI','AIR_ROCKET_CAMERA_RESIDENCY'])
    for(const value of ['true','',1,true])assert.throws(()=>read({[key]:value}),/Invalid/);
  const env=Object.freeze({...pair,AIR_PIPELINE_TIMING:'1'});assert.equal(read(env).pair,true);
});
