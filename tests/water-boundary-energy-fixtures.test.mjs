import test from 'node:test';
import assert from 'node:assert/strict';
import {createBoundaryEnergyFixtures,validateBoundaryEnergyResult} from './boundary-energy-fixtures.mjs';
import {packBoundaryEnergyParameters} from '../engine/water/boundary-energy-parameters.mjs';

test('boundary GPU uniform ABI is64B with explicit phase counts and SI coefficients',()=>{
  const f=createBoundaryEnergyFixtures()[0];
  assert.equal(f.uniform.byteLength,64);
  assert.deepEqual([...f.uniform.slice(0,4)],[3,2,512,0]);
  assert.deepEqual([...f.uniform.slice(12)],[0,0,0,0]);
  assert.equal(new Float32Array(f.uniform.buffer)[8],Math.fround(.0728));
  for(const counts of [[513,0],[-1,0],[0,.5],[300,300]])
    assert.throws(()=>packBoundaryEnergyParameters(...counts,{spacing:.008,epsilon:.05,gammaFV:0,gammaFB:0,gammaBV:0,gammaBF:0}));
});
test('boundary GPU fixture validator accepts CPU-rounded references and whole rollback',()=>{
  const fixtures=createBoundaryEnergyFixtures();assert.equal(fixtures.length,26);
  for(const f of fixtures)validateBoundaryEnergyResult(f,Float32Array.from(f.expected),
    new Uint32Array(f.expectFailure?[1,f.name==='force-overflow-rollback'?f.total:0,0,0]:[0,f.total,f.total**2,f.total]));
});
test('boundary GPU validator rejects omitted reactions, tail writes and partial rollback',()=>{
  const fixtures=createBoundaryEnergyFixtures(),f=fixtures[0],status=new Uint32Array([0,f.total,f.total**2,f.total]);
  const noReaction=f.expected.slice();noReaction.fill(0,f.countF*4,f.total*4);
  assert.throws(()=>validateBoundaryEnergyResult(f,noReaction,status),/force mismatch|drift/);
  const tail=f.expected.slice();tail[tail.length-1]=0;
  assert.throws(()=>validateBoundaryEnergyResult(f,tail,status),/tail/);
  const failed=fixtures.find(f=>f.expectFailure),partial=failed.expected.slice();partial[0]=0;
  assert.throws(()=>validateBoundaryEnergyResult(failed,partial,new Uint32Array([1,0,0,0])),/rollback/);
  const tiny=fixtures.find(f=>f.name==='amplified-area-small-scale'),zero=tiny.expected.slice();
  zero.fill(0,0,tiny.total*4);
  assert.throws(()=>validateBoundaryEnergyResult(tiny,zero,
    new Uint32Array([0,tiny.total,tiny.total**2,tiny.total])),/force mismatch/);
});
