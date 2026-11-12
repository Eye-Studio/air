import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseParentLongitudePointBounds} from '../tools/parent-longitude-point-bounds.mjs';
test('retained unknown-wide samples all have enclosing singleton source bounds and real-reference comparisons',()=>{
  const r=diagnoseParentLongitudePointBounds();
  assert.equal(r.archive,'5ef07306dc7f4fc201af728509fc00ed485f4ea9602f419975acd28b2c91c90e');
  assert.deepEqual(r.original,{samples:12305,bounded:9575,unknown:2730,angleControls:48});
  assert.deepEqual(r.wideUnknownContexts,{'Height polynomial weights must be within [-.25,1.25]':273,'Fine support boundary crossing':273});
  assert.equal(r.refinedSamples,2730);assert.equal(r.bounded,2730);assert.equal(r.unknown,0);assert.deepEqual(r.reasons,{});
  assert.equal(r.sampledReference.bounded,12305);assert.equal(r.sampledReference.unknown,0);
  assert.ok(r.sampledReference.maxDistanceUpperM>.015&&r.sampledReference.maxDistanceUpperM<.016);
  assert.equal(r.sampledReference.worst.case,11158);assert.equal(r.sampledReference.worst.t,222750);
  assert.deepEqual(r.sampledReference.reasons,{});
});
