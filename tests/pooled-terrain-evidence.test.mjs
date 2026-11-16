import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('pooled receipt prepares16 finite-sample tiles without raising global budgets',()=>{
  const r=JSON.parse(readFileSync(new URL('../docs/evidence/pooled-terrain-preparation-20261116.json',import.meta.url)));
  assert.equal(r.preparedTiles,16);assert.deepEqual(r.missing,[]);assert.equal(r.attempts,16);
  assert.deepEqual(r.budget,{maxSampleCalls:250000,maxTriangles:32768});
  assert.equal(r.totalSampleCalls,64317);assert.equal(r.outputTriangles,4546);
  assert.equal(r.totalTriangleAllowanceCharged,32768);assert.equal(r.completedHoldoutSamples,13638);
  assert.equal(r.totalRounds,50);assert.equal(r.totalRoundAllowance,128);
  let calls=0;
  for(const row of r.rows){
    assert.equal(row.sampleCallAllowance,Math.floor((250000-calls)/(16-row.index)));
    assert.ok(row.sampleCalls<=row.sampleCallAllowance);calls+=row.sampleCalls;
    assert.equal(row.triangleAllowanceCharged,2048);assert.ok(row.outputTriangles<=2048);
    assert.equal(row.validation.aboveTarget,0);assert.ok(row.validation.maxNormalizedResidual<=1);
  }
  assert.equal(calls,r.totalSampleCalls);assert.equal(r.rows[9].sampleCalls,27499);
  for(const key of ['runtimeAdmitted','seamsAccepted','coverageAccepted','continuousAccepted',
    'firstRootAccepted','physicsAccepted','gpuCertified','fpsAccepted','ordinaryAccepted'])assert.equal(r[key],false);
});
