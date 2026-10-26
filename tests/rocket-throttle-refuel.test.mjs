import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import init,{RocketFlight,step_rocket_throttle,rocket_min_throttle,toggle_rocket_throttle} from '../assets/physics/rocket-flight/rocket-flight.js';
await init({module_or_path:await readFile(new URL('../assets/physics/rocket-flight/rocket-flight_bg.wasm',import.meta.url))});
test('actual WASM keyboard throttle ignites, holds, reverses, cuts off and ignores frame rate',()=>{
  assert.equal(rocket_min_throttle(),.05);let a=0,b=0;
  for(let i=0;i<120;i++)a=step_rocket_throttle(a,1,1/120);
  for(let i=0;i<60;i++)b=step_rocket_throttle(b,1,1/60);
  assert.ok(Math.abs(a-b)<1e-12);assert.ok(Math.abs(a-.45)<1e-12);
  assert.equal(step_rocket_throttle(a,0,.1),a);assert.equal(step_rocket_throttle(.05,-1,.01),0);
  assert.equal(toggle_rocket_throttle(.8,.2),0);assert.equal(toggle_rocket_throttle(0,.8),.8);
  assert.equal(toggle_rocket_throttle(0,0),.05);
  for(const bad of [NaN,Infinity,-1,2])assert.throws(()=>step_rocket_throttle(bad,1,.1));
});
test('real WASM debug refill restores original capacity without moving/resetting flight and keeps detached capacity private',()=>{
  const f=a=>new Float64Array(a),radius=6371000;
  const parent=new RocketFlight(f([radius,3.986004418e14,1.225,8500,120000]),f([0,radius+400000,0,7600,0,0,0,1,0,10,1]),
    f([1,100,20,6000,300,1,2,100,30,6000,300,1]),f([0,0,0]));let child;
  try{
    parent.advance(.5);const before=parent.snapshot();assert.ok(parent.components()[2]<20);
    child=parent.separate(1,f([1,0,0]),f([0,0,0]));const pose=parent.snapshot().slice(0,10),childBefore=child.components();
    parent.refill_propellant();assert.equal(parent.components()[2],30);assert.deepEqual(parent.snapshot().slice(0,10),pose);
    assert.deepEqual(child.components(),childBefore);child.refill_propellant();assert.equal(child.components()[2],20);
    assert.ok(parent.snapshot()[10]>before[10]-child.snapshot()[10]);
    const refilled=parent.snapshot();parent.refill_propellant();assert.deepEqual(parent.snapshot(),refilled);
  }finally{child?.free();parent.free();}
});
