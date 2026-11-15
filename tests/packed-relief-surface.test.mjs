import test from 'node:test';
import assert from 'node:assert/strict';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const R=6371000,frame={cameraPosition:[0,0,R+20],bodyCenter:[0,0,0],bodyRadius:R,cameraHeight:20};
function packet(version=4){
  const d=24,c=d+49,p=new Float32Array(version===1?24:version===3?c:c+121);
  p.set([version,1,4,2,0,400,2,100,100]);p.fill(100,16,24);if(version===1)return p;p[15]=d;
  for(const [at,width,value]of version===3?[[d,3,200]]:[[d,3,200],[c,9,300]]){
    p[at]=1;p[at+2]=at+40;p[at+3]=1;
    p.set([0,0,R,R,1,0,0,width,0,1,0,width,0,0,1,1,(width-1)/2,(width-1)/2,1000,-1000,0,1,0,value,0,0,0,0,1,3855,0,0],at+4);
    p.fill(value,at+40,at+40+width*width);p[at+36]=40000;
  }
  if(version===4){p[d+37]=c;p[d+38]=1;p[d+39]=1;}return p;
}
test('base and point versions preserve the reference field and explicit nonruntime scope',()=>{
  for(const version of [1,3,4]){
    const s=createPackedReliefSurface(packet(version)),r=s.samplePosition([0,0,R],frame);
    assert.equal(r.height,version===1?100:200);assert.equal(r.field,-r.height);
    assert.equal(s.referenceOnly,true);assert.equal(s.gpuCertified,false);assert.equal(s.runtimeAdmitted,false);
  }
});
test('camera correction is masked inside actor support and added outside it',()=>{
  const s=createPackedReliefSurface(packet()),inside=s.samplePosition([0,0,R],frame);
  assert.equal(inside.cameraWeight,1);assert.equal(inside.actorMask,0);assert.equal(inside.height,200);
  const r=s.samplePosition([R*Math.tan(.0015),0,R],frame);
  assert.equal(r.actorWeight,0);assert.equal(r.cameraWeight,1);assert.ok(Math.abs(r.actorMask-.5)<1e-9);
  assert.ok(Math.abs(r.height-200)<1e-6);
  const back=s.samplePosition([0,0,-R],frame);
  assert.equal(back.actorWeight,0);assert.equal(back.cameraWeight,0);assert.equal(back.actorMask,1);assert.equal(back.height,100);
});
test('parent fine blend and polar values follow the same packet rather than a base-only mesh',()=>{
  const p=new Float32Array(24+602*602);p.set([1,1,4,2,-50,400,2,-50,150,24,602,35,12,.5,10800]);p.fill(100,16,24);p.fill(50,24);
  const s=createPackedReliefSurface(p),phi=25*Math.PI/180;
  assert.ok(Math.abs(s.samplePosition([0,R*Math.sin(phi),R*Math.cos(phi)],frame).height-50)<1e-8);
  assert.equal(s.samplePosition([0,R,0],frame).height,-50);assert.equal(s.samplePosition([0,-R,0],frame).height,150);
});
test('source and query validation fail closed; caller mutation cannot change the snapshot',()=>{
  const p=packet(),s=createPackedReliefSurface(p);p.fill(NaN);assert.equal(s.samplePosition([0,0,R],frame).height,200);
  for(const bad of [p,new Float32Array(2),new Float32Array(new SharedArrayBuffer(80))])assert.throws(()=>createPackedReliefSurface(bad));
  for(const bad of [[NaN,0,0],[0,0],[Infinity,0,0]])assert.throws(()=>s.samplePosition(bad,frame));
  assert.throws(()=>s.samplePosition([0,0,R],{...frame,bodyRadius:R+1}));
  for(const version of [1,3,4]){
    const bad=packet(version);bad[6]=0;assert.throws(()=>createPackedReliefSurface(bad),/bounds|envelope/i);
  }
});

test('real composed packet reference stays within observed centimetre residual across12305 retained GPU samples',async()=>{
  const root=n=>new URL('../docs/evidence/'+n+'/',import.meta.url);
  const e=loadRocketEvidence(root('composed-relief-controls-20261111'),[]);
  const p=loadRocketEvidence(root('atmosphere-query-samples-complete-20261111'),[]);
  const get=n=>e.blob(e.archive.cases.composed.files['probe/'+n]);
  const bytes=p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']);
  const s=createPackedReliefSurface(new Float32Array(Uint8Array.from(bytes).buffer));
  const h=await loadRayTransport('direct'),range=h.window.EngineWgslModuleSelector.functionRange;
  const current=h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),'atmosphere',
    {maxSpheres:32,worldGeometry:true,primaryWater:false,globalRelief:true,cloudTransport:false,reliefSourceCapability:'point-pair-v3-v4'});
  const executed=get('shader.wgsl').toString();
  for(const name of ['globalReliefField','globalReliefSampleHeight','globalReliefPrimaryHeight','globalReliefCoarseHeight',
    'globalReliefFineCoordinate','globalReliefFineWeight','globalReliefDirection','globalReliefRadialAltitude',
    'globalReliefPointActorMask','pointHeightCoordinate','pointHeightSample'])
    assert.equal(range(current,name).text,range(executed,name).text,name+' source changed');
  const input=get('input.bin'),actual=get('actual.bin'),context=JSON.parse(get('contexts.json'))[0];
  const keys=['field','parentHeight','altitude','actorMask','actorHeight','actorWeight','cameraHeight','cameraWeight'];
  const maxima=Array(8).fill(0);assert.equal(input.length/48,12305);assert.equal(actual.length,12305*32);
  for(let i=0;i<12305;i++){
    const t=input.readFloatLE(i*48+32),pos=[0,1,2].map(k=>Math.fround(input.readFloatLE(i*48+k*4)
      +Math.fround(input.readFloatLE(i*48+16+k*4)*t)));
    const result=s.samplePosition(pos,context);
    keys.forEach((key,k)=>{maxima[k]=Math.max(maxima[k],Math.abs(result[key]-actual.readFloatLE(i*32+k*4)));});
  }
  // Finite retained observations, not an all-points rounding or triangle bound.
  maxima.forEach((v,k)=>assert.ok(v<([3,5,7].includes(k)?4e-6:.01),keys[k]+': '+v));
  assert.ok(maxima[0]>.008,'Do not relabel the F64 model as byte-exact WGSL');
});
