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
    apply_contact_correction(dp,dv){for(let i=0;i<3;i++){this.s[1+i]+=dp[i];this.s[4+i]+=dv[i];}}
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
test('zero-time command updates throttle without moving or consuming a solver step',()=>{
  const f=setup(),runtime=f.create(),before=runtime.snapshot();
  runtime.advance(0,{pitch:0,yaw:0,throttle:1});assert.equal(f.owners[0].throttle,1);
  runtime.advance(0,{pitch:0,yaw:0,throttle:0});assert.equal(f.owners[0].throttle,0);
  assert.equal(runtime.snapshot().timeSeconds,before.timeSeconds);
  assert.equal(runtime.snapshot().vehicle.snapshot[1],before.vehicle.snapshot[1]);runtime.dispose();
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

test('contacts correct propagated state for main and debris without replacing orbital velocity',()=>{
  const f=setup(),calls=[];let disposals=0;
  const contacts={resolve(packet){calls.push(packet);return {displacement:[0,2,0],deltaVelocity:[0,3,0]};},dispose(){disposals++;}};
  const runtime=createRocketFlightRuntime({...f.config,contacts});
  runtime.separate(1,[0,0,0],[0,0,0]);
  const out=runtime.advance(1/120,{pitch:0,yaw:0,throttle:0});
  assert.deepEqual(calls.map(p=>p.id),['vehicle',1]);
  assert.equal(calls[0].predicted[1]-calls[0].before[1],1/120);
  for(const item of [out.vehicle,...out.detached]){
    assert.equal(item.snapshot[1],1/120);assert.equal(item.snapshot[2],2);assert.equal(item.snapshot[5],3);
  }
  runtime.dispose();runtime.dispose();assert.equal(disposals,1);
});

test('no contact preserves exact flight state; invalid correction poisons publication and still frees owners',()=>{
  const f=setup();let fail=false,disposals=0;
  const contacts={resolve(){return fail?{displacement:[0,NaN,0],deltaVelocity:[0,0,0]}:null;},dispose(){disposals++;}};
  const runtime=createRocketFlightRuntime({...f.config,contacts});
  assert.equal(runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}).vehicle.snapshot[1],1/120);
  fail=true;assert.throws(()=>runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}),/finite vector3/);
  assert.throws(()=>runtime.snapshot(),/faulted/);runtime.dispose();
  assert.equal(f.owners[0].frees,1);assert.equal(disposals,1);
});

test('accepted padContactTouching: contact true, separation false, unknown null',()=>{
  const f=setup();let mode='contact';
  const contacts={resolve(){
    if(mode==='contact')return {touching:true,displacement:[0,2,0],deltaVelocity:[0,0,0]};
    if(mode==='separation')return {touching:false};
    return null;
  },dispose(){}};
  const runtime=createRocketFlightRuntime({...f.config,contacts});
  assert.equal(runtime.snapshot().padContactTouching,null,'initial unknown');
  assert.equal(runtime.snapshot().confirmedPadSeparation,false);
  const contacted=runtime.advance(1/120,{pitch:0,yaw:0,throttle:0});
  assert.equal(contacted.padContactTouching,true);
  assert.equal(contacted.confirmedPadSeparation,false);
  assert.equal(contacted.vehicle.snapshot[2],2);
  mode='separation';
  const separated=runtime.advance(1/120,{pitch:0,yaw:0,throttle:0});
  assert.equal(separated.padContactTouching,false);
  assert.equal(separated.confirmedPadSeparation,true,'true→false latches once');
  assert.equal(separated.vehicle.snapshot[2],2,'separation applies no correction');
  mode='unknown';
  assert.equal(runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}).padContactTouching,null);
  assert.equal(runtime.snapshot().confirmedPadSeparation,true,'latch survives null');
  runtime.dispose();
});

test('confirmedPadSeparation needs contiguous true→false; null/initial false never count',()=>{
  const f=setup();let mode='unknown';
  const contacts={resolve(){
    if(mode==='contact')return {touching:true,displacement:[0,0,0],deltaVelocity:[0,0,0]};
    if(mode==='separation')return {touching:false};
    return null;
  },dispose(){}};
  const runtime=createRocketFlightRuntime({...f.config,contacts});
  assert.equal(runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}).confirmedPadSeparation,false,'null alone');
  mode='separation';
  assert.equal(runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}).confirmedPadSeparation,false,'null→false');
  mode='contact';
  assert.equal(runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}).confirmedPadSeparation,false);
  mode='unknown';
  assert.equal(runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}).confirmedPadSeparation,false,'true→null');
  mode='contact';
  runtime.advance(1/120,{pitch:0,yaw:0,throttle:0});
  mode='separation';
  // Multi-fixed-step: two ticks in one advance; second tick is false after true.
  const multi=runtime.advance(2/120,{pitch:0,yaw:0,throttle:0});
  assert.equal(multi.padContactTouching,false);
  assert.equal(multi.confirmedPadSeparation,true);
  mode='contact';
  assert.equal(runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}).confirmedPadSeparation,true,'once per mission');
  runtime.dispose();
});

test('padContactTouching updates only on committed ticks; control-only and publish leave it',()=>{
  const f=setup();let mode='contact';
  const contacts={resolve(){
    return mode==='contact'?{touching:true,displacement:[0,0,0],deltaVelocity:[0,0,0]}:{touching:false};
  },dispose(){}};
  const runtime=createRocketFlightRuntime({...f.config,contacts});
  assert.equal(runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}).padContactTouching,true);
  mode='separation';
  assert.equal(runtime.advance(0,{pitch:0,yaw:0,throttle:1}).padContactTouching,true,'control-only');
  assert.equal(runtime.setIgnited(1,true).padContactTouching,true,'publish path');
  assert.equal(runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}).padContactTouching,false);
  runtime.dispose();
  const reset=createRocketFlightRuntime({...f.config,contacts});
  assert.equal(reset.snapshot().padContactTouching,null,'reset unknown');
  reset.dispose();
});

test('pad contact fault poisons before publishing a new observation',()=>{
  const f=setup();let blow=false;
  const contacts={resolve(){
    if(blow)return {touching:true,displacement:[0,NaN,0],deltaVelocity:[0,0,0]};
    return {touching:true,displacement:[0,1,0],deltaVelocity:[0,0,0]};
  },dispose(){}};
  const runtime=createRocketFlightRuntime({...f.config,contacts});
  assert.equal(runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}).padContactTouching,true);
  blow=true;
  assert.throws(()=>runtime.advance(1/120,{pitch:0,yaw:0,throttle:0}),/finite vector3/);
  assert.throws(()=>runtime.snapshot(),/faulted/);
  runtime.dispose();
});
