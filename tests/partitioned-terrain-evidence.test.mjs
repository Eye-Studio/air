import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';
const d=JSON.parse(readFileSync(new URL('../docs/evidence/partitioned-terrain-preparation-20261116.json',import.meta.url),'utf8'));
test('actual partition receipt accounts for failed work and preserves the original view policy',()=>{
  assert.equal(d.viewKey,createTerrainViewError(d.view).viewKey);
  assert.equal(d.attempts,16);assert.equal(d.rows.length,16);
  assert.equal(d.totalSampleCalls,d.rows.reduce((n,r)=>n+r.sampleCalls,0));
  assert.equal(d.totalSampleCalls,52443);assert.ok(d.totalSampleCalls<=d.budget.maxSampleCalls);
  assert.equal(d.totalTriangleAllowanceCharged,32768);
  assert.equal(d.totalTriangleAllowanceCharged,d.rows.reduce((n,r)=>n+r.triangleAllowanceCharged,0));
  assert.equal(d.outputTriangles,d.rows.reduce((n,r)=>n+r.outputTriangles,0));
  assert.equal(d.outputTriangles,2685);
  assert.equal(d.completedHoldoutSamples,d.rows.reduce((n,r)=>n+(r.validation?.samples??0),0));
  assert.equal(d.completedHoldoutSamples,8055);
  assert.equal(d.totalRounds,d.rows.reduce((n,r)=>n+r.completedRounds,0));
  assert.equal(d.totalRounds,47);assert.equal(d.totalRoundAllowance,128);
  for(const r of d.rows){assert.ok(r.sampleCalls<=15625);assert.ok(r.completedRounds<=8);}
});
test('partial receipt does not confuse successful tiles with screen coverage or continuous geometry',()=>{
  const ready=d.rows.filter(r=>r.successful);assert.equal(ready.length,15);
  assert.deepEqual(d.missing,[{index:9,row:2,column:1,status:'budget-exhausted',reason:'sample-calls'}]);
  assert.equal(d.rows[9].sampleCalls,15625);assert.equal(d.rows[9].outputTriangles,0);
  assert.equal(d.rows[9].validation,null);
  for(const r of ready){assert.equal(r.validation.aboveTarget,0);assert.ok(r.validation.maxNormalizedResidual<=1);}
  assert.equal(ready.reduce((n,r)=>n+r.tile.metadata.minimumLimitTriangles,0),57);
  assert.ok(ready.some(r=>r.tile.metadata.minimumErrorLimitMeters===1),'Many accepted tiles use the coarsened offscreen limit');
  for(const key of ['runtimeAdmitted','seamsAccepted','coverageAccepted','continuousAccepted','firstRootAccepted','physicsAccepted','gpuCertified','fpsAccepted','ordinaryAccepted'])
    assert.equal(d[key],false);
});
