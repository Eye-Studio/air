import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCohesionFixtures, validateCohesionResults } from '../native/tools/liquid-cohesion-fixture.mjs';
import { buildGlassFluidSequence } from '../native/tools/glass-fluid-sequence.mjs';

function mockResults(fixtures) {
  return fixtures.map(f => {
    const n=f.positions.length/4,energyFailure=f.expectFailure&&f.failDensityIteration===undefined;
    return {name:f.name,actual:[...f.expected],vesselActual:[...f.vesselState],status:[f.expectFailure?1:0,0,0,0],
      surfaceStatus:energyFailure?[1,0,0,0]:[0,n,n*n,n]};
  });
}

test('cohesion contracts cover moving input, exact pause and late failure after successful energy', () => {
  const fixtures=makeCohesionFixtures(),results=mockResults(fixtures);
  assert.equal(validateCohesionResults(fixtures,results).cases,7);
  const paused=fixtures.find(f => f.name==='cohesion-paused');
  assert.deepEqual(paused.expected,[...paused.positions,...paused.velocities]);
  assert.ok(paused.velocities.some(v => v!==0));
  assert.equal(fixtures.find(f => f.name==='cohesion-late-density-rollback').failDensityIteration,1);
});

test('cohesion validator rejects missing vessel rollback and kicked-velocity publication on failure', () => {
  const fixtures=makeCohesionFixtures(),results=mockResults(fixtures);
  const late=fixtures.findIndex(f => f.name==='cohesion-late-density-rollback');
  results[late].vesselActual=[];
  assert.throws(() => validateCohesionResults(fixtures,results),/layout/);
  results[late].vesselActual=[...fixtures[late].vesselState];
  results[late].actual[fixtures[late].positions.length]+=1e-6;
  assert.throws(() => validateCohesionResults(fixtures,results),/full rollback/);
});

test('cohesion validator rejects disabled force and fabricated successful energy counters', () => {
  const fixtures=makeCohesionFixtures(),results=mockResults(fixtures);
  results[0].actual=[...fixtures[0].positions,...fixtures[0].velocities];
  assert.throws(() => validateCohesionResults(fixtures,results),/mismatch/);
  results[0].actual=[...fixtures[0].expected];
  results[0].surfaceStatus[2]=0;
  assert.throws(() => validateCohesionResults(fixtures,results),/execution/);
});

test('sequence surface energy is opt-in and packets match authored mass/particle count', () => {
  const disabled=buildGlassFluidSequence({frames:2});
  assert.ok(disabled.cases.every(c => !Object.hasOwn(c,'surfaceEnergyWords')));
  const enabled=buildGlassFluidSequence({frames:2,surfaceEnergy:true});
  for (const c of enabled.cases) {
    assert.equal(c.surfaceEnergyWords.length,12);assert.equal(c.surfaceEnergyWords[0],enabled.scene.count);
    const parameters=new Float32Array(new Uint32Array(c.surfaceEnergyWords).buffer);
    assert.equal(parameters[5],Math.fround(enabled.scene.density.mass));
    assert.ok(Math.abs(parameters[4]**3-enabled.scene.density.mass/enabled.scene.density.restDensity)<1e-12);
  }
  enabled.cases[0].surfaceEnergyWords[0]=0;
  assert.equal(enabled.cases[1].surfaceEnergyWords[0],enabled.scene.count);
  assert.throws(() => buildGlassFluidSequence({frames:1,surfaceEnergy:{}}),/boolean/);
});
