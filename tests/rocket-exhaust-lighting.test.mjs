import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {rocketExhaustLights,rocketSkyFill} from '../engine/effects/rocket-exhaust-lighting.mjs';
import {createRocketRigidLayer} from '../engine/game/rocket-rigid-layer.mjs';
const radius=6371000;
function state(){const s=new Float64Array(20);s[0]=1;s[2]=radius+25;s[8]=1;s[11]=5500000;s[13]=1;return s;}
const attitude={forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}};
const author={attitude,nozzles:[[0,-22.5,0],[3.5,-22.5,0]],nominalThrustN:5500000,bodyRadius:radius};
test('finite exhaust segments remain above the surface and vanish on cutoff',()=>{
 const snapshot=state(),lights=rocketExhaustLights({...author,snapshot});assert.equal(lights.length,2);
 for(const l of lights){assert.ok(l.emission>0&&l.radius>0);assert.ok(l.p0[1]>l.p1[1]);
  for(let j=0;j<=20;j++){const p=l.p0.map((v,i)=>v+(l.p1[i]-v)*j/20);assert.ok(Math.hypot(...p)>=radius+.049999);}}
 snapshot[13]=0;assert.deepEqual(rocketExhaustLights({...author,snapshot}),[]);
 snapshot[13]=1;snapshot[11]=0;assert.deepEqual(rocketExhaustLights({...author,snapshot}),[]);
});
test('power, altitude and attitude affect emitter geometry, with a fixed nozzle budget',()=>{
 const snapshot=state();snapshot[2]+=100;
 const full=rocketExhaustLights({...author,snapshot});assert.equal(full[0].p0[1]-full[0].p1[1],14);
 snapshot[11]/=4;const low=rocketExhaustLights({...author,snapshot});assert.equal(low[0].emission,full[0].emission/4);
 assert.equal(low[0].p0[1]-low[0].p1[1],7);
 snapshot[7]=1;snapshot[8]=0;
 const tilted=rocketExhaustLights({...author,snapshot,attitude:{...attitude,forward:{x:1,y:0,z:0},right:{x:0,y:-1,z:0}}});
 assert.ok(tilted[0].p1[0]<tilted[0].p0[0]);assert.equal(tilted.length,2);
});
test('night, disabled sun, disabled atmosphere and zero density have no self-lit sky fill',()=>{
 const f={enableSun:1,enableAtmosphere:1,sunIntensity:36,atmosphereDensity:1},p=[0,radius,0];
 assert.equal(rocketSkyFill(p,[0,1,0],f),1);assert.equal(rocketSkyFill(p,[0,-1,0],f),0);
 for(const change of [{enableSun:0},{enableAtmosphere:0},{sunIntensity:0},{atmosphereDensity:0}])
  assert.equal(rocketSkyFill(p,[0,1,0],{...f,...change}),0);
 assert.ok(rocketSkyFill(p,[1,0,0],f)>0);assert.ok(rocketSkyFill(p,[1,0,0],f)<1);
});
test('one captured source snapshot rebases emitters per view and expires with the frame',()=>{
 const snapshot=state(),center={x:1e12,y:-radius,z:-1e12};
 const layer=createRocketRigidLayer({mesh:1,bodyCenter:center,bodyRadius:radius,getFlight:()=>({vehicle:{snapshot},attitude}),
  makeViewProjection:()=>new Float32Array(16),nozzles:author.nozzles,nominalThrustN:author.nominalThrustN});
 const capture=layer.captureFrame(),origin={x:center.x,y:0,z:center.z};snapshot[11]=0;
 const lights=capture.lightsForOrigin(origin);assert.equal(lights.length,2);assert.equal(lights[0].p0[1],2.5);
 lights[0].p0[0]=999;assert.equal(capture.lightsForOrigin(origin)[0].p0[0],0);
 assert.equal(capture.lightsForOrigin({...origin,x:origin.x+.25})[0].p0[0],-.25);
 capture.discard();assert.throws(()=>capture.lightsForOrigin(origin),/expired/);layer.dispose();
});
test('browser admits source capability at startup and packs emitters before authored lamps',()=>{
 const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
 assert.match(app,/lineLighting: rocketMission \|\|/);
 assert.ok(app.indexOf('lightsForOrigin(renderOrigin)')<app.indexOf("if (obj.type !== 'lineLight'"));
 assert.match(app,/if \(skipSceneRender\) rocketRenderFrame\?\.discard\(\)/);
});
test('actual rigid frame has zero direct and ambient radiance in deep planetary night',()=>{
 const snapshot=state();snapshot[13]=0;snapshot[11]=0;
 const layer=createRocketRigidLayer({mesh:1,bodyCenter:{x:0,y:-radius,z:0},bodyRadius:radius,
  getFlight:()=>({vehicle:{snapshot},attitude}),makeViewProjection:()=>new Float32Array(16)});
 const capture=layer.captureFrame(),view={renderOrigin:{x:0,y:0,z:0},camPos:{x:0,y:0,z:0},width:128,height:128};
 const frame={sunDir:{x:0,y:-1,z:0},enableSun:1,enableAtmosphere:1,sunIntensity:36,atmosphereDensity:1};
 const night=capture.createForView(view,frame)[0].frame;
 assert.deepEqual(Array.from(night.slice(56,64)),Array(8).fill(0));
 const day=capture.createForView(view,{...frame,sunDir:{x:0,y:1,z:0}})[0].frame;
 assert.ok(day[56]>0&&day[60]>0);capture.discard();layer.dispose();
});
