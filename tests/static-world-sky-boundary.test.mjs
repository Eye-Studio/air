import test from 'node:test';
import assert from 'node:assert/strict';
import {createStaticWorldLayer} from '../engine/render/static-world-layer.mjs';
import {estimateAtmosphereSkyBoundary as estimate} from '../engine/render/atmosphere-sky-boundary.mjs';

const axes=[[1,0,0],[0,1,0],[0,0,1]];
const frame={renderWidth:64,renderHeight:32,fov:60,sunDir:{x:0,y:1,z:0},sunIntensity:36,
  enableSun:1,enableAtmosphere:1,atmosphereDensity:1};
const view=(id='mono',x=0)=>({viewId:id,renderOrigin:{x:1e15,y:0,z:0},camPos:{x,y:0,z:0},x:3,y:5});
const vp=Float32Array.from({length:16},(_,i)=>i/16);
const options=()=>({meshes:[{},{}],anchor:[1e15,10,0],axes,makeViewProjection:()=>vp.slice()});
function packet(layer,change={},v=view()){
  const capture=layer.captureFrame(),draws=capture.createForView(v,{...frame,...change});
  assert.equal(draws.length,2);assert.equal(draws[0].frame,draws[1].frame);
  capture.discard();return draws[0].frame;
}
const rgb=words=>Array.from(words.slice(60,63));
const expected=change=>estimate({sunDirection:[0,1,0],up:[0,1,0],sunIntensity:36,
  enableSun:true,enableAtmosphere:true,density:1,height:0,...change}).map(Math.fround);

test('static sky removes night floors and follows Sun, atmosphere and vacuum controls',()=>{
  const layer=createStaticWorldLayer(options());
  assert.deepEqual(rgb(packet(layer)),expected());
  for(const change of [{sunDir:{x:0,y:-1,z:0}},{enableSun:0},{enableSun:false},
    {enableAtmosphere:0},{enableAtmosphere:false},{atmosphereDensity:0},{sunIntensity:0}])
    assert.deepEqual(rgb(packet(layer,change)),[0,0,0]);
  assert.deepEqual(rgb(packet(layer,{enableSun:true,enableAtmosphere:true})),expected());
  assert.deepEqual(rgb(packet(layer,{enableAtmosphere:undefined})),[0,0,0]);
  layer.dispose();
});

test('static boundary scales with incident energy and uses shared density/twilight estimate',()=>{
  const layer=createStaticWorldLayer(options()),base=rgb(packet(layer));
  assert.deepEqual(rgb(packet(layer,{sunIntensity:72})),base.map(v=>v*2));
  assert.deepEqual(rgb(packet(layer,{atmosphereDensity:.25})),expected({density:.25}));
  const sun=[1,-.05,0];
  assert.deepEqual(rgb(packet(layer,{sunDir:{x:sun[0],y:sun[1],z:sun[2]}})),expected({sunDirection:sun}));
  assert.ok(rgb(packet(layer,{atmosphereDensity:.25})).every((v,i)=>v>0&&v<base[i]));
  layer.dispose();
});

test('authored planetary domain uses F64 anchor-minus-center, not camera position or guessed frame fields',()=>{
  const domain={gravityCenter:[1e15,-1000,0],radiusMeters:1000};
  const layer=createStaticWorldLayer({...options(),atmosphereDomain:domain});
  domain.gravityCenter[1]=0;domain.radiusMeters=1;
  assert.deepEqual(rgb(packet(layer)),expected({height:10}));
  assert.deepEqual(rgb(packet(layer,{},view('right',.01))),expected({height:10}));
  assert.deepEqual(rgb(packet(layer,{gravityCenter:[0,0,0],radius:1})),expected({height:10}));
  const radial=createStaticWorldLayer({...options(),atmosphereDomain:{gravityCenter:[1e15-1000,10,0],radiusMeters:1000}});
  assert.deepEqual(rgb(packet(radial)),expected({up:[1,0,0]}));
  layer.dispose();radial.dispose();
});

test('explicit domain rejects incomplete, nonfinite, degenerate or nonmetric metadata',()=>{
  for(const atmosphereDomain of [null,{}, {gravityCenter:[0,0,0]},
    {gravityCenter:[0,0,0],radius:1000},{gravityCenter:{x:0,y:0,z:0},radiusMeters:1000},
    ...[0,-1,NaN,Infinity].map(radiusMeters=>({gravityCenter:[0,0,0],radiusMeters})),
    {gravityCenter:[0,Infinity,0],radiusMeters:1000},{gravityCenter:[0,0],radiusMeters:1000}])
    assert.throws(()=>createStaticWorldLayer({...options(),atmosphereDomain}),/atmosphere domain/);
  assert.throws(()=>createStaticWorldLayer({...options(),atmosphereDomain:{gravityCenter:[1e15,10,0],radiusMeters:1000}}),/gravity center/);
});

test('lighting controls preserve geometry, direct Sun, ABI and presented per-view history',()=>{
  const layer=createStaticWorldLayer(options()),first=layer.captureFrame();
  const a=first.createForView(view(),frame)[0].frame;
  assert.equal(a.length,104);assert.equal(a.byteLength,416);
  assert.deepEqual(Array.from(a.slice(0,16)),Array.from(vp));
  assert.equal(a[29],10);assert.equal(a[98],0);
  const off=packet(layer,{enableAtmosphere:0});
  for(let i=0;i<104;i++)if(i<60||i>62)assert.equal(off[i],a[i],`word ${i}`);
  assert.deepEqual(Array.from(a.slice(52,60)),[0,1,0,Math.fround(.9),Math.fround(2.16),Math.fround(2.16*.98),Math.fround(2.16*.94),0]);
  assert.deepEqual(Array.from(packet(layer,{enableSun:0}).slice(56,60)),[0,0,0,0]);
  first.commit();
  const second=layer.captureFrame(),b=second.createForView(view('mono',.01),{...frame,enableAtmosphere:0})[0].frame;
  assert.equal(b[28],Math.fround(-.01));assert.equal(b[98],1);
  assert.deepEqual(b.slice(64,80),a.slice(0,16));assert.deepEqual(b.slice(80,96),a.slice(16,32));
  assert.equal(second.createForView(view('right',.032),frame)[0].frame[98],0);
  assert.equal(second.createForView(view('resized'),{...frame,renderWidth:32})[0].frame[98],0);
  assert.equal(second.createForView(view('mono'),{...frame,resetMotionBlur:true})[0].frame[98],0);
  second.discard();
  assert.equal(packet(layer)[98],1);assert.equal(packet(layer,{},view('right'))[98],0);
  assert.throws(()=>second.createForView(view(),frame),/expired/);layer.dispose();
});
