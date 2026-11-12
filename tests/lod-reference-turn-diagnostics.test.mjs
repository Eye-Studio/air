import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyReferenceTurn,diagnoseRetainedReferenceTurns} from '../tools/lod-reference-turn-diagnostics.mjs';

test('reference diagnosis separates a real turning segment from one-sided brackets',()=>{
  const c={cameraPosition:[0,0,0],bodyCenter:[0,-100,0],bodyRadius:100,cameraHeight:0,
    origin:[-10,0,0],direction:[1,0,0],t0:0,t1:20};
  assert.equal(classifyReferenceTurn(c),'turning');
  assert.equal(classifyReferenceTurn({...c,t1:5}),'sameSign');
  assert.equal(classifyReferenceTurn({...c,t0:15}),'sameSign');
  assert.equal(classifyReferenceTurn({...c,t0:10,t1:10}),'ambiguous');
  assert.equal(classifyReferenceTurn({...c,direction:[0,0,0]}),'ambiguous');
});

test('retained derivative refusals include real turning and same-sign reference cohorts',()=>{
  const report=diagnoseRetainedReferenceTurns();
  assert.deepEqual(report.counts,{turning:560,sameSign:82,ambiguous:1});
  assert.match(report.scope,/not continuous GPU/);
});
