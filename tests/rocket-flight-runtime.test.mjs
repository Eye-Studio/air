import test from 'node:test';
import assert from 'node:assert/strict';
import {createRocketFlightRuntime} from '../engine/game/rocket-flight-runtime.mjs';
const orientation={forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}};
function setup(){
  const owners=[];
  class FakeFlight{
    constructor(body,state,components){this.s=new Float64Array(20);this.s[0]=1;this.s.set(state.slice(0,9),1);this.c=components;this.frees=0;owners.push(this);}
    snapshot(){if(this.bad)throw Error('invalid snapshot');return this.s.slice();}
    components(){return this.c.slice();}
    set_direction(x,y,z){this.s.set([x,y,z],7);}
    set_throttle(v){this.throttle=v;}
    advance(dt){if(this.fail)throw Error('solver failure');this.s[1]+=dt;}
    set_ignited(id,v){this.ignition=v;}
    separate(id){if(id!==1)throw Error('unknown');return new FakeFlight([],this.s.slice(1,10),this.c);}
    free(){this.frees++;}
  }
  const config={RocketFlight:FakeFlight,body:[],state:[0,0,0,0,0,0,0,1,0,10,0],components:[],aerodynamics:[],orientation};
  return {owners,config,create:()=>createRocketFlightRuntime(config)};
}
test('realtime scheduling is fixed120Hz, carries remainder and bounds catch-up',()=>{
  const f=setup(),runtime=f.create();
  const input={pitch:0,yaw:0,throttle:1};
  assert.equal(runtime.advance(.001,input).timeSeconds,0);
  assert.equal(runtime.advance(.024,input).timeSeconds,.025);
  const state=runtime.snapshot();assert.throws(()=>runtime.advance(.3,input));assert.deepEqual(runtime.snapshot(),state);
  assert.throws(()=>runtime.advance(.01,{...input,pitch:2}));assert.deepEqual(runtime.snapshot(),state);
  runtime.dispose();assert.equal(f.owners[0].frees,1);
});
test('all detached owners advance, are privately copied and freed exactly once',()=>{
  const f=setup(),runtime=f.create();runtime.separate(1,[0,0,0],[0,0,0]);
  const frame=runtime.advance(.1,{pitch:0,yaw:0,throttle:0});
  assert.equal(frame.detached.length,1);assert.equal(frame.detached[0].snapshot[1],frame.vehicle.snapshot[1]);
  frame.vehicle.snapshot[1]=999;assert.notEqual(runtime.snapshot().vehicle.snapshot[1],999);
  assert.throws(()=>runtime.separate(1,[0,0,0],[0,0,0]));
  assert.throws(()=>runtime.setIgnited(1,'false'));
  runtime.dispose();runtime.dispose();assert.ok(f.owners.every(owner=>owner.frees===1));
  assert.throws(()=>runtime.snapshot(),/disposed/);
});
test('a partial multi-body solver failure poisons publication rather than showing mixed time',()=>{
  const f=setup(),runtime=f.create();runtime.separate(1,[0,0,0],[0,0,0]);f.owners[1].fail=true;
  assert.throws(()=>runtime.advance(.1,{pitch:0,yaw:0,throttle:0}),/solver/);
  assert.throws(()=>runtime.snapshot(),/faulted/);assert.throws(()=>runtime.setIgnited(1,true),/faulted/);
  runtime.dispose();assert.ok(f.owners.every(owner=>owner.frees===1));
});
test('invalid initial orientation frees the just-created shared owner',()=>{
  const f=setup();assert.throws(()=>createRocketFlightRuntime({...f.config,state:[0,0,0,0,0,0,1,0,0,10,0]}),/mismatch/);
  assert.equal(f.owners[0].frees,1);
});
