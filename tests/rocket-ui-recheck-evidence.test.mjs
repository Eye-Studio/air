import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {summarizeOrdinaryRocketProfile} from '../tools/helpers/ordinary-rocket-profile.mjs';

test('actual November14 night Rocket observation remains GPU-limited evidence, not acceptance', async()=>{
  const raw=JSON.parse(await readFile(new URL('../docs/evidence/rocket-ui-recheck-20261114/diagnostics.json',import.meta.url),'utf8'));
  const result=summarizeOrdinaryRocketProfile(raw);
  assert.equal(raw.timestamp,'2026-11-13T23:55:11.720Z');
  assert.equal(result.classification,'final-cohort');
  assert.equal(result.performanceAccepted,false);
  assert.equal(result.wholeGPU.count,120);
  assert.equal(result.wholeGPU.median,57.99936);
  assert.equal(result.passes['pro-atmosphere'].median,23.068672);
  assert.ok(result.CPU.median<2);
  assert.equal(result.context.renderWidth,788);
  assert.equal(result.context.renderHeight,559);
  assert.equal(result.context.viewReliefSchema,4);
  assert.ok(result.solarGeometry.zenithCosine<-.39);
  assert.equal(result.readiness.finalCohort,true);
  assert.equal(result.observationOnly,true);
});
