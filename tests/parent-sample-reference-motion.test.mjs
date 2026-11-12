import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {boundParentSampleReferenceMotion as bound} from '../engine/world/parent-sample-reference-motion.mjs';
const grid=buildHeightEnvelope({data:new Float32Array(32).fill(20),width:8,height:4,periodicX:true});
const base={parentGrid:grid,northPole:20,southPole:20,cameraPosition:[0,0,6371100],
  bodyCenter:[0,0,0],bodyRadius:6371000,cameraHeight:100,origin:[100,200,6371100],
  direction:[1,.5,-1],t0:0,t1:10,width:8,height:4};
test('constant parent encloses zero height motion',()=>{
  const r=bound(base);assert.equal(r.status,'bounded');
  assert.ok(r.referenceHeight.min<=20&&r.referenceHeight.max>=20);
  assert.ok(r.referenceHeightSpeed.min<=0&&r.referenceHeightSpeed.max>=0);
  assert.equal(r.runtimeAdmitted,false);
});
test('unknown coordinates, invalid shape and derivative budget refuse admission',()=>{
  for(const change of [{origin:[0,0,6371100],direction:[1,0,0]},{width:9},{maxCells:0}])
    assert.equal(bound({...base,...change}).status,'unknown');
});
test('fine interior constant replacement remains bounded without promoting GPU flags',()=>{
  const fineGrid=buildHeightEnvelope({data:new Float32Array(602*602).fill(40),width:602,height:602});
  const r=bound({...base,origin:[300000,200,6371100],fineGrid,fineTile:[36,17]});
  assert.equal(r.status,'bounded');
  assert.ok(r.referenceHeight.min<=40&&r.referenceHeight.max>=40);
  assert.ok(r.referenceHeightSpeed.min<=0&&r.referenceHeightSpeed.max>=0);
  assert.equal(r.gpuCertified,false);
});
test('fine transition includes height contrast times changing blend weight',()=>{
  const fineGrid=buildHeightEnvelope({data:new Float32Array(602*602).fill(40),width:602,height:602});
  const args={...base,origin:[27800,200,6371100],fineGrid,fineTile:[36,17]};
  const r=bound(args);assert.equal(r.status,'bounded');
  const degrees=Math.fround(57.295779513082322865);
  for(let i=0;i<=100;i++){
    const t=i/10,x=27800+t,z=6371100-t;
    const east=Math.atan2(x,z)*degrees,u=east/.5;
    const rate=20*6*u*(1-u)/.5*(z+x)/(x*x+z*z)*degrees;
    assert.ok(r.referenceHeightSpeed.min<=rate&&rate<=r.referenceHeightSpeed.max);
  }
  assert.ok(r.referenceHeightSpeed.min>0);
});
test('explicit reference-only sampling crosses zero longitude without promoting GPU sample',()=>{
  const r=bound({...base,origin:[0,0,6371100],direction:[1,0,0],referenceOnly:true});
  assert.equal(r.status,'bounded');assert.equal(r.referenceOnly,true);
  assert.equal(r.gpuSample.status,'unknown');
  assert.ok(r.referenceHeight.min<=20&&r.referenceHeight.max>=20);
  assert.ok(r.referenceHeightSpeed.min<=0&&r.referenceHeightSpeed.max>=0);
  assert.equal(r.runtimeAdmitted,false);assert.equal(r.gpuCertified,false);
  assert.equal(bound({...base,referenceOnly:true,maxCells:0}).status,'unknown');
  assert.throws(()=>bound({...base,referenceOnly:'yes'}),TypeError);
});
