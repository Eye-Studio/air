import test from 'node:test';
import assert from 'node:assert/strict';
import { createSparseRayFixtures, packSparseRayFixture } from './sparse-ray-fixtures.mjs';
import { intersectSparseLiquidRay } from '../engine/water/sparse-liquid-ray-reference.mjs';

test('GPU ray fixtures use complete canonical publications and actual f32 rays',()=>{
  const fixtures=createSparseRayFixtures();
  assert.equal(fixtures.length,13);
  assert.equal(fixtures.reduce((n,f)=>n+f.rays.length,0),22);
  assert.equal(fixtures.find(f=>f.name==='singleton-tile-endpoint').expected[0].hit,false);
  for(const fixture of fixtures)for(const expected of fixture.expected)assert.equal(expected.valid,true,fixture.name);
  assert.equal(fixtures.find(f=>f.name==='plane-entry-exit').expected[0].t,1.5);
  const cubic=fixtures.find(f=>f.name==='cubic-three-roots');
  assert.deepEqual(cubic.expected.map(e=>e.t),[.25,.5,.75]);
  assert.equal(fixtures.find(f=>f.name==='positive-boundary-start').expected[0].t,.25);
  assert.equal(fixtures.find(f=>f.name==='near-hit-before-uncertainty').expected[0].t,.5);
});

test('rounded tMax containment does not certify absence of a hidden crossing',()=>{
  const pitch=2**-104;
  const field=packSparseRayFixture([{xyz:[0,0,0],phi:x=>x-pitch/2}],{pitch});
  const result=intersectSparseLiquidRay(field.words,{status:field.status,
    origin:[-(1+2**-51),pitch/4,pitch/4],direction:[1+2**-52,0,0],tMin:0,tMax:1+2**-52});
  assert.equal(result.valid,false);assert.equal(result.exhausted,false);
});

test('nonrepresentable sign-changing roots retain a certified bracket',()=>{
  const field=packSparseRayFixture([{xyz:[0,0,0],phi:x=>3*x-1}]);
  const result=intersectSparseLiquidRay(field.words,{status:field.status,
    origin:[0,.25,.25],direction:[1,0,0],tMin:0,tMax:1});
  assert.equal(result.valid,true);assert.equal(result.hit,true);
  assert.ok(Math.abs(result.t-1/3)<Number.EPSILON);
});
