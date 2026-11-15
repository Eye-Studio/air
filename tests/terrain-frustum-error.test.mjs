import test from 'node:test';
import assert from 'node:assert/strict';
import {createTerrainFrustumError} from '../engine/world/terrain-frustum-error.mjs';
const options=()=>({cameraPosition:[0,0,0],forward:[0,0,1],right:[1,0,0],up:[0,1,0],width:100,height:100,fov:90});
const frame={anchor:[0,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]]};
const tri=points=>({triangle:points,frame});
test('visible, straddling and guarded edge triangles retain 5cm; wholly outside can coarsen',()=>{
  const policy=createTerrainFrustumError(options());
  assert.equal(policy(tri([[-1,0,10],[1,0,10],[0,1,10]])),.05);
  assert.equal(policy(tri([[4.9,0,10],[20,0,10],[20,1,10]])),.05);
  assert.equal(policy(tri([[5.5,0,10],[5.5,1,10],[5.5,-1,10]])),.05);
  for(const triangle of [[[20,0,10],[20,1,10],[21,0,10]],[[-20,0,10],[-20,1,10],[-21,0,10]],
    [[0,20,10],[1,20,10],[0,21,10]],[[0,-20,10],[1,-20,10],[0,-21,10]],[[0,0,-2],[1,0,-2],[0,1,-2]]])
    assert.equal(policy(tri(triangle)),1);
  assert.equal(policy(tri([[0,0,-.5],[1,0,2],[0,1,2]])),.05);
});
test('view identity and captured camera inputs are immutable',()=>{
  const o=options(),policy=createTerrainFrustumError(o),input=tri([[-1,0,10],[1,0,10],[0,1,10]]);
  o.cameraPosition.fill(100);o.right.fill(0);assert.equal(policy(input),.05);
  assert.equal(policy.viewKey,createTerrainFrustumError(options()).viewKey);
  assert.notEqual(policy.viewKey,createTerrainFrustumError({...options(),width:200}).viewKey);
  assert.throws(()=>createTerrainFrustumError({...options(),maximumMeters:.01}));
});

test('rotated translated frames and strict guard boundary preserve conservative classification',()=>{
  const policy=createTerrainFrustumError(options()),rotated={anchor:[10,0,0],axes:[[0,0,1],[0,1,0],[-1,0,0]]};
  assert.equal(policy({triangle:[[10,0,10],[10,1,10],[11,0,10]],frame:rotated}),.05);
  assert.equal(policy({triangle:[[10,0,-10],[10,1,-10],[11,0,-10]],frame:rotated}),1);
  const focal=100/Math.tan(Math.PI/4),edge=5+Math.hypot(focal,50)/focal;
  const at=x=>tri([[x,0,10],[x,.1,10],[x,-.1,10]]);
  assert.equal(policy(at(edge-1e-10)),.05);assert.equal(policy(at(edge+1e-10)),1);
});
