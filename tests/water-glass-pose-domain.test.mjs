import test from 'node:test';
import assert from 'node:assert/strict';
import {glassDomainFromPose} from '../engine/water/glass-pose-domain.mjs';
import {createGlassVessel,toVesselLocal} from '../engine/water/vessel.mjs';

const dimensions=[.04,.043,.12,.004].map(Math.fround);
test('portable glass mask agrees with independent inverse pose and snapshots inputs',()=>{
  for(const raw of [[0,0,0,1],[0,0,Math.SQRT1_2,Math.SQRT1_2],[.1,-.2,.3,Math.sqrt(.86)]]){
    const pos=[.1,-.2,.3].map(Math.fround),q=raw.map(Math.fround);
    const vessel=createGlassVessel({position:Object.fromEntries(['x','y','z'].map((k,i)=>[k,pos[i]])),
      orientation:Object.fromEntries(['x','y','z','w'].map((k,i)=>[k,q[i]]))});
    const glass=glassDomainFromPose(pos,q,dimensions),point={x:.13,y:-.17,z:.29};
    const expected=toVesselLocal(vessel,point);
    for(let row=0;row<3;row++){
      const m=glass.worldToVessel,actual=m[row*4]*point.x+m[row*4+1]*point.y+m[row*4+2]*point.z+m[row*4+3];
      assert.ok(Math.abs(actual-expected[['x','y','z'][row]])<1e-7);
    }
    const saved=[...glass.worldToVessel];pos.fill(0);q.fill(0);
    assert.deepEqual(glass.worldToVessel,saved);assert.ok(Object.isFrozen(glass.worldToVessel));
  }
});
test('portable material domain rejects global, missing, unrounded and invalid poses',()=>{
  for(const p of [[4097,0,0],[.1,0,0],[NaN,0,0],[]])assert.throws(()=>glassDomainFromPose(p,[0,0,0,1],dimensions),/position/);
  for(const q of [[0,0,0,0],[0,0,0,2],[0,0,.1,1],[]])assert.throws(()=>glassDomainFromPose([0,0,0],q,dimensions),/quaternion/);
  assert.throws(()=>glassDomainFromPose([0,0,0],[0,0,0,1],[]),/dimensions/);
});
