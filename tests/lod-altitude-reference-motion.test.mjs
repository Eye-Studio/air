import test from 'node:test';
import assert from 'node:assert/strict';
import {boundLodAltitudeReferenceMotion as bound} from '../engine/terrain/lod-altitude-reference-motion.mjs';
const point=x=>({min:x,max:x});
function input(up=[1,0,0],sign=-1){return {origin:[10,2,3].map(point),direction:[sign,.1,.2].map(point),
  camera:[0,0,0].map(point),up:up.map(point),radius:point(6371000),cameraHeight:point(100),parameter:{min:0,max:10}};}
test('smooth reference derivatives enclose canonical-algebra derivatives even for nonunit fixed up',()=>{
  for(const up of [[1,0,0],[1.00000001,.0001,0],[.99999999,-.0001,.0001]])for(const sign of [-1,1]){
    const r=bound(input(up,sign));assert.equal(r.kind,'altitude-reference-motion');assert.equal(r.altitudeDerivativeSign,sign);
    for(let step=0;step<=100;step++){
      const t=step/10,rel=[10+sign*t,2+.1*t,3+.2*t],d=[sign,.1,.2];
      const v=rel.reduce((s,x,i)=>s+x*up[i],0),dv=d.reduce((s,x,i)=>s+x*up[i],0);
      const tangent=rel.map((x,i)=>x-up[i]*v),dt=d.map((x,i)=>x-up[i]*dv),z=6371100+v;
      const derivative=(z*dv+tangent.reduce((s,x,i)=>s+x*dt[i],0))/Math.hypot(z,...tangent);
      assert.ok(derivative>=r.altitudeDerivative.min&&derivative<=r.altitudeDerivative.max);
      const altitude=Math.hypot(z,...tangent)-6371000;
      assert.ok(r.referenceAltitude.min<=altitude&&altitude<=r.referenceAltitude.max);
    }
    assert.equal(r.runtimeAdmitted,false);
  }
});
test('reference stationary/tangent, malformed and singular domains remain fallback',()=>{
  assert.equal(bound({...input(),direction:[0,0,0].map(point)}).kind,'fallback');
  assert.equal(bound({...input(),radius:point(0)}).kind,'fallback');
  assert.equal(bound({...input(),up:null}).kind,'fallback');
  assert.equal(bound({...input(),parameter:{min:20,max:10}}).kind,'fallback');
});
test('explicit unsigned altitude rate can feed a composed field without claiming a signed margin',()=>{
  const args={...input(),direction:[0,0,0].map(point)};
  assert.equal(bound(args).kind,'fallback');
  const r=bound({...args,requireSigned:false});
  assert.equal(r.kind,'altitude-reference-motion');assert.equal(r.altitudeDerivativeSign,0);
  assert.equal(r.altitudeAbsDerivativeMin,0);assert.ok(r.altitudeDerivative.min<=0&&r.altitudeDerivative.max>=0);
  assert.throws(()=>bound({...args,requireSigned:1}),TypeError);
});

test('real rational altitude identity holds within host rounding, not bitwise F32 equivalence',()=>{
  for(const radius of [100000,6371000,100000000])for(const height of [-12000,.001,100,100000])
    for(const tangent of [0,1,100000]){
      const norm=Math.hypot(radius+height,tangent);
      const rational=(height*(2*radius+height)+tangent*tangent)/(norm+radius);
      const reference=norm-radius;
      assert.ok(Math.abs(rational-reference)<=8*Number.EPSILON*(radius+norm));
    }
});

test('f64 reference derivative encloses fixed uncertainty corners without assuming unit up',()=>{
  const ranges=[[-1.001,-.999],[.09,.11],[.19,.21],[.9999,1.0001],[-.0001,.0001],[-.0001,.0001]];
  const args={...input(),direction:ranges.slice(0,3).map(([min,max])=>({min,max})),
    up:ranges.slice(3).map(([min,max])=>({min,max}))};
  const result=bound(args);assert.equal(result.kind,'altitude-reference-motion');
  for(let mask=0;mask<64;mask++){
    const values=ranges.map((v,i)=>v[mask>>i&1]),direction=values.slice(0,3),up=values.slice(3);
    for(let k=0;k<=10;k++){
      const d=[10,2,3].map((x,i)=>x+direction[i]*k),v=d.reduce((s,x,i)=>s+x*up[i],0);
      const dv=direction.reduce((s,x,i)=>s+x*up[i],0),z=6371100+v;
      const tangent=d.map((x,i)=>x-up[i]*v),velocity=direction.map((x,i)=>x-up[i]*dv);
      const actual=(z*dv+tangent.reduce((s,x,i)=>s+x*velocity[i],0))/Math.hypot(z,...tangent);
      assert.ok(actual>=result.altitudeDerivative.min&&actual<=result.altitudeDerivative.max);
    }
  }
});
