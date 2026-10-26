import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import initJolt from 'jolt-physics';
import init,{RocketFlight} from '../assets/physics/rocket-flight/rocket-flight.js';
import {createRocketFlightRuntime} from '../engine/game/rocket-flight-runtime.mjs';
import {createRocketPadContacts,rocketContactCloud} from '../engine/physics/rocket-pad-contacts.mjs';
import {ROCKET_MESH_PIVOT} from '../engine/game/rocket-mission-spec.mjs';

await init({module_or_path:await readFile(new URL('../assets/physics/rocket-flight/rocket-flight_bg.wasm',import.meta.url))});
const Jolt=await initJolt(),radius=6371000,mu=3.986004418e14;
const orientation={forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}};
const packet=JSON.parse(await readFile(new URL('../assets/models/rocket/flight-mesh.json',import.meta.url),'utf8'));
const cloud=rocketContactCloud(packet.meshes[0],ROCKET_MESH_PIVOT);
const base={RocketFlight,body:[radius,mu,1.225,8500,120000],
  state:[0,radius+25,0,0,0,0,0,1,0,8000,0],components:[1,25000,200000,5500000,310,1],
  aerodynamics:[1,.3,15],orientation};
function contacts(){return createRocketPadContacts({Jolt,parts:[cloud],massKg:233000,
  origin:[0,radius,0],right:[1,0,0],up:[0,1,0]});}
const input=throttle=>({pitch:0,yaw:0,throttle});

test('source convex envelope preserves every distinct vertex and authored pivot',()=>{
  assert.ok(cloud.length>1000&&cloud.length<=8192);
  assert.equal(Math.min(...cloud.map(p=>p[1])),-22.5);
  assert.equal(Math.max(...cloud.map(p=>p[1])),49.9755859375-22.5);
  assert.throws(()=>rocketContactCloud({positions:[NaN,0,0]},ROCKET_MESH_PIVOT),/vertex/);
  assert.throws(()=>rocketContactCloud(packet.meshes[0]),/pivot/);
});

test('actual imported rocket + Jolt + WASM: settle on pad, then lift and consume fuel',()=>{
  const runtime=createRocketFlightRuntime({...base,contacts:contacts()});
  try{
    let frame;
    for(let i=0;i<40;i++)frame=runtime.advance(.25,input(0));
    const grounded=frame.vehicle.snapshot;
    assert.ok(Math.abs(grounded[15]-22.5)<.01,`ground altitude ${grounded[15]}`);
    assert.ok(Math.abs(grounded[5])<.1,`rest velocity ${grounded[5]}`);
    assert.equal(frame.vehicle.components[2],200000,'idle does not consume fuel');
    for(let i=0;i<16;i++)frame=runtime.advance(.25,input(1));
    assert.ok(frame.vehicle.snapshot[15]>grounded[15]+50,'launch clears contact envelope');
    assert.ok(frame.vehicle.snapshot[5]>20);
    assert.ok(frame.vehicle.components[2]<200000);
    assert.equal(frame.vehicle.snapshot[19],0,'launch is not an orbital snap');
  }finally{runtime.dispose();}
});

test('pad bypass leaves actual60s circular orbit bitwise identical to contact-free runtime',()=>{
  const r=radius+400000,state=[0,r,0,Math.sqrt(mu/r),0,0,0,1,0,8000,0];
  const a=createRocketFlightRuntime({...base,state,contacts:contacts()});
  const b=createRocketFlightRuntime({...base,state});
  try{
    for(let i=0;i<240;i++){a.advance(.25,input(0));b.advance(.25,input(0));}
    assert.deepEqual(a.snapshot(),b.snapshot());
    assert.equal(a.snapshot().vehicle.snapshot[19],1);
  }finally{a.dispose();b.dispose();}
});

test('controlled tilt keeps the imported convex source envelope above pad',()=>{
  const runtime=createRocketFlightRuntime({...base,state:[0,radius+22.5,0,0,0,0,0,1,0,8000,0],contacts:contacts()});
  try{
    for(let i=0;i<240;i++){
      const frame=runtime.advance(1/120,{pitch:1,yaw:0,throttle:0});
      const {right,forward,up}=frame.attitude;
      const minimum=Math.min(...cloud.map(p=>frame.vehicle.snapshot[2]-radius
        +p[0]*right.y+p[1]*forward.y-p[2]*up.y));
      assert.ok(minimum>=-.01,`source envelope penetration ${minimum} at step ${i}`);
    }
  }finally{runtime.dispose();}
});
