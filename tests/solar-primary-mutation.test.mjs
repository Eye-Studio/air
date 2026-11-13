import test from 'node:test';
import assert from 'node:assert/strict';
import {createSolarPrimaryMutation} from '../tools/helpers/solar-primary-mutation.mjs';
const input=()=>({packet:{sphereCount:2,centers:new Float32Array([0,0,0,7,8,9]),radii:new Float32Array([1,2]),
 colors:new Float32Array(6),roughs:new Float32Array(2),refls:new Float32Array(2),emissions:new Float32Array(2)},
 view:{camPos:{x:10,y:20,z:30},camForward:{x:0,y:0,z:-1}}});
test('controlled real geometry changes and restores exact first slot without touching other objects',()=>{
 const f=input(),control=createSolarPrimaryMutation(f),first=control.apply(20);
 assert.deepEqual(first,{distance:20,center:[10,20,10],radius:3});
 assert.deepEqual(control.apply(40).center,[10,20,-10]);assert.deepEqual(control.apply(20),first);
 assert.deepEqual(Array.from(f.packet.centers.subarray(3)),[7,8,9]);assert.equal(f.packet.radii[1],2);
 assert.equal(f.packet.sphereCount,2);assert.throws(()=>control.apply(21),/Bounded/);
});
test('invalid canonical fixture is refused before sphere mutation',()=>{
 for(const change of [f=>f.packet.sphereCount=0,f=>f.packet.centers=new Float32Array(2),
  f=>f.view.camForward.z=-2,f=>f.view.camPos.x=NaN]){
  const f=input();change(f);assert.throws(()=>createSolarPrimaryMutation(f));assert.equal(f.packet.radii[0],1);
 }
});
