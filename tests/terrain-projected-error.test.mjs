import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createTerrainProjectedError} from '../engine/world/terrain-projected-error.mjs';
const view=()=>({cameraPosition:[0,0,0],forward:[0,0,1],right:[1,0,0],up:[0,1,0],width:512,height:320,fov:70});
const frame={anchor:[0,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]]};
const tri=z=>[[-1,-1,z],[1,-1,z],[0,1,z]];
test('near/behind floor remains 5cm, distant projected budget grows and is bounded',()=>{
  const metric=createTerrainProjectedError(view());
  assert.equal(metric({triangle:tri(-10),frame}),.05);assert.equal(metric({triangle:tri(10),frame}),.05);
  const far=metric({triangle:tri(1000),frame});assert.ok(far>.05&&far<=1);
  assert.ok(metric({triangle:tri(2000),frame})>far);assert.equal(metric({triangle:tri(100000),frame}),1);
});
test('metric snapshots view inputs and rejects malformed policy/basis',()=>{
  const v=view(),metric=createTerrainProjectedError(v),before=metric({triangle:tri(1000),frame});
  v.cameraPosition.fill(900);v.forward.fill(0);assert.equal(metric({triangle:tri(1000),frame}),before);
  for(const bad of [{pixels:0},{height:0},{forward:[0,0,2]},{maximumMeters:.001},{fov:180}])
    assert.throws(()=>createTerrainProjectedError({...view(),...bad}));
});
test('immutable policy identity changes with camera, projection, viewport and error policy',()=>{
  const v=view(),a=createTerrainProjectedError(v);assert.equal(a.viewKey,createTerrainProjectedError(view()).viewKey);
  assert.ok(Object.isFrozen(a));assert.throws(()=>{a.viewKey='stale';});
  for(const changed of [{cameraPosition:[1,0,0]},{fov:71},{width:1024},{height:640},{pixels:.5},{maximumMeters:2},
    {forward:[0,1,0],up:[0,0,-1]}])assert.notEqual(a.viewKey,createTerrainProjectedError({...view(),...changed}).viewKey);
});
test('projection inequality matches engine doubled-FOV matrix in pixel max norm',()=>{
  const scope={window:{}};vm.runInNewContext(readFileSync(new URL('../engine/character/math.js',import.meta.url),'utf8'),scope);
  const v=view(),m=new Float32Array(16),xyz=a=>({x:a[0],y:a[1],z:a[2]});
  scope.window.EngineCharacterMath.mat4ViewProjRayMatch(m,xyz(v.right),xyz(v.up),xyz(v.forward),70,512/320,1,.1,1e7);
  const metric=createTerrainProjectedError(v),project=p=>[p[0]*m[0]/p[2]*256,p[1]*m[5]/p[2]*160];
  for(const z of [500,1000,2000])for(const x of [0,100,300]){
    const triangle=tri(z).map(p=>[p[0]+x,p[1],p[2]]),d=metric({triangle,frame});assert.ok(d>.05);
    for(const delta of [[d,0,0],[0,d,0],[0,0,-d],[d/Math.sqrt(2),0,-d/Math.sqrt(2)]]){
      const p=[x,0,z],a=project(p),b=project(p.map((value,k)=>value+delta[k]));
      assert.ok(Math.max(...a.map((value,k)=>Math.abs(value-b[k])))<=.250001);
    }
  }
});
