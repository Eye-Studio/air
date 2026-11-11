import test from 'node:test';
import assert from 'node:assert/strict';
import {withRocketNearGroundCamera} from '../tools/helpers/rocket-near-ground-fixture.mjs';
import {validateNearGroundCamera} from '../tools/rocket-near-ground-evidence.mjs';

const fixture=()=>({frame:new Float32Array(124),metadata:{targetWorld:[0,6371325,-40],
  cameraWorld:[110,6371365,100]},scene:{body:{radius:6371000},metadata:{origin:[0,6371300,0],bodyCenter:[0,0,0]},
  localSurfacePoint:(e,h,n)=>({x:e,y:6371300+h,z:n})}});
test('ground clearance is terrain relative while height remains planet relative',()=>{
  const f=fixture(),original=f.frame.slice(),n=withRocketNearGroundCamera(f);
  assert.deepEqual(n.metadata.camera,[110,1.7000000001862645,100]);
  assert.ok(n.metadata.cameraHeight>301.7&&n.metadata.cameraHeight<301.71);
  assert.deepEqual([...n.frame.slice(4,7)],[110,Math.fround(1.7),100]);
  for(const v of Object.values(n.metadata.basis))assert.ok(Math.abs(Math.hypot(...v)-1)<1e-12);
  assert.strictEqual(n.scene,f.scene);assert.deepEqual(f.frame,original);
  assert.strictEqual(n.metadata.targetWorld,f.metadata.targetWorld);
});
test('invalid clearance and moving an already resident camera are rejected',()=>{
  for(const clearance of [NaN,Infinity,0,-1,3.1])assert.throws(()=>withRocketNearGroundCamera(fixture(),{clearance}));
  const f=fixture();f.metadata.cameraResidency={};
  assert.throws(()=>withRocketNearGroundCamera(f),/before requesting/);
});

test('evidence rejects relabeled, displaced or nonresident camera inputs',()=>{
  const n=withRocketNearGroundCamera(fixture()),m=n.metadata;
  m.origin=n.scene.metadata.origin;
  m.realdata={reliefVersion:4};
  m.cameraResidency={status:{cameraPointActive:true,error:null,residentKey:'actor|camera',desiredKey:'actor|camera'}};
  const settings={nearGroundCamera:true,diagnosticOnly:true,authoredUiLightingSubset:true,cameraResidency:true,
    frame:{shadowMethod:3,autoExposure:true},view:{camPos:{x:m.camera[0],y:m.camera[1],z:m.camera[2]},cameraHeight:m.cameraHeight}};
  assert.equal(validateNearGroundCamera(m,settings).clearance,1.7);
  for(const mutate of [
    (f,s)=>{s.nearGroundCamera=false;},(f,s)=>{s.view.camPos.y+=.5;},
    f=>{f.nearGroundCamera.clearance=2;},f=>{f.cameraWorld[1]+=1;},
    f=>{f.cameraResidency.status.desiredKey='pending';},f=>{f.realdata.reliefVersion=3;},
  ]){
    const f=structuredClone(m),s=structuredClone(settings);mutate(f,s);
    assert.throws(()=>validateNearGroundCamera(f,s));
  }
});
