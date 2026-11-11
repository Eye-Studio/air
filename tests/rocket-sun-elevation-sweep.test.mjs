import test from 'node:test';
import assert from 'node:assert/strict';
import {rocketSunElevationSweep} from '../tools/helpers/rocket-sun-elevation-sweep.mjs';
test('solar sweep changes elevation with a fixed tangent azimuth and no input mutation',()=>{
  const input={mission:{forward:[0,1,0]},view:{camForward:{x:3,y:2,z:4}}},before=structuredClone(input);
  const states=rocketSunElevationSweep(input);assert.deepEqual(states.map(s=>s.elevation),[10,0,-5]);
  for(const {sunDir:d,elevation:e}of states){
    assert.ok(Math.abs(Math.hypot(d.x,d.y,d.z)-1)<1e-12);
    assert.ok(Math.abs(Math.asin(d.y)*180/Math.PI-e)<1e-10);
    assert.ok(Math.abs(d.x/d.z-.75)<1e-12);
  }
  assert.deepEqual(input,before);
});
test('invalid and degenerate solar bases fail closed',()=>{
  for(const f of [[0,0,0],[0,1,0],[NaN,0,0]])assert.throws(()=>rocketSunElevationSweep({mission:{forward:[0,1,0]},view:{camForward:{x:f[0],y:f[1],z:f[2]}}}));
});
