import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {computeSunLensTransmission as compute} from '../engine/render/sun-lens-transmission.mjs';
import {createLocalFogVolume} from '../engine/world/local-fog-volume.mjs';
import {computeSunBeamTransmission} from '../engine/render/sun-beam-transmission.mjs';
import {createSunLensTransmissionOwner as createOwner} from '../rhi/sun-lens-transmission.mjs';
import {SUN_LENS_PASSES,sunLensLayoutDescriptor,createSunLensTransmissionWGSL as shader} from '../shaders/webgpu/sun-lens-transmission.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {realSourceSession} from './helpers/pro-real-source-session.mjs';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const view={renderOrigin:{x:0,y:0,z:0},camPos:{x:0,y:2,z:0},bodyCenter:{x:0,y:-6371000,z:0}};
const frame={enableSun:1,enableAtmosphere:1,atmosphereDensity:1,atmosphereThickness:1,gravityBodyRadius:6371000,sunDir:{x:0,y:1,z:0}};

test('Sun lens air extinction is spectral, Sun/air-off and vacuum controls do not invent light',()=>{
 const rgb=Array.from(compute({view,frame})).slice(0,3);
 assert.ok(rgb[0]>rgb[1]&&rgb[1]>rgb[2]&&rgb[2]>0);
 for(let i=0;i<3;i++){
  const expected=Math.exp(-([5.802e-6,13.558e-6,33.100e-6][i]+5e-6*.35)*8500*Math.exp(-4/8500));
  assert.ok(Math.abs(rgb[i]-expected)<.0002,'vertical exponential column quadrature');
 }
 assert.deepEqual(Array.from(compute({view,frame:{...frame,enableSun:0}})),[0,0,0,0]);
 for(const change of [{enableAtmosphere:0},{atmosphereDensity:0},{gravityBodyRadius:0}])
  assert.deepEqual(Array.from(compute({view,frame:{...frame,...change}})),[1,1,1,0]);
 const orbit={...view,camPos:{x:0,y:200000,z:0}};
 assert.ok(compute({view:orbit,frame})[2]>.999999);
 const sunset=compute({view,frame:{...frame,sunDir:{x:1,y:0,z:0}}});
 assert.ok(sunset[2]<rgb[2]&&sunset[0]>sunset[2]);
});

test('fog lens extinction is camera-to-Sun only and subtracts F64 anchors before offsets',()=>{
 const huge=2**50,volume=createLocalFogVolume({center:[huge,0,0],radii:[10,10,10]}),v={renderOrigin:{x:huge,y:0,z:0},camPos:{x:.0625,y:0,z:0},bodyCenter:{x:0,y:0,z:0}};
 const f={...frame,gravityBodyRadius:0,sunDir:{x:1,y:0,z:0}},expected=computeSunBeamTransmission({volume,view:v,sunDirection:f.sunDir}).transmission;
 const packet=compute({view:v,frame:f,volume});
 assert.equal(packet.byteLength,16);assert.deepEqual(Array.from(packet),[Math.fround(expected),Math.fround(expected),Math.fround(expected),0]);
 assert.deepEqual(Array.from(compute({view:v,frame:{...f,enableAtmosphere:0},volume})),[1,1,1,0]);
 const before=JSON.stringify({view:v,frame:f,volume});compute({view:v,frame:f,volume});assert.equal(JSON.stringify({view:v,frame:f,volume}),before);
});

test('Sun lens owner preserves separate view uploads and cleans failed setup',()=>{
 globalThis.GPUBufferUsage={UNIFORM:1,COPY_DST:2};
 const writes=[],buffers=[];
 const device={createBuffer(){const b={dead:false,destroy(){this.dead=true;}};buffers.push(b);return b;},createBindGroup:x=>x,
  queue:{writeBuffer(buffer,offset,p){writes.push({buffer,p:new Float32Array(p)});}}};
 const owner=createOwner(device,{}),a=owner.prepare(0,{view,frame}),b=owner.prepare(1,{view,frame:{...frame,enableSun:0}});
 assert.notEqual(a,b);assert.notEqual(writes[0].buffer,writes[1].buffer);assert.ok(writes[0].p[0]>0);assert.equal(writes[1].p[0],0);
 assert.equal(owner.prepare(0,{view,frame}),a);
 for(const slot of [-1,64,NaN,.5])assert.throws(()=>owner.prepare(slot,{view,frame}),/slot/);
 owner.dispose();owner.dispose();assert.ok(buffers.every(b=>b.dead));assert.throws(()=>owner.prepare(0,{view,frame}),/closed/);
 device.createBindGroup=()=>{throw Error('injected');};const failed=createOwner(device,{});
 assert.throws(()=>failed.prepare(0,{view,frame}),/injected/);assert.equal(buffers.at(-1).dead,true);failed.dispose();
});

test('optical shader changes only solar tint/streak, keeping headlamp branch and default ABI',async()=>{
 const {ray,manifest}=await loadRayTransport('glass');
 const available=new Set(manifest.listRayPasses().map(p=>p.id));
 for(const pass of SUN_LENS_PASSES.filter(p=>available.has(p))){
  const base=manifest.buildRayPassWGSL(ray,pass,{maxSpheres:32,worldGeometry:true,primaryWater:false}),variant=shader(base);
  assert.match(variant,/@group\(2\) @binding\(0\)/);assert.equal(base.includes('sunLensTransmission'),false);
  const headlamp=base.slice(base.indexOf('  if (uPlayerLensIntensity()'));
  assert.ok(variant.includes(headlamp));
  assert.throws(()=>shader(variant),/already/);
 }
 assert.throws(()=>shader('drift'),/boundary/);
});

test('actual target dispatcher binds optional optics only on declared passes and rejects before encoding',()=>{
 const source=read('rhi/webgpu-frame-targets.js'),start=source.indexOf('      dispatchProRender('),end=source.indexOf('      dispose()',start);
 assert.ok(start>=0&&end>start,'dispatcher method boundaries');
 const groups=[],events=[],context={targetWidth:8,targetHeight:8,aerialComparison:null};
 const api=new Function(...Object.keys(context),'return {'+source.slice(start,end)+'};')(...Object.values(context));
 const encoder={beginComputePass(){events.push('begin');return{setPipeline(){},setBindGroup(i,g){groups.push([i,g]);},dispatchWorkgroups(){},end(){events.push('end');}};}};
 const pro={pipelines:{output:{}},hasSunLens:id=>id==='output'},optics={};
 assert.throws(()=>api.dispatchProRender(encoder,pro,{}, {output:{}},{outputOnly:true}),/binding required/);assert.deepEqual(events,[]);
 api.dispatchProRender(encoder,pro,{}, {output:{}},{outputOnly:true,sunLensBindGroup:optics});
 assert.equal(groups.find(([i])=>i===2)[1],optics);assert.deepEqual(events,['begin','end']);
});

test('real pipeline library selects matching shader/layout only for the explicit capability',async()=>{
 const api={passes:SUN_LENS_PASSES,layout:sunLensLayoutDescriptor,shader};
 const session=await realSourceSession({sunLensAPI:api});
 const legacy=await session.create();assert.equal(legacy.sunLensLayout,null);assert.equal(legacy.hasSunLens('output'),false);
 assert.ok(session.codes.every(s=>!s.includes('sunLensTransmission')));
 const changed=await session.create({sunLensTransmission:true});
 assert.ok(changed.sunLensLayout);assert.equal(changed.hasSunLens('output'),true);assert.equal(changed.hasSunLens('trace'),false);
 assert.equal(changed.pipelines.output.descriptor.layout.bindGroupLayouts.length,3);
 assert.ok(session.codes.some(s=>s.includes('@group(2) @binding(0) var<uniform> sunLensTransmission')));
 await assert.rejects(session.create({sunLensTransmission:1}),/boolean/);
 const missing=await realSourceSession();await assert.rejects(missing.create({sunLensTransmission:true}),/module required/);
 await legacy.stopCompilation();await changed.stopCompilation();
});
