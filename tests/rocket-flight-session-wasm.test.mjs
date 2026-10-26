import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import init,{RocketFlight,step_rocket_attitude} from '../assets/physics/rocket-flight/rocket-flight.js';
import {createRocketControlStep} from '../engine/game/rocket-controls-kernel.mjs';
import {createRocketFlightRuntime} from '../engine/game/rocket-flight-runtime.mjs';
import {createRocketFlightSession} from '../engine/game/rocket-flight-session.mjs';
import {createRocketPlumeState} from '../engine/effects/rocket-plume-state.mjs';
await init({module_or_path:await readFile(new URL('../assets/physics/rocket-flight/rocket-flight_bg.wasm',import.meta.url))});
const radius=6371000;
const config={RocketFlight,controlStep:createRocketControlStep(step_rocket_attitude),body:[radius,3.986004418e14,1.225,8500,120000],
  state:[0,radius+25,0,0,0,0,0,1,0,8000,0],components:[1,25000,200000,5500000,310,1],
  aerodynamics:[1,.3,15],orientation:{forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}}};
test('real WASM live clock equals direct fixed-step flight; cutoff and smoke use same accepted state',()=>{
  const direct=createRocketFlightRuntime(config),plume=createRocketPlumeState({nozzles:[[0,-22.5,0]],nominalThrustN:5500000});
  const session=createRocketFlightSession({runtime:createRocketFlightRuntime(config),
    onAdvance:({dt,frame})=>plume.advance(dt,{snapshot:frame.vehicle.snapshot,attitude:frame.attitude,groundRadius:radius})});
  try{
    const controls={pitch:.2,yaw:.1,throttle:1};session.setControls(controls);session.setRunning(true);session.tick(0);
    for(let i=1;i<=120;i++){session.tick(i*1000/60);direct.advance(1/60,controls);}
    const active=session.snapshot();assert.deepEqual(active.frame,direct.snapshot());
    assert.ok(active.frame.vehicle.snapshot[15]>25);assert.ok(active.frame.vehicle.components[2]<200000);
    let particles=plume.particles([0,radius,0]);
    assert.ok(particles.some(p=>p.kind==='flame'));assert.ok(particles.some(p=>p.kind==='smoke'));
    assert.equal(plume.counts().flame,16);assert.ok(plume.counts().smoke>0);
    session.cutoff();
    assert.equal(session.snapshot().frame.timeSeconds,2,'cutoff consumes no physical time');
    assert.equal(session.snapshot().frame.vehicle.snapshot[13],0,'paused cutoff immediately publishes zero thrust');
    session.tick(2000+1000/60);
    const cutoff=session.snapshot();assert.equal(cutoff.frame.vehicle.snapshot[13],0);
    particles=plume.particles([0,radius,0]);assert.ok(!particles.some(p=>p.kind==='flame'));
    assert.ok(particles.some(p=>p.kind==='smoke'));
    const fuel=cutoff.frame.vehicle.components[2];
    for(let i=1;i<=7;i++)session.manualStep(1);
    assert.equal(session.snapshot().frame.vehicle.components[2],fuel);
    assert.equal(plume.particles([0,radius,0]).length,0);
    assert.deepEqual(plume.counts(),{smoke:0,flame:0});
  }finally{session.dispose();direct.dispose();plume.clear();}
});
