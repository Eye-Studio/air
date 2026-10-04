import test from 'node:test';
import assert from 'node:assert/strict';
import {createMassCapRayFixtures,massCapRayReference,validateMassCapRayResult} from '../engine/water/mass-cap-ray-reference.mjs';

test('independent cap-ray fixtures cover scale, floor and artificial clipping',()=>{
  const fixtures=createMassCapRayFixtures();assert.equal(fixtures.length,140);
  assert.equal(massCapRayReference(fixtures.find(f=>f.name==='observed-near-tangent-hit').input).hit,true);
  assert.equal(massCapRayReference(fixtures.find(f=>f.name==='compensation-cross-cancellation-hit').input).hit,true);
  for(const f of fixtures){
    const r=massCapRayReference(f.input);
    if(!r.valid||f.uncertain)continue;
    const packed=new Float32Array([1,Number(r.hit),Number(r.startsInside),0,r.enter,r.exit,0,0,
      ...r.enterNormal,0,...r.exitNormal,0]);
    validateMassCapRayResult(f,packed);
    if(r.hit){assert.ok(r.exit>r.enter);assert.ok(r.enter>=f.input[11]);assert.ok(r.exit<=f.input[12]);}
  }
});

test('distant root validator cannot hide a seven millimetre endpoint shift',()=>{
  const f=createMassCapRayFixtures().find(x=>x.name==='distant-0.005'),r=massCapRayReference(f.input);
  const shifted=new Float32Array([1,1,0,0,r.enter+.007,r.exit+.007,0,0,...r.enterNormal,0,...r.exitNormal,0]);
  assert.throws(()=>validateMassCapRayResult(f,shifted),/root/);
});

test('ray result validation rejects wrong root, normal, flags and reserved lanes',()=>{
  const f=createMassCapRayFixtures().find(x=>x.name==='sphere-0.02-1'),r=massCapRayReference(f.input);
  const packet=new Float32Array([1,1,0,0,r.enter,r.exit,0,0,...r.enterNormal,0,...r.exitNormal,0]);
  for(const [index,value] of [[0,0],[4,1],[8,1],[15,1]]){
    const bad=packet.slice();bad[index]=value;assert.throws(()=>validateMassCapRayResult(f,bad));
  }
});
