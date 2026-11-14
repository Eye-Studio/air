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

test('current-source startup capture records sequential progress, not final FPS acceptance',async()=>{
  const raw=JSON.parse(await readFile(new URL('../docs/evidence/rocket-ui-recheck-20261114/current-source-compiling.json',import.meta.url),'utf8'));
  const result=summarizeOrdinaryRocketProfile(raw),preparation=raw.renderer.reliefSource.preparation;
  assert.equal(result.classification,'pending');
  assert.equal(result.context.viewReliefSchema,3);
  assert.equal(result.context.reliefState,'compiling');
  const direct=preparation.find(p=>p.id==='directLighting'),glass=preparation.find(p=>p.id==='glassPrepare');
  assert.equal(direct.state,'ready');assert.ok(direct.preparationMs>119000&&direct.preparationMs<120000);
  assert.equal(glass.state,'ready');assert.ok(glass.preparationMs>47000&&glass.preparationMs<48000);
  assert.equal(preparation.find(p=>p.id==='glassLighting').state,'preparing');
  assert.equal(result.performanceAccepted,false);
});

test('ready current-source detailed bank retains the unresolved GPU and startup costs',async()=>{
  const raw=JSON.parse(await readFile(new URL('../docs/evidence/rocket-ui-recheck-20261114/current-source-ready.json',import.meta.url),'utf8'));
  const result=summarizeOrdinaryRocketProfile(raw);
  assert.equal(result.classification,'final-cohort');assert.equal(result.context.viewReliefSchema,4);
  assert.equal(result.wholeGPU.count,120);assert.equal(result.wholeGPU.median,60.555264);
  assert.equal(result.passes['pro-atmosphere'].median,26.279936);
  assert.equal(result.performanceAccepted,false);
  const rows=raw.renderer.reliefSource.preparation;assert.ok(rows.every(r=>r.state==='ready'));
  assert.ok(rows.find(r=>r.id==='glassLighting').preparationMs>170000);
  assert.ok(rows.find(r=>r.id==='specularLighting').preparationMs>165000);
});
