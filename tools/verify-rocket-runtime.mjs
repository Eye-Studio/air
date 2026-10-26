import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRocketFlightRuntime} from '../engine/game/rocket-flight-runtime.mjs';
import {createRocketControlStep} from '../engine/game/rocket-controls-kernel.mjs';
const directory=process.argv[2];if(!directory||process.argv.length!==3)throw Error('Usage: node tools/verify-rocket-runtime.mjs <generated-bindings-dir>');
const module=await import(pathToFileURL(resolve(directory,'rocket-flight.js')).href);
await module.default({module_or_path:await readFile(resolve(directory,'rocket-flight_bg.wasm'))});
const radius=6371000,mu=3.986004418e14;
const orientation={forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}};
const config={RocketFlight:module.RocketFlight,controlStep:createRocketControlStep(module.step_rocket_attitude),body:[radius,mu,1.225,8500,120000],
  state:[0,radius+22.5,0,0,0,0,0,1,0,10,0],
  components:[1,100,100,6000,300,1,2,100,100,6000,300,1],
  aerodynamics:[1,.3,8],orientation};
const owners=[];function create(c=config){const r=createRocketFlightRuntime(c);owners.push(r);return r;}
let assertions=0;function check(value,message){assert.ok(value,message);assertions++;}
try {
  const a=create(),b=create();let first;
  for(let i=0;i<120;i++)first=a.advance(1/120,{pitch:.3,yaw:.1,throttle:1});
  let other;for(let i=0;i<60;i++)other=b.advance(1/60,{pitch:.3,yaw:.1,throttle:1});
  assert.deepEqual(first,other);assertions++;
  check(first.vehicle.snapshot[15]>22.5,'positive TWR lifts actual shared flight');
  check(first.vehicle.snapshot[12]>0&&first.vehicle.snapshot[13]===1&&first.vehicle.snapshot[14]>0,'burn drives flame and atmospheric smoke');
  const before=a.snapshot();assert.throws(()=>a.advance(.5,{pitch:0,yaw:0,throttle:1}));
  assert.deepEqual(a.snapshot(),before);assertions+=2;
  const detached=a.separate(1,[2,0,0],[1,.3,2]);
  check(detached.detached.length===1&&detached.detached[0].id===1,'stage owner independently retained');
  const childBefore=detached.detached[0].snapshot;
  const moved=a.advance(.25,{pitch:1,yaw:0,throttle:0});
  check(moved.detached[0].snapshot.some((v,i)=>i>=1&&i<=6&&v!==childBefore[i]),'debris keeps coasting under gravity');
  check(moved.detached[0].snapshot[13]===0&&moved.vehicle.snapshot[13]===0,'cutoff stops visible flame for both owners');
  assert.throws(()=>a.separate(1,[0,0,0],[0,0,0]));assertions++;
  const owned=a.snapshot();owned.vehicle.snapshot[1]=999;
  check(a.snapshot().vehicle.snapshot[1]!==999,'published frame is an owned snapshot');
  const r=radius+400000;
  const orbit=create({...config,state:[0,r,0,Math.sqrt(mu/r),0,0,0,1,0,10,0]});
  let coast;for(let i=0;i<240;i++)coast=orbit.advance(.25,{pitch:0,yaw:0,throttle:0});
  check(coast.vehicle.snapshot[19]===1&&Math.abs(coast.vehicle.snapshot[15]-400000)<.1,'real60s orbital coast, no orbit snap');
  console.log(JSON.stringify({status:'PASS',assertions,scope:'Real WASM fixed-step game runtime; no rendered launch/contact acceptance'}));
}finally{for(const owner of owners)owner.dispose();}
