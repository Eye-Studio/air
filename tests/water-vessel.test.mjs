import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel, vesselSignedDistance, queryVesselBoundary,
  advanceVesselPose, toVesselLocal } from '../engine/water/vessel.mjs';
const close = (a,b,e=1e-9) => assert.ok(Math.abs(a-b)<e, `${a} != ${b}`);

test('finite glass walls and bottom leave the mouth open for real spills', () => {
  const v = createGlassVessel();
  assert.ok(vesselSignedDistance(v,{x:0,y:0.06,z:0}) > 0);
  assert.ok(vesselSignedDistance(v,{x:0,y:0.14,z:0}) > 0);
  assert.ok(vesselSignedDistance(v,{x:0.0415,y:0.06,z:0}) < 0);
  assert.ok(vesselSignedDistance(v,{x:0,y:0.002,z:0}) < 0);
  close(vesselSignedDistance(v,{x:0.039,y:0.06,z:0}), 0.001);
  close(vesselSignedDistance(v,{x:0,y:0.005,z:0}), 0.001);
  close(v.capacityM3, Math.PI*0.04**2*0.116);
});

test('boundary normals face fluid on inner/outer walls and both sides of bottom', () => {
  const v=createGlassVessel();
  for(const [p,axis,sign] of [
    [{x:0.039,y:0.06,z:0},'x',-1], [{x:0.044,y:0.06,z:0},'x',1],
    [{x:0,y:0.005,z:0},'y',1], [{x:0,y:-0.001,z:0},'y',-1]]) {
    const q=queryVesselBoundary(v,p);
    close(q.normal[axis],sign);
    close(vesselSignedDistance(v,q.surfacePoint),0);
  }
});

test('tilted translated vessel preserves local cavity and moving wall velocity', () => {
  const v=createGlassVessel({position:{x:1e6,y:-6371000,z:2e6}});
  advanceVesselPose(v,{linearVelocity:{x:0,y:0.1,z:0},angularVelocity:{x:0,y:0,z:Math.PI/2}},1);
  const p={x:v.pose.position.x-0.06,y:v.pose.position.y+0.039,z:v.pose.position.z};
  const local=toVesselLocal(v,p);
  close(local.x,0.039,1e-9); close(local.y,0.06,1e-9);
  const q=queryVesselBoundary(v,p);
  close(q.distance,0.001,1e-9); close(q.normal.y,-1);
  close(q.velocity.x,-Math.PI/2*0.04,1e-8);
  close(q.velocity.y,0.1-Math.PI/2*0.06,1e-8);
  close(v.previousPose.position.y,-6371000);
});

test('invalid dimensions/poses and overflow fail without corrupting vessel state', () => {
  assert.throws(()=>createGlassVessel({wallThickness:0}));
  assert.throws(()=>createGlassVessel({innerRadius:1e308,wallThickness:1e308}));
  assert.throws(()=>createGlassVessel({wallThickness:Number.MIN_VALUE}));
  assert.throws(()=>createGlassVessel({height:0.003,bottomThickness:0.004}));
  assert.throws(()=>createGlassVessel({orientation:{x:0,y:0,z:0,w:0}}));
  const v=createGlassVessel(); const old=structuredClone(v);
  assert.throws(()=>advanceVesselPose(v,{linearVelocity:{x:Infinity,y:0,z:0}},0.1));
  assert.throws(()=>advanceVesselPose(v,{angularVelocity:{x:1e308,y:1e308,z:1e308}},10));
  assert.deepEqual(v,old);
  advanceVesselPose(v,{linearVelocity:{x:1,y:2,z:3}},0);
  assert.deepEqual(v,old,'paused manipulation cannot introduce wall velocity');
});
