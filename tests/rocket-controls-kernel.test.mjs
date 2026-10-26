import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import init,{RocketFlight,step_rocket_attitude} from '../assets/physics/rocket-flight/rocket-flight.js';
import {createRocketControlStep} from '../engine/game/rocket-controls-kernel.mjs';
import {stepRocketControls} from '../engine/game/rocket-flight-controls.mjs';
import {createRocketFlightRuntime} from '../engine/game/rocket-flight-runtime.mjs';

await init({module_or_path:await readFile(new URL('../assets/physics/rocket-flight/rocket-flight_bg.wasm',import.meta.url))});
const step=createRocketControlStep(step_rocket_attitude);
const pad=()=>({forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}});

test('actual Rust WASM attitude agrees with JS reference over 1024 mixed commands',()=>{
  let actual=pad(),reference=pad();
  for(let i=0;i<1024;i++){
    const controls={pitch:Math.sin(i*.17),yaw:Math.cos(i*.13),throttle:(i%11)/10};
    const dt=i%17===0?0:1/120,options={maxAngularSpeed:.25};
    actual=step(actual,controls,dt,options);reference=stepRocketControls(reference,controls,dt,options);
    for(const key of ['forward','right','up','direction'])for(const axis of ['x','y','z']){
      assert.ok(Math.abs(actual[key][axis]-reference[key][axis])<1e-12,`${i} ${key}.${axis}`);
    }
    assert.equal(actual.throttle,reference.throttle);
    assert.ok(Math.abs(actual.angularSpeed-reference.angularSpeed)<1e-12);
  }
});

test('Rust adapter preserves owned frozen vectors without coercing invalid JS inputs',()=>{
  const input={...pad(),position:{x:1e12,y:2,z:3},velocity:{x:4,y:5,z:6}};
  const controls={pitch:0,yaw:0,throttle:1};
  const result=step(input,controls,0);
  input.forward.y=99;input.position.x=0;controls.throttle=0;
  assert.equal(result.forward.y,1);assert.equal(result.position.x,1e12);assert.equal(result.throttle,1);
  assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.forward)&&Object.isFrozen(result.position));
  assert.notEqual(result.forward,result.direction);
  for(const bad of [NaN,Infinity,'0',null,undefined]){
    assert.throws(()=>step({...pad(),forward:{x:bad,y:1,z:0}},{pitch:0,yaw:0,throttle:0},0));
    assert.throws(()=>step(pad(),{pitch:bad,yaw:0,throttle:0},0));
    assert.throws(()=>step(pad(),{pitch:0,yaw:0,throttle:0},bad));
    assert.throws(()=>step(pad(),{pitch:0,yaw:0,throttle:0},0,{maxAngularSpeed:bad}));
  }
  assert.throws(()=>step(pad(),{pitch:2,yaw:0,throttle:0},0));
  assert.throws(()=>step(pad(),{pitch:0,yaw:0,throttle:0},0,{maxAngularSpeed:0}));
  assert.throws(()=>step(pad(),{pitch:0,yaw:0,throttle:0},0,{orthonormalTolerance:1e-3}));
  assert.throws(()=>createRocketControlStep(undefined),/rebuild bindings/);
});

test('adapter rejects malformed kernel output and owns returned storage',()=>{
  const controls={pitch:0,yaw:0,throttle:0};
  for(const packet of [[],new Float64Array(10),new Float64Array(12),new Float64Array(11).fill(NaN)]){
    assert.throws(()=>createRocketControlStep(()=>packet)(pad(),controls,0),/output11/);
  }
  const packet=step_rocket_attitude(new Float64Array([0,1,0,1,0,0,0,0,-1]),new Float64Array(3),0,.25);
  const result=createRocketControlStep(()=>packet)(pad(),controls,0);packet.fill(99);
  assert.equal(result.forward.y,1);assert.equal(result.throttle,0);
});

test('actual runtime uses Rust step at admission and each tick; invalid command leaves accepted state intact',()=>{
  const radius=6371000;let calls=0;
  const runtime=createRocketFlightRuntime({RocketFlight,controlStep(...args){calls++;return step(...args);},
    body:[radius,3.986004418e14,1.225,8500,120000],state:[0,radius+25,0,0,0,0,0,1,0,8000,0],
    components:[1,25000,200000,5500000,310,1],aerodynamics:[1,.3,15],orientation:pad()});
  try{
    runtime.advance(1/60,{pitch:.5,yaw:.25,throttle:1});assert.equal(calls,4);
    const before=runtime.snapshot();
    assert.throws(()=>runtime.advance(1/60,{pitch:NaN,yaw:0,throttle:1}));
    assert.deepEqual(runtime.snapshot(),before);
    runtime.advance(1/60,{pitch:0,yaw:0,throttle:0});
    assert.equal(runtime.snapshot().vehicle.snapshot[13],0);
  }finally{runtime.dispose();}
});

test('production browser host injects actual WASM attitude rather than the JS reference',async()=>{
  const host=await readFile(new URL('../env/browser/rocket-world.mjs',import.meta.url),'utf8');
  assert.match(host,/import init,\{RocketFlight,step_rocket_attitude[,}]/);
  assert.match(host,/controlStep:createRocketControlStep\(step_rocket_attitude\)/);
});
