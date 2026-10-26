import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import vm from 'node:vm';
import {join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createRocketMissionSpec,ROCKET_SITE,ROCKET_MESH_PIVOT,ROCKET_SIMULATION_STEP} from '../engine/game/rocket-mission-spec.mjs';
import init,{RocketFlight} from '../assets/physics/rocket-flight/rocket-flight.js';
import {JSDOM,VirtualConsole} from 'jsdom';
import initJolt from 'jolt-physics';

function actualScene(){
  const c=vm.createContext({window:{}});
  for(const file of ['world.js','bodies.js','scene.js'])vm.runInContext(readFileSync(new URL('../engine/'+file,import.meta.url),'utf8'),c);
  const {EngineWorld:w,EngineBodies:b,EngineScene:s}=c.window;
  const body=b.createDefaultWorld().primaryContext;
  const scene=s.createDefaultScene({sceneMode:'earth',spawnMode:'surface',maxSpheres:32,playerIndex:0,bodyCenter:body.center,bodyRadius:body.radius,normalize3:w.normalize3,sceneSeed:0x414952});
  const anchor=scene.localSurfacePoint(...ROCKET_SITE.vehicle),up=w.getUpAt(anchor,body.center);
  const right=w.normalize3(w.projectOnTangent(scene.startFrame.east,up));
  return {body,anchor,up,right,scene};
}
const input=actualScene();
test('mission data preserve existing web launch values and independent owned arrays',()=>{
  const data=createRocketMissionSpec(input),{body,anchor,up}=input;
  assert.deepEqual(data.body,[body.radius,body.g*body.radius*body.radius,1.225,8500,120000]);
  assert.deepEqual(data.state,[anchor.x-body.center.x,anchor.y-body.center.y,anchor.z-body.center.z,0,0,0,up.x,up.y,up.z,8000,0]);
  assert.deepEqual(data.components,[1,25000,200000,5500000,310,1]);
  assert.deepEqual(data.aerodynamics,[1,.3,15]);assert.equal(data.contact.mass_kg,233000);
  assert.deepEqual(data.contact.pivot,data.render.pivot);assert.deepEqual(data.render.pivot,[0,22.5,0]);
  assert.equal(data.step,1/120);assert.equal(data.camera.fov,70);assert.equal(data.camera.distance,160);
  data.contact.pivot[1]=99;data.components[2]=0;
  const next=createRocketMissionSpec(input);assert.equal(next.components[2],200000);assert.equal(next.contact.pivot[1],22.5);
  assert.deepEqual(ROCKET_MESH_PIVOT,[0,22.5,0]);
});
test('native build exporter consumes actual shared scene and mission data',()=>{
  const directory=mkdtempSync(join(tmpdir(),'air-rocket-spec-'));
  try {
    const path=join(directory,'rocket.json');const result=spawnSync(process.execPath,['native/tools/export-rocket-mission.mjs',path],{encoding:'utf8',windowsHide:true,timeout:30000});
    assert.equal(result.status,0,result.stderr);const actual=JSON.parse(readFileSync(path,'utf8'));
    const expected=createRocketMissionSpec(input),camera=input.scene.localSurfacePoint(...ROCKET_SITE.camera);
    expected.camera.position=['x','y','z'].map(k=>camera[k]-input.body.center[k]);
    // JSON's wire contract canonicalizes signed zero; all other numbers remain exact.
    assert.deepEqual(actual,JSON.parse(JSON.stringify(expected)));
    assert.ok(Math.abs(Math.hypot(...actual.state.slice(0,3))-actual.body[0]-25)<1e-7);
  }finally{assert.match(relative(tmpdir(),directory),/^air-rocket-spec-[^/\\]+$/);rmSync(directory,{recursive:true,force:true});}
});
test('invalid nonfinite or mirrored/degenerate authoring rejects at the boundary',()=>{
  for(const changes of [{body:{...input.body,g:0}},{body:{...input.body,radius:1e308}},{right:{x:0,y:0,z:0}},{up:input.right},{anchor:{x:NaN,y:0,z:0}}])assert.throws(()=>createRocketMissionSpec({...input,...changes}));
});
test('large world translation is subtracted in f64 before any native/GPU packing',()=>{
  const delta={x:1e12,y:-1e12,z:1e12},translate=v=>Object.fromEntries(['x','y','z'].map(k=>[k,v[k]+delta[k]]));
  const baseline=createRocketMissionSpec(input);
  const moved=createRocketMissionSpec({...input,body:{...input.body,center:translate(input.body.center)},anchor:translate(input.anchor)});
  assert.deepEqual(moved.body,baseline.body);
  for(let i=0;i<3;i++){
    assert.ok(Math.abs(moved.state[i]-baseline.state[i])<0.0003);
    assert.ok(Math.abs(moved.contact.origin[i]-baseline.contact.origin[i])<0.0003);
  }
});
test('actual WASM produces identical trajectory and fuel for shared and previous host packets',async()=>{
  await init({module_or_path:readFileSync(new URL('../assets/physics/rocket-flight/rocket-flight_bg.wasm',import.meta.url))});
  const data=createRocketMissionSpec(input),{body,anchor,up}=input;
  const oldBody=[body.radius,body.g*body.radius*body.radius,1.225,8500,120000];
  const oldState=[anchor.x-body.center.x,anchor.y-body.center.y,anchor.z-body.center.z,0,0,0,up.x,up.y,up.z,8000,0];
  const typed=a=>new Float64Array(a);
  const a=new RocketFlight(typed(data.body),typed(data.state),typed(data.components),typed(data.aerodynamics));
  const b=new RocketFlight(typed(oldBody),typed(oldState),typed([1,25000,200000,5500000,310,1]),typed([1,.3,15]));
  try {
    a.set_throttle(1);b.set_throttle(1);
    for(let i=0;i<120;i++){a.advance(data.step);b.advance(1/120);}
    assert.deepEqual(a.snapshot(),b.snapshot());assert.deepEqual(a.components(),b.components());
    assert.ok(a.snapshot()[15]>30);assert.ok(a.snapshot()[10]<233000);
    assert.equal(data.step,ROCKET_SIMULATION_STEP);
  }finally{a.free();b.free();}
});
test('actual browser mission host uses shared assets/camera/pad and can manually launch with real WASM/Jolt',async()=>{
  await init({module_or_path:readFileSync(new URL('../assets/physics/rocket-flight/rocket-flight_bg.wasm',import.meta.url))});
  const errors=[],console=new VirtualConsole();console.on('jsdomError',e=>errors.push(e.message));
  const dom=new JSDOM('<!doctype html><body></body>',{url:'https://localhost:4173/',virtualConsole:console});
  const previous={window:globalThis.window,fetch:globalThis.fetch,AbortController:globalThis.AbortController};
  globalThis.window=dom.window;globalThis.AbortController=dom.window.AbortController;
  const packet=JSON.parse(readFileSync(new URL('../assets/models/rocket/flight-mesh.json',import.meta.url),'utf8'));
  globalThis.fetch=async url=>{assert.equal(url,'assets/models/rocket/flight-mesh.json');return {ok:true,json:async()=>structuredClone(packet)};};
  let world;
  try {
    const {createRocketWorld}=await import('../env/browser/rocket-world.mjs');
    const controller=new dom.window.AbortController();let uploaded=0;
    world=await createRocketWorld({...input,document:dom.window.document,signal:controller.signal,Jolt:await initJolt(),
      rhi:{async uploadRigidMesh(mesh,options){uploaded++;assert.equal(mesh.indices.length,27120);assert.equal(options.flipY,true);assert.ok(options.colorURL.endsWith('.png'));return 42;},async prepareRocketPlume(){}},
      math:{mat4ViewProjRayMatch(){throw Error('No GPU view should be requested in this host-only test');}}});
    assert.equal(uploaded,1);assert.equal(world.cameraDefaults.fov,70);
    const follow=dom.window.document.querySelector('#rocketFollowCamera'),distance=dom.window.document.querySelector('#rocketCameraDistance');
    assert.equal(distance.value,'160');assert.equal(distance.min,'40');assert.equal(distance.max,'2000');
    follow.click();assert.equal(world.isFollowing(),true);assert.equal(follow.getAttribute('aria-pressed'),'true');assert.equal(distance.disabled,false);
    const step=[...dom.window.document.querySelectorAll('button')].find(b=>b.textContent==='+1 с тяги');
    assert.ok(step);step.click();
    const status=dom.window.document.querySelector('pre').textContent;assert.match(status,/Время 1\.00 с/);assert.match(status,/Огонь: да/);
    assert.deepEqual(errors,[]);
    const fuelText=()=>dom.window.document.querySelector('pre').textContent;
    const refill=dom.window.document.querySelector('#rocketRefuel');assert.ok(refill);
    refill.click();assert.match(fuelText(),/Топливо 200000\.0 кг/);assert.match(fuelText(),/Время 1\.00 с/);
    const stage=dom.window.document.querySelector('#rocketStageSeparation');assert.equal(stage.disabled,true);
    Object.defineProperty(dom.window.document,'hasFocus',{value:()=>true,configurable:true});
    Object.defineProperty(dom.window.document,'hidden',{value:false,configurable:true});
    dom.window.document.querySelector('#rocketEngineToggle').click();
    const key=(type,code,repeat=false)=>dom.window.dispatchEvent(new dom.window.KeyboardEvent(type,{code,repeat,bubbles:true,cancelable:true}));
    world.advance(0);key('keydown','KeyW');world.advance(100);world.advance(200);key('keyup','KeyW');
    assert.ok(Number(dom.window.document.querySelector('#rocketThrottle').value)>5,'held W increases thrust');
    key('keydown','KeyE');key('keyup','KeyE');assert.equal(dom.window.document.querySelector('#rocketThrottle').value,'0');
    const engine=dom.window.document.querySelector('#rocketEngineToggle');assert.match(engine.textContent,/Включить/);
    key('keydown','KeyE');key('keydown','KeyE',true);key('keyup','KeyE');assert.match(engine.textContent,/Выключить/);
    assert.ok(Number(dom.window.document.querySelector('#rocketThrottle').value)>5,'E restores previous throttle; repeat does not toggle twice');
    key('keydown','KeyS');for(let ms=300;ms<=600;ms+=100)world.advance(ms);key('keyup','KeyS');
    assert.equal(dom.window.document.querySelector('#rocketThrottle').value,'0','S crosses minimum into cutoff');
  }finally{try{world?.dispose();}finally{dom.window.close();Object.assign(globalThis,previous);}}
});
