import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('full changed-mesh census retains one training failure and all source-call debits',()=>{
  const r=JSON.parse(readFileSync(new URL('../docs/evidence/conforming-terrain-field-validation-20261116.json',import.meta.url)));
  assert.equal(r.status,'finite-sample-failed');assert.equal(r.triangles,4664);
  assert.equal(r.newSourceQueries,4664*16);assert.equal(r.originalPreparationCalls,64317);
  assert.equal(r.totalSourceCalls,138941);assert.ok(r.totalSourceCalls<=r.maxSourceCalls);
  assert.equal(r.trainingSamples,4664*13);assert.equal(r.holdoutSamples,4664*3);
  assert.equal(r.faces.length,4664);assert.equal(r.failures.length,1);
  assert.equal(r.trainingFailedFaces,1);assert.equal(r.holdoutFailedFaces,0);
  assert.equal(r.faces.reduce((s,f)=>s+f.trainingFailures,0),r.trainingFailures);
  assert.equal(r.faces.reduce((s,f)=>s+f.holdoutFailures,0),0);
  const failure=r.failures[0],face=r.faces[failure.face];
  assert.equal(failure.face,1492);assert.equal(failure.sample,5);assert.equal(failure.phase,'training');
  assert.equal(face.inputTile,7);assert.equal(face.inputTriangle,137);assert.equal(face.limitMeters,1);
  assert.equal(failure.thresholdMeters,.8);assert.ok(failure.residualMeters>.8&&failure.residualMeters<1);
  assert.equal(r.allSamplesEvaluated,true);assert.equal(r.inheritedLimitsUsed,false);
  assert.equal(r.currentLimitsRecomputed,true);assert.equal(r.preparationRuns,0);
  for(const key of ['runtimeAdmitted','continuousAccepted','firstRootAccepted','physicsAccepted','gpuCertified','fpsAccepted'])assert.equal(r[key],false);
});
