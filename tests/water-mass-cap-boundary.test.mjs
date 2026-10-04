import test from 'node:test';
import assert from 'node:assert/strict';
import {createMassCapBoundaryFixtures,massCapBoundaryReference,validateMassCapBoundaryResult} from '../engine/water/mass-cap-boundary-reference.mjs';
test('independent boundary oracle covers exact sphere/floor directional starts',()=>{
  const fixtures=createMassCapBoundaryFixtures();assert.equal(fixtures.length,83);
  for(const f of fixtures){
    if(f.uncertain)continue;const r=massCapBoundaryReference(f.input,f.anchor);assert.equal(r.valid,true,f.name);
    const packet=r.hit?new Float32Array([1,1,1,0,r.enter,r.exit,0,0,...r.enterNormal,0,...r.exitNormal,0]):
      new Float32Array([1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]);
    validateMassCapBoundaryResult(f,packet);
  }
});
test('boundary validation rejects shifted roots and forged status/normal',()=>{
  const f=createMassCapBoundaryFixtures()[0],r=massCapBoundaryReference(f.input),
    packet=new Float32Array([1,1,1,0,0,r.exit,0,0,...r.enterNormal,0,...r.exitNormal,0]);
  for(const [lane,value] of [[0,0],[2,0],[5,r.exit+.0001],[8,1],[15,1]]){
    const bad=packet.slice();bad[lane]=value;assert.throws(()=>validateMassCapBoundaryResult(f,bad));
  }
  const negative=createMassCapBoundaryFixtures().find(f=>f.name==='corner');
  assert.throws(()=>validateMassCapBoundaryResult(negative,packet),/invalid boundary/);
});
