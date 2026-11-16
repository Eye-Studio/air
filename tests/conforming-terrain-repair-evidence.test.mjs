import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('one-shot repair passes all finite stencils with the failed census still debited',()=>{
  const r=JSON.parse(readFileSync(new URL('../docs/evidence/conforming-terrain-centroid-repair-20261116.json',import.meta.url)));
  const {repair,validation:v,failedCensus:old}=r;
  assert.equal(r.status,'finite-sample-passed-reference-only');
  assert.deepEqual(repair.selectedFaces,[1492]);assert.equal(repair.attempt,1);
  assert.equal(repair.actualSolveQueries,2);assert.equal(repair.solves.length,1);
  assert.ok(Math.abs(repair.solves[0].fieldAtSolvedWorldPosition)<=1e-4);
  assert.equal(repair.oldFaces,4664);assert.equal(repair.newFaces,4666);
  assert.equal(repair.originalVerticesUnchanged,true);assert.equal(repair.originalEdgesUnchanged,true);
  assert.equal(v.triangles,4666);assert.equal(v.newSourceQueries,4666*16);
  assert.equal(v.totalSourceCalls,64317+old.newSourceQueries+2+v.newSourceQueries);
  assert.equal(v.totalSourceCalls,213599);assert.ok(v.totalSourceCalls<=250000);
  assert.equal(v.trainingFailures,0);assert.equal(v.holdoutFailures,0);assert.deepEqual(v.failures,[]);
  assert.equal(v.faces.length,4666);assert.ok(v.faces.every(f=>f.trainingFailures===0&&f.holdoutFailures===0));
  assert.equal(v.inputHashes.fieldGeometrySHA256,repair.newFieldGeometrySHA256);
  assert.equal(old.inputHashes.fieldGeometrySHA256,repair.oldFieldGeometrySHA256);
  assert.equal(v.extraDebits.failedCensus.sourceQueries,old.newSourceQueries);
  for(const key of ['runtimeAdmitted','continuousAccepted','firstRootAccepted','physicsAccepted','gpuCertified','fpsAccepted'])assert.equal(v[key],false);
});
