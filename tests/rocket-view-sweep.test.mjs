import test from 'node:test';
import assert from 'node:assert/strict';
import {rocketViewSweep} from '../tools/helpers/rocket-view-sweep.mjs';
const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
test('view sweep retains camera/projection and orthonormal handedness at three elevations',()=>{
  const view={camPos:{x:1,y:2,z:3},camForward:{x:0,y:-.2,z:1},width:512,height:320};
  const before=structuredClone(view),up={x:0,y:1,z:0};
  const cases=rocketViewSweep(view,up);
  assert.deepEqual(cases.map(c=>c.name),['ground','horizon','sky']);
  assert.deepEqual(view,before);
  for(const c of cases){
    assert.equal(c.view.camPos,view.camPos);assert.equal(c.view.width,512);assert.equal(c.view.height,320);
    const {camForward:f,camUp:u,camRight:r}=c.view;
    for(const v of [f,u,r])assert.ok(Math.abs(dot(v,v)-1)<1e-12);
    for(const [a,b]of [[f,u],[f,r],[r,u]])assert.ok(Math.abs(dot(a,b))<1e-12);
    assert.ok(Math.abs(dot(f,up)-Math.sin(c.pitch*Math.PI/180))<1e-12);
    assert.ok(r.x>.999);
  }
});
test('degenerate or nonfinite surface/camera directions reject',()=>{
  for(const up of [{x:0,y:0,z:0},{x:NaN,y:1,z:0}])
    assert.throws(()=>rocketViewSweep({camForward:{x:0,y:0,z:1}},up),RangeError);
  assert.throws(()=>rocketViewSweep({camForward:{x:0,y:1,z:0}},{x:0,y:1,z:0}),RangeError);
});
