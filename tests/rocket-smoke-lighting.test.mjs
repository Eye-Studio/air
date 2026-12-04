import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import init,{RocketPlumeState} from '../assets/physics/rocket-flight/rocket-flight.js';
import {createRocketPlumeKernel} from '../engine/effects/rocket-plume-kernel.mjs';
import {createRocketPlumeWGSL} from '../shaders/webgpu/rocket-plume.mjs';
await init({module_or_path:await readFile(new URL('../assets/physics/rocket-flight/rocket-flight_bg.wasm',import.meta.url))});
const R=6371000,config={nozzles:[[0,-22.5,0]],nominalThrustN:100},origin=[0,R+2.5,-10];
const attitude={forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}};
function snapshot(){const s=new Float64Array(20);s[0]=1;s[2]=R+25;s[8]=1;s[11]=100;s[13]=1;s[14]=1;return s;}
const night={sunDir:{x:0,y:-1,z:0},sunIntensity:36,enableSun:1};
test('low Sun is spectrally extinguished before illuminating smoke; geometric visibility alone is not daylight',()=>{
 const plume=createRocketPlumeKernel(RocketPlumeState,{...config,persistentSmoke:true});
 try{
  const angle=-Math.PI/180;
  const frame={sunDir:{x:Math.cos(angle),y:Math.sin(angle),z:0},sunIntensity:36,enableSun:1,
   enableAtmosphere:1,atmosphereThickness:1,atmosphereDensity:1};
  const particle={position:[0,R+2000,0],radius:2,color:[1,1,1],opacity:.9,kind:'smoke'};
  const air=plume.shadeParticles([particle],[],origin,R,frame)[0];
  const bare=plume.shadeParticles([particle],[],origin,R,{...frame,enableAtmosphere:0})[0];
  assert.ok(bare.color[0]>.01,'Elevated cloud still sees geometric Sun below ground horizon');
  assert.ok(air.color[0]<bare.color[0]*.05);
  assert.ok(air.color[0]>air.color[1]&&air.color[1]>air.color[2]);
  assert.ok(air.color[2]<air.color[0]*.05);
  assert.equal(air.opacity,particle.opacity);
  assert.deepEqual(plume.shadeParticles([particle],[],origin,R,{...frame,atmosphereDensity:0})[0].color,bare.color);
  assert.deepEqual(plume.shadeParticles([particle],[],origin,R,{...frame,enableSun:0})[0].color,[0,0,0]);
  assert.throws(()=>plume.shadeParticles([particle],[],origin,R,{...frame,atmosphereDensity:NaN}),/atmosphere/);
 }finally{plume.dispose();}
});
test('actual shared Rust smoke loses flame illumination at cutoff without losing its coverage',()=>{
 const plume=createRocketPlumeKernel(RocketPlumeState,{...config,persistentSmoke:true});
 try{
  const s=snapshot();plume.advance(.1,{snapshot:s,attitude,groundRadius:R});
  const raw=plume.particles([0,0,0]).filter(p=>p.kind==='smoke'),lights=plume.lights([0,0,0],R);
  assert.ok(raw.length>0);const before=structuredClone(raw);
  const lit=plume.shadeParticles(raw,lights,origin,R,night);
  assert.ok(lit[0].color[0]>0&&lit[0].color[0]>lit[0].color[1]);
  s[11]=0;s[13]=0;plume.advance(0,{snapshot:s,attitude,groundRadius:R});
  assert.deepEqual(plume.lights([0,0,0],R),[]);
  const off=plume.shadeParticles(raw,[],origin,R,night);
  for(const p of off){assert.deepEqual(p.color,[0,0,0]);assert.ok(p.opacity>.5);}
  assert.deepEqual(raw,before);assert.equal(off[0].radius,raw[0].radius);assert.equal(off[0].opacity,raw[0].opacity);
  const day=plume.shadeParticles(raw,[],origin,R,{...night,sunDir:{x:0,y:1,z:0}});
  assert.ok(day[0].color.every(v=>v>0));
  assert.deepEqual(plume.shadeParticles(raw,[],origin,R,{...night,enableSun:0})[0].color,[0,0,0]);
 }finally{plume.dispose();}
});
test('persistent shared smoke coarsens at192 kernels, keeps growing and survives40s after cutoff',()=>{
 const plume=createRocketPlumeKernel(RocketPlumeState,{...config,persistentSmoke:true});
 try{
  const s=snapshot();let largest=0;
  for(let i=0;i<240;i++){
   plume.advance(.25,{snapshot:s,attitude,groundRadius:R});
   assert.ok(plume.counts().smoke<=192);assert.equal(plume.counts().flame,16);
  }
  assert.equal(plume.counts().smoke,192);
  for(const p of plume.particles([0,0,0]).filter(p=>p.kind==='smoke')){
   largest=Math.max(largest,p.radius);assert.ok(Math.hypot(...p.position)>=R+p.radius-1e-7);
  }
  assert.ok(largest>5);s[11]=0;s[13]=0;
  for(let i=0;i<160;i++)plume.advance(.25,{snapshot:s,attitude,groundRadius:R,wind:[1,0,0]});
  assert.equal(plume.counts().flame,0);assert.ok(plume.counts().smoke>0);
  assert.ok(plume.particles([0,0,0]).every(p=>p.kind==='smoke'&&p.opacity>0));
  for(let i=0;i<201;i++)plume.advance(.25,{snapshot:s,attitude,groundRadius:R});
  assert.equal(plume.counts().smoke,0);
 }finally{plume.dispose();}
});
test('lit smoke shader uses Beer extinction through a sphere chord without new bindings or loops',()=>{
 const source=createRocketPlumeWGSL({metricDepth:true,litSmoke:true});
assert.match(source,/-log\(max\(1.0 - in.colorOpacity.a/);assert.match(source,/1.0 - exp\(-tau \* chord \* lobes\)/);
 assert.match(source,/sqrt\(max\(1.0 - r2, 0.0\)\)/);assert.doesNotMatch(source,/\b(for|loop|while)\b/);
 assert.equal((source.match(/@group\(0\)/g)||[]).length,2);
 assert.throws(()=>createRocketPlumeWGSL({litSmoke:1}),/litSmoke/);
});
test('native shader assembly exports metric depth plume with litSmoke for shared HDR smoke',()=>{
 const assembler=readFileSync(new URL('../native/tools/assemble-shaders.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
 assert.match(assembler,/createRocketPlumeWGSL\(\{metricDepth:true,litSmoke:true\}\)/);
 const plumePass=readFileSync(new URL('../native/src/gfx/rocket_plume.rs',import.meta.url),'utf8').replaceAll('\r\n','\n');
 assert.match(plumePass,/include_str!\("\.\.\/\.\.\/shaders\/generated\/rocket-plume\.wgsl"\)/);
 assert.match(createRocketPlumeWGSL({metricDepth:true,litSmoke:true}),/-log\(max\(1.0 - in.colorOpacity.a/);
});
