import test from 'node:test';
import assert from 'node:assert/strict';
import {boundSmoothEdgeWeightReference as edge} from '../engine/world/smooth-edge-weight-reference.mjs';
import {boundPointSampleReferenceMotion as sample} from '../engine/world/point-sample-reference-motion.mjs';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildPlanetHeightEnvelopes} from '../engine/world/planet-height-envelope.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const p=x=>({min:x,max:x});
const included=(r,v)=>assert.ok(r.min<=v&&v<=r.max,`${v} outside [${r.min},${r.max}]`);

test('smooth edge reference covers left/right flanks, centre cusp and clamp boundaries',()=>{
  for(const blend of [1,2])for(const [lo,hi]of [[-1,0],[0,.7],[.4,1.2],[1,3],[1.8,2.2],[2.5,3.8],[4,5]]){
    const result=edge({coordinate:{min:lo,max:hi},speed:{min:-2,max:3},last:4,blend});
    for(let k=0;k<=100;k++){
      const x=lo+(hi-lo)*k/100,t=Math.max(0,Math.min(1,Math.min(x,4-x)/blend));
      included(result.value,t*t*(3-2*t));
      for(const speed of [-2,3]){
        const derivative=t>0&&t<1?6*t*(1-t)/blend*(x<2?speed:-speed):0;
        included(result.speed,derivative);
      }
    }
  }
  assert.deepEqual(edge({coordinate:{min:1.2,max:2.8},speed:p(10),last:4,blend:1}).speed,p(0));
  assert.throws(()=>edge({coordinate:p(1),speed:p(1),last:4,blend:3}),RangeError);
});

function fixture(){
  const frame=new Float32Array([0,0,0,100000,1,0,0,5,0,1,0,5,0,0,1,1,
    2,2,1000,-1000,0,1,0,0,0,0,0,0,1,3855,0,0]);
  const data=Float32Array.from({length:25},(_,i)=>5+2*(i%5)+3*Math.floor(i/5));
  return {frame,grid:buildHeightEnvelope({data,width:5,height:5}),origin:[-150,-20,0],
    direction:[1,Math.fround(.02),Math.fround(.1)],t0:0,t1:10};
}

test('point reference chains bilinear height motion and nonconstant edge blend motion',()=>{
  const args=fixture(),r=sample(args);assert.equal(r.status,'bounded');
  assert.ok(r.referenceWeightSpeed.max>0);
  for(let k=0;k<=100;k++){
    const t=k/10,[dx,dy,dz]=args.direction;
    const x=-150+dx*t,y=-20+dy*t,z=100000+dz*t,h=Math.hypot(x,z);
    const dh=(x*dx+z*dz)/h,cx=2+Math.atan2(x,z)*1000,cy=2-Math.atan2(y,h)*1000;
    const vx=(z*dx-x*dz)/(x*x+z*z)*1000,vy=-(h*dy-y*dh)/(h*h+y*y)*1000;
    included(r.referenceHeight,5+2*cx+3*cy);included(r.referenceHeightSpeed,2*vx+3*vy);
    const weight=cx*cx*(3-2*cx),speed=6*cx*(1-cx)*vx;
    included(r.referenceWeight,weight);included(r.referenceWeightSpeed,speed);
  }
  assert.equal(r.gpuCertified,false);assert.equal(r.runtimeAdmitted,false);
});

test('outside support is constant while support/coordinate/budget uncertainty stays unknown',()=>{
  const args=fixture(),outside=sample({...args,origin:[10000,-20,0]});
  assert.equal(outside.status,'bounded');assert.deepEqual(outside.referenceHeightSpeed,p(0));
  assert.deepEqual(outside.referenceWeight,p(0));
  assert.equal(sample({...args,origin:[-200,-20,0]}).status,'unknown');
  assert.equal(sample({...args,origin:[-1,0,0]}).status,'unknown');
  assert.equal(sample({...args,t1:100,maxCells:1}).status,'unknown');
  assert.equal(sample({...args,stablePointAngles:true}).status,'unknown');
  assert.equal(sample({...args,grid:buildHeightEnvelope({data:new Float32Array(9),width:3,height:3})}).status,'unknown');
});

test('fully opaque point interior keeps exact reference weight and zero blend motion',()=>{
  const r=sample({...fixture(),origin:[50,-20,0]});
  assert.equal(r.status,'bounded');assert.deepEqual(r.referenceWeight,p(1));
  assert.deepEqual(r.referenceWeightSpeed,p(0));
});

test('real-reference weight range never clips the separate rounded GPU weight envelope',()=>{
  const r=sample({...fixture(),origin:[-100,-20,0]});
  assert.equal(r.status,'bounded');assert.ok(r.referenceWeight.max<=1);
  assert.ok(r.gpuSample.weight.max>1);
  assert.equal(r.gpuSample.compositionAdmissible,false);assert.equal(r.gpuCertified,false);
});

test('actual actor/camera grid and frame snapshots support coupled local reference motion',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const bytes=e.blob(e.archive.cases.attribution.files['probe/global-relief.bin']);
  const model=buildPlanetHeightEnvelopes(new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)));
  let count=0;
  for(const [name,f]of Object.entries(model.frames)){
    const origin=[0,1,2].map(i=>Math.fround(f[i]+20*f[4+i]+30*f[8+i]));
    const direction=[0,1,2].map(i=>Math.fround(.1*f[4+i]+.02*f[8+i]+.03*f[12+i]));
    const r=sample({grid:model.getGrid(name),frame:new Float32Array(f),origin,direction,t0:1,t1:2});
    assert.equal(r.status,'bounded');assert.equal(r.gpuCertified,false);assert.equal(r.runtimeAdmitted,false);
    assert.ok(r.referenceWeight.min>=0&&r.referenceWeight.max<=1);count++;
  }
  assert.equal(count,2);
});

test('bilinear and edge weight source contract remains pinned',()=>{
  const code=readFileSync(new URL('../shaders/webgpu/global-relief.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
  const start=code.indexOf('fn pointHeightSample('),end=code.indexOf('\n}',start)+2;
  assert.ok(start>=0&&end>start);
  assert.equal(createHash('sha256').update(code.slice(start,end)).digest('hex'),
    'bb4e1a23cf1abbfc7b005c8e23473c15f9aea7e0a7238a131dc0cfea31e6569a');
});
test('reference-only point sampling preserves unknown GPU coordinates and independent analytic rates',()=>{
  const args=fixture(),r=sample({...args,referenceOnly:true});
  assert.equal(r.status,'bounded');assert.equal(r.referenceOnly,true);
  for(let k=0;k<=100;k++){
    const t=k/10,[dx,dy,dz]=args.direction;
    const x=-150+dx*t,y=-20+dy*t,z=100000+dz*t,h=Math.hypot(x,z);
    const vx=(z*dx-x*dz)/(x*x+z*z)*1000;
    const vy=-(h*dy-y*(x*dx+z*dz)/h)/(h*h+y*y)*1000;
    included(r.referenceHeightSpeed,2*vx+3*vy);
  }
  const zero=sample({...args,origin:[-1,0,0],referenceOnly:true});
  assert.equal(zero.status,'bounded');assert.equal(zero.gpuSample.status,'unknown');
  assert.equal(zero.runtimeAdmitted,false);assert.equal(zero.gpuCertified,false);
  assert.throws(()=>sample({...args,referenceOnly:1}),TypeError);
});
