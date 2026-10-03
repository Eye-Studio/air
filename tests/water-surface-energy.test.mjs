import test from 'node:test';
import assert from 'node:assert/strict';
import { packSurfaceEnergyParameters, surfaceEnergyReference } from '../engine/water/surface-energy-reference.mjs';
import { makeSurfaceEnergyFixtures, validateSurfaceEnergyResults } from '../native/tools/liquid-surface-energy-fixture.mjs';

const options = { spacing: 0.008, mass: 0.000512, sigma: 0.0728 };
const asymmetric = new Float64Array([0,0,0,0, 0.007,0,0,0, 0,0.010,0.004,0]);
const close = (a,b,tolerance = 1e-10) => assert.ok(Math.abs(a-b) <= tolerance, `${a} != ${b}`);

test('pair matches closed-form cubic kernel and independently anchored area energy', () => {
  const s = Math.fround(options.spacing), sigma = Math.fround(options.sigma), epsilon = Math.fround(0.05);
  const result = surfaceEnergyReference(new Float64Array([-s/2,0,0,0,s/2,0,0,0]),options);
  // q=1/3: shape=5/9; self+neighbor density=112/(243*pi).
  const c = 1-112/(243*Math.PI), weight = c/Math.hypot(c,epsilon);
  const expectedEnergy = sigma*Math.PI*s*s/2*(Math.hypot(c,epsilon)-epsilon);
  const expectedForce = 8*sigma*s*weight/81;
  result.contribution.forEach(v => close(v,c,1e-14));
  close(result.energy,expectedEnergy,1e-18);
  close(result.force[0],expectedForce,1e-18); close(result.force[4],-expectedForce,1e-18);
});

test('surface energy is attractive and conserves linear/angular momentum without correction', () => {
  const result = surfaceEnergyReference(asymmetric,options);
  assert.ok(result.force[0] > 0 && result.force[1] > 0);
  assert.ok(result.energy > 0);
  for (const v of [...result.netForce,...result.torque]) close(v,0,1e-17);
});

test('analytic force is the negative independent finite-difference energy derivative', () => {
  const result = surfaceEnergyReference(asymmetric,options), step = 1e-7;
  for (let i = 0; i < asymmetric.length; i++) {
    if (i % 4 === 3) continue;
    const plus = asymmetric.slice(), minus = asymmetric.slice();
    plus[i] += step; minus[i] -= step;
    const derivative = (surfaceEnergyReference(plus,options).energy-surfaceEnergyReference(minus,options).energy)/(2*step);
    close(result.force[i],-derivative,1e-10);
  }
});

test('surface energy translation, rotation, permutation and SI scale invariants', () => {
  const original = surfaceEnergyReference(asymmetric,options);
  const moved = asymmetric.map((v,i) => i%4===0 ? v+2 : i%4===1 ? v-1 : v);
  const rotated = asymmetric.slice();
  for (let i = 0; i < rotated.length; i += 4) { rotated[i] = -asymmetric[i+1]; rotated[i+1] = asymmetric[i]; }
  const r = surfaceEnergyReference(rotated,options), t = surfaceEnergyReference(moved,options);
  const doubled = asymmetric.map((v,i) => i%4===3 ? v : v*2);
  const d = surfaceEnergyReference(doubled,{...options,spacing:options.spacing*2,mass:options.mass*8});
  close(r.energy,original.energy); close(t.energy,original.energy); close(d.energy,original.energy*4);
  for (let i = 0; i < asymmetric.length; i += 4) {
    close(r.force[i],-original.force[i+1]); close(r.force[i+1],original.force[i]);
  }
  original.acceleration.forEach((v,i) => { close(t.acceleration[i],v); close(d.acceleration[i],v/4); });
  const reordered = new Float64Array([...asymmetric.slice(8),...asymmetric.slice(0,8)]);
  const p = surfaceEnergyReference(reordered,options);
  for (let i = 0; i < 3; i++) for (let k = 0; k < 4; k++) close(p.force[i*4+k],original.force[((i+2)%3)*4+k]);
});

test('zero sigma, coincident particles and separated particles have zero force', () => {
  for (const [positions,settings] of [[asymmetric,{...options,sigma:0}],
    [new Float32Array(8),options],[new Float32Array([0,0,0,0,1,0,0,0]),options]]) {
    assert.ok(surfaceEnergyReference(positions,settings).force.every(v => v === 0));
  }
});

test('compressed interior suppresses interface forces rather than mean-subtracting', () => {
  const cloud = new Float32Array(32*4);
  for (let i = 0; i < 32; i++) cloud[i*4] = (i-16)*1e-5;
  const r = surfaceEnergyReference(cloud,options);
  assert.ok(r.contribution.every(v => v < 0));
  assert.ok(r.weight.every(v => v === 0)); assert.ok(r.force.every(v => v === 0)); close(r.energy,0);
});

test('surface energy rejects invalid scalar/count/local coordinate contracts', () => {
  for (const patch of [{spacing:0},{mass:-1},{sigma:-1},{epsilon:0},{epsilon:NaN},{spacing:1e-50}])
    assert.throws(() => packSurfaceEnergyParameters(3,{...options,...patch}));
  assert.throws(() => surfaceEnergyReference(asymmetric,{...options,maxVisits:2}));
  assert.throws(() => surfaceEnergyReference(new Float32Array([4097,0,0,0]),options));
  assert.throws(() => packSurfaceEnergyParameters(513,options));
  const words = packSurfaceEnergyParameters(3,options);
  assert.equal(words.length,12); assert.deepEqual([...words.slice(8)],[0,0,0,0]);
});

test('GPU fixture validator checks momentum independently of component agreement', () => {
  const fixtures = makeSurfaceEnergyFixtures();
  const results = fixtures.map(f => ({name:f.name,actual:f.expected.map(Math.fround),
    status:f.expectFailure ? [1,0,0,0] : [0,f.uniformWords[0],f.uniformWords[0]**2,f.uniformWords[0]]}));
  assert.equal(validateSurfaceEnergyResults(fixtures,results).cases,fixtures.length);
  const index = fixtures.findIndex(f => f.name==='energy-asymmetric');
  for (let i=0;i<fixtures[index].uniformWords[0];i++) results[index].actual[i*4] += 8e-6;
  assert.throws(() => validateSurfaceEnergyResults(fixtures,results),/momentum or torque drift/);
});

test('GPU fixture validator rejects modified inactive tail and partial rollback', () => {
  const fixtures = makeSurfaceEnergyFixtures();
  const results = fixtures.map(f => ({name:f.name,actual:f.expected.map(Math.fround),
    status:f.expectFailure ? [1,0,0,0] : [0,f.uniformWords[0],f.uniformWords[0]**2,f.uniformWords[0]]}));
  const tail = fixtures.findIndex(f => f.name==='energy-success-tail');
  results[tail].actual[8] += 1;
  assert.throws(() => validateSurfaceEnergyResults(fixtures,results),/inactive tail modified/);
  results[tail].actual = [...fixtures[tail].expected];
  const failure = fixtures.findIndex(f => f.name==='energy-full-tail-rollback');
  results[failure].actual[results[failure].actual.length-1] += 1;
  assert.throws(() => validateSurfaceEnergyResults(fixtures,results),/partial rollback/);
});
