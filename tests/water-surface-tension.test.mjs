import test from 'node:test';
import assert from 'node:assert/strict';
import { packSurfaceTensionParameters, surfaceTensionReference } from '../engine/water/surface-tension-reference.mjs';
import { makeSurfaceTensionFixtures, validateSurfaceTensionResults } from '../native/tools/liquid-surface-tension-fixture.mjs';

const options = { h: .016, mass: .000512, sigma: .0728, normalThreshold: .001 };
const packed = points => new Float32Array(points.flatMap(p => [...p,1]));
test('CSF pair forces attract and balance; isolated/disabled forces are zero', () => {
  const pair = surfaceTensionReference(packed([[-.004,0,0],[.004,0,0]]),options);
  assert.ok(pair.acceleration[0] > 0);
  assert.equal(pair.acceleration[0],-pair.acceleration[4]);
  assert.deepEqual(pair.netForce,[0,0,0]);
  assert.deepEqual(Array.from(surfaceTensionReference(packed([[0,0,0]]),options).acceleration),[0,0,0,0]);
  assert.ok(surfaceTensionReference(packed([[-.004,0,0],[.004,0,0]]),{...options,sigma:0}).acceleration.every(n => n===0));
});
test('CSF uses sigma N/m and geometric scaling, not arbitrary per-step displacement', () => {
  const p = packed([[-.004,0,0],[.004,0,0]]), a = surfaceTensionReference(p,options).acceleration[0];
  const twiceSigma = surfaceTensionReference(p,{...options,sigma:options.sigma*2}).acceleration[0];
  assert.ok(Math.abs(twiceSigma/a-2) < 1e-12);
  const scaled = surfaceTensionReference(packed([[-.008,0,0],[.008,0,0]]),{...options,h:options.h*2,mass:options.mass*8,normalThreshold:options.normalThreshold/2});
  assert.ok(Math.abs(scaled.acceleration[0]/a-.25) < 1e-12);
});
test('CSF prototype exposes asymmetric momentum drift rather than hiding it', () => {
  const r = surfaceTensionReference(packed([[0,0,0],[.007,0,0],[0,.010,0]]),options);
  assert.ok(Math.hypot(...r.netForce) > 1e-6);
});
test('CSF validates packed inputs, parameter units and bounded work', () => {
  assert.equal(packSurfaceTensionParameters(2,options).byteLength,32);
  assert.throws(() => surfaceTensionReference(packed([[0,0,0],[.001,0,0]]),{...options,maxVisits:1}), /budget/);
  assert.throws(() => surfaceTensionReference(new Float32Array([0,0,0]),options), /particles/);
  for (const change of [{ h:0 },{ mass:-1 },{ sigma:-1 },{ normalThreshold:-1 },{ sigma:Infinity }]) {
    assert.throws(() => packSurfaceTensionParameters(2,{...options,...change}), /scalar/);
  }
});

test('CSF fixture validator rejects missing execution, wrong force signs and partial rollback', () => {
  const f=makeSurfaceTensionFixtures();
  const results=f.map(c => ({name:c.name,actual:[...c.expected],status:c.expectFailure?[1,0,0,0]:[0,c.uniformWords[0],c.uniformWords[0]**2,c.uniformWords[0]]}));
  assert.equal(validateSurfaceTensionResults(f,results).cases,15);
  const wrong=structuredClone(results);wrong[1].actual[0]*=-1;
  assert.throws(() => validateSurfaceTensionResults(f,wrong), /acceleration/);
  const partial=structuredClone(results);partial[f.findIndex(c => c.expectFailure)].actual[0]+=1;
  assert.throws(() => validateSurfaceTensionResults(f,partial), /rollback/);
  const missing=structuredClone(results);missing[1].status[3]=0;
  assert.throws(() => validateSurfaceTensionResults(f,missing), /counters/);
  const skipped=structuredClone(results);skipped[1].status[2]=0;
  assert.throws(() => validateSurfaceTensionResults(f,skipped), /counters/);
});
