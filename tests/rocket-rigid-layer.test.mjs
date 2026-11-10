import test from 'node:test';
import assert from 'node:assert/strict';
import {createRocketRigidLayer} from '../engine/game/rocket-rigid-layer.mjs';
const identity=Float32Array.from([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const center={x:0,y:-6371000,z:0};
function fixture(){const s=new Float64Array(20);s[0]=1;s[2]=6371025;s[8]=1;s[17]=Infinity;
  return {vehicle:{snapshot:s},attitude:{forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}}};}
const frame={fov:70,renderWidth:100,renderHeight:80,sunDir:{x:0,y:1,z:0},sunIntensity:20,enableSun:1};
const view={viewId:'mono',renderOrigin:{x:0,y:0,z:0},camPos:{x:0,y:0,z:0},width:100,height:80};

test('smoke cannot silently bypass shared lighting and upload its white albedo',()=>{
 const layer=createRocketRigidLayer({mesh:1,bodyCenter:center,bodyRadius:6371000,getFlight:fixture,
  makeViewProjection:()=>identity.slice(),getPlume:{particles:()=>[
   {position:[0,6371025,0],kind:'smoke',color:[1,1,1],opacity:.9,radius:1}]}});
 assert.throws(()=>layer.captureFrame(),/smoke requires shared lighting/);
 layer.dispose();
});
test('MRT frame uses correct body-center/origin, accepted history only and distinct stereo eyes',()=>{
  const flight=fixture(),layer=createRocketRigidLayer({mesh:42,bodyCenter:center,bodyRadius:6371000,getFlight:()=>flight,makeViewProjection:()=>identity.slice()});
  const initial=layer.captureFrame(),a=initial.createForView(view,frame)[0];
  assert.equal(a.mesh,42);assert.equal(a.frame.length,104);assert.equal(a.frame[29],2.5);assert.equal(a.frame[98],0);
  initial.discard();const discarded=layer.captureFrame();assert.equal(discarded.createForView(view,frame)[0].frame[98],0);discarded.commit();
  flight.vehicle.snapshot[1]=1;const next=layer.captureFrame();const left=next.createForView(view,frame)[0].frame;
  const right=next.createForView({...view,viewId:'right',camPos:{x:.04,y:0,z:0}},frame)[0].frame;
  assert.equal(left[98],1);assert.equal(left[28],1);assert.equal(left[92],0);
  assert.equal(right[98],0);assert.ok(Math.abs(right[28]-.96)<1e-6);assert.notEqual(right,left);
  next.commit();assert.throws(()=>next.createForView(view,frame),/expired/);layer.dispose();
});
test('reset invalidates motion and night-side sunlight is not left fully lit',()=>{
  const flight=fixture(),layer=createRocketRigidLayer({mesh:1,bodyCenter:center,bodyRadius:6371000,getFlight:()=>flight,makeViewProjection:()=>identity.slice()});
  const first=layer.captureFrame();first.createForView(view,frame);first.commit();
  const night=layer.captureFrame().createForView(view,{...frame,resetMotionBlur:true,sunDir:{x:0,y:-1,z:0}})[0].frame;
  assert.equal(night[56],0);assert.equal(night[98],0);assert.ok(night[60]<.02);layer.dispose();
});
test('plume captures accepted particle state once and rebases separately for each eye',()=>{
  let calls=0;
  const layer=createRocketRigidLayer({mesh:1,bodyCenter:center,bodyRadius:6371000,getFlight:fixture,
    makeViewProjection:()=>identity.slice(),getPlume:{particles(){calls++;return[{position:[1,6371025,0],kind:'flame',color:[1,0,0],opacity:1,radius:1}];}}});
  const captured=layer.captureFrame(),eye={...view,camRight:{x:1,y:0,z:0},camUp:{x:0,y:1,z:0}};
  const left=captured.plumeForView(eye,frame),right=captured.plumeForView({...eye,camPos:{x:.05,y:0,z:0}},frame);
  assert.equal(calls,1);assert.deepEqual(left.particles[0].position,[1,25,0]);
  assert.ok(Math.abs(right.particles[0].position[0]-.95)<1e-12);
  captured.discard();assert.throws(()=>captured.plumeForView(eye,frame),/expired/);layer.dispose();
});
