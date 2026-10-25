import test from 'node:test';
import assert from 'node:assert/strict';
import {createRocketPlumeState} from '../engine/effects/rocket-plume-state.mjs';
const attitude={forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}};
function snapshot(air=1){const s=new Float64Array(20);s[0]=1;s[2]=6371025;s[8]=1;s[11]=100;s[13]=1;s[14]=air;s[17]=Infinity;return s;}
const origin=[0,6371025,0];
test('flame in vacuum but smoke birth only with atmosphere and active engine',()=>{
  const plume=createRocketPlumeState({nozzles:[[0,-22.5,0]]});
  plume.advance(.25,{snapshot:snapshot(0),attitude});let particles=plume.particles(origin);
  assert.equal(particles.length,16);assert.ok(particles.every(p=>p.kind==='flame'&&p.position[1]<-22.5));
  plume.advance(.25,{snapshot:snapshot(),attitude});assert.ok(plume.particles(origin).some(p=>p.kind==='smoke'));
  const off=snapshot();off[13]=0;off[11]=0;plume.advance(.25,{snapshot:off,attitude});
  assert.ok(plume.particles(origin).every(p=>p.kind==='smoke'));
});
test('budget remains bounded, expired smoke retires and outputs are privately owned',()=>{
  const plume=createRocketPlumeState({nozzles:[[0,0,0]],maxSmoke:10,lifetime:1});
  for(let i=0;i<100;i++)plume.advance(.25,{snapshot:snapshot(),attitude});
  const particles=plume.particles(origin);assert.ok(particles.length<=26);particles[0].position[0]=999;
  assert.notEqual(plume.particles(origin)[0].position[0],999);
  const off=snapshot();off[13]=0;off[11]=0;
  for(let i=0;i<5;i++)plume.advance(.25,{snapshot:off,attitude});assert.deepEqual(plume.particles(origin),[]);
  plume.clear();assert.deepEqual(plume.particles(origin),[]);
});
test('throttle changes jet extent/opacity and overlapping kernels have no axial gaps',()=>{
  const plume=createRocketPlumeState({nozzles:[[0,0,0]],nominalThrustN:100});
  plume.advance(0,{snapshot:snapshot(0),attitude});const full=plume.particles(origin);
  for(let i=1;i<full.length;i++)assert.ok(Math.abs(full[i].position[1]-full[i-1].position[1])<full[i].radius+full[i-1].radius);
  const low=snapshot(0);low[11]=25;plume.advance(0,{snapshot:low,attitude});const partial=plume.particles(origin);
  assert.ok(Math.abs(partial.at(-1).position[1])<Math.abs(full.at(-1).position[1]));
  assert.ok(partial[0].opacity<full[0].opacity);
});
test('large world position is rebased in double precision and malformed frames reject',()=>{
  const plume=createRocketPlumeState({nozzles:[[.125,0,0]]}),s=snapshot(0);s[1]=1.5e11;
  plume.advance(.01,{snapshot:s,attitude});assert.equal(plume.particles([1.5e11,6371025,0])[0].position[0],.125);
  assert.throws(()=>plume.advance(1,{snapshot:s,attitude}));
  assert.throws(()=>createRocketPlumeState({nozzles:[[0,0,0]],maxSmoke:10000}));
});
test('optional world ground keeps smoke kernels from travelling underground',()=>{
  const plume=createRocketPlumeState({nozzles:[[0,-24.9,0]],smokePerSecond:30});
  plume.advance(.25,{snapshot:snapshot(),attitude,groundRadius:6371000});
  const off=snapshot();off[13]=0;off[11]=0;
  plume.advance(.25,{snapshot:off,attitude,groundRadius:6371000});
  const particles=plume.particles([0,0,0]);assert.ok(particles.length>0);
  for(const p of particles)assert.ok(Math.hypot(...p.position)>=6371000+p.radius-1e-8);
});
