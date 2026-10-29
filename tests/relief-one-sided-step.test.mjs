import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {installOneSidedReliefStep} from '../tools/candidates/relief-one-sided-step.mjs';
import {functionText} from '../tools/candidates/terrain-distance.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildOneSidedReliefFixture} from '../tools/relief-one-sided-fixture.mjs';

const scope={window:{}};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/global-relief.js',import.meta.url),'utf8'),scope);
const original=scope.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
const candidate=installOneSidedReliefStep(original);

test('monotone relief candidate is isolated and preserves field, normals, blend and spatial caps',()=>{
 assert.doesNotMatch(original,/field: f32\) -> vec3f|trace.w > 1.5/);
 for(const name of ['globalReliefField','globalReliefNormal','globalReliefPointTraceDistance'])
  assert.equal(functionText(candidate,name),functionText(original,name));
 const local=functionText(candidate,'globalReliefPointLocalTrace');
 assert.match(local,/field > 0.0 && globalReliefRadialAltitude\(pos\) >= globalRelief\[4\]/);
 assert.match(local,/derivative.x > margin \+ 0.000001/);
 assert.match(local,/return vec3f\(sqrt\(1.0 \+ slope \* slope\) \* 1.001, reach, 0.0\)/);
 assert.match(local,/return vec3f\(\(magnitude \* 1.001 \+ 0.0001 \* rdLen\) \/ rdLen, reach, 1.0\)/);
 const loop=functionText(candidate,'intersectGlobalReliefDistance');
 assert.match(loop,/retryConservative \|\| trace.w > 1.5/);
 assert.match(loop,/if \(!retryConservative && factor > 1.0/);
 assert.match(loop,/trace.w < 0.5/);
 assert.throws(()=>installOneSidedReliefStep(candidate),/policy changed/);
 assert.throws(()=>installOneSidedReliefStep(original.replace('reach, 1.0);','reach, 7.0);')),/policy changed/);
});

test('positive monotone certificate cannot enter a growing tolerance band',()=>{
 for(const rdLen of [.001,.1,1,10])for(const start of [.051,.2,5,1000])
  for(const lo of [.001,.1,1,30])for(const hi of [lo,lo+1,lo+100]){
   const margin=Math.max(Math.abs(lo),Math.abs(hi))*.001+.0001*rdLen;
   if(!(lo>margin+1e-6))continue;
   for(const t0 of [0,1000,1000000]){
    const tolerance=t=>Math.max(.05,Math.abs(t)*1e-6);
    const f0=start+tolerance(t0);
    for(const dt of [.01,1,100,1e5])assert.ok(f0+(lo-margin)*dt>tolerance(t0+dt));
   }
  }
});

test('actual scalar loop keeps work bounded for a certified monotone empty interval',()=>{
 const loop=functionText(candidate,'intersectGlobalReliefDistance');
 const body=loop.slice(loop.indexOf('{'));
 function run(){
  let calls=0;
  const context={GLOBAL_RELIEF_MAX_STEPS:384,GLOBAL_RELIEF_OVERRELAX:1.5,
   globalRelief:[3,1,4,2,-12000,10000,10],globalReliefEnabled:()=>true,
   uGravityBodyRadius:()=>6371000,intersectGravityBodyShellRange:()=>({x:0,y:100}),
   length:Math.abs,normalize:x=>x,uCamPos:()=>1,uBodyCenter:()=>0,uCameraHeight:()=>0,
   cross:()=>0,min:Math.min,max:Math.max,abs:Math.abs,sqrt:Math.sqrt,
   select:(a,b,c)=>c?b:a,clamp:(x,a,b)=>Math.min(b,Math.max(a,x)),
   globalReliefTraceSample:t=>{calls++;return {x:1+t*.1,y:.001,z:10,w:2};}};
  vm.runInNewContext(`function march(ro,rd,minT,maxT)${body};result=march(0,1,0,100);`,context);
  assert.equal(context.result,-1);return calls;
 }
 assert.ok(run()<=12);
});

test('actual dry/wet production shader consumers validate with isolated monotone relief',{
 skip:!process.env.AIR_WGSL_VALIDATOR,
},async()=>{
 const {ray,manifest}=await loadRayTransport('glass'),previous=ray.createGlobalReliefWGSL;
 try{
  ray.createGlobalReliefWGSL=()=>installOneSidedReliefStep(previous());
  for(const primaryWater of [false,true])for(const kind of ['direct','glass','specular']){
   const code=manifest.buildRayPassWGSL(ray,kind,{maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater,cloudTransport:false});
   const checked=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
   assert.ifError(checked.error);assert.equal(checked.status,0,checked.stdout+checked.stderr);
  }
 }finally{ray.createGlobalReliefWGSL=previous;}
});

test('GPU fixture keeps baseline geometry independent and includes hit/miss/inside/blend rays',()=>{
 const fixture=buildOneSidedReliefFixture();
 assert.equal(fixture.cases.length,224);assert.equal(fixture.scenarios.length,3);
 assert.ok(fixture.labels.some(c=>c.height<0));assert.ok(fixture.labels.some(c=>c.x>.49||c.y>.49));
 assert.doesNotMatch(fixture.sources[0],/trace.w > 1.5|certificateCount\+\+/);
 assert.match(fixture.sources[1],/certificateCount\+\+/);
 assert.equal((fixture.sources[0].match(/queryCount\+\+/g)||[]).length,1);
 assert.equal((fixture.sources[1].match(/queryCount\+\+/g)||[]).length,1);
 for(const fixtureSource of fixture.sources)assert.match(fixtureSource,/f32\(certificateCount\),1234\./);
 for(const scenario of fixture.scenarios){assert.equal(scenario.packet[0],3);assert.ok(scenario.packet.every(Number.isFinite));}
});
