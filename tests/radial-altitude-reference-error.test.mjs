import test from 'node:test';
import assert from 'node:assert/strict';
import {boundRadialAltitudeReferenceError as bound} from '../engine/world/radial-altitude-reference-error.mjs';
const pointVector=a=>a.map(Math.fround);
function evaluate(a,t,rounded=false,flush=false,fmaPosition=false,inverseRoot=false){
  const F=x=>{const v=rounded?Math.fround(x):x;return flush&&Math.abs(v)<2**-126?0:v;};
  const add=(a,b)=>F(a+b),mul=(a,b)=>F(a*b),divide=(a,b)=>F(a/b);
  const d3=(a,b)=>add(add(mul(a[0],b[0]),mul(a[1],b[1])),mul(a[2],b[2]));
  const radial=a.cameraPosition.map((x,i)=>add(x,-a.bodyCenter[i]));
  const squared=d3(radial,radial),len=F(Math.sqrt(squared));
  const reciprocal=F(1/Math.sqrt(squared));
  const up=radial.map(x=>inverseRoot?mul(x,reciprocal):divide(x,len));
  const position=a.origin.map((x,i)=>fmaPosition?F(x+a.direction[i]*t):add(x,mul(a.direction[i],t)));
  const rel=position.map((x,i)=>add(x,-a.cameraPosition[i])),vertical=d3(rel,up);
  const tangent=rel.map((x,i)=>add(x,-mul(up[i],vertical))),h=add(a.cameraHeight,vertical),R=a.bodyRadius;
  const tt=d3(tangent,tangent),rh=add(R,h);
  return divide(add(mul(h,add(mul(2,R),h)),tt),add(F(Math.sqrt(add(mul(rh,rh),tt))),R));
}
const base=()=>({cameraPosition:[0,100,0],bodyCenter:[0,-6371000,0],bodyRadius:6371000,cameraHeight:100,
  origin:[0,100,0],direction:[0,-1,0],t0:1,t1:1000});
test('numerical error remains separate from real segment variation',()=>{
  const r=bound(base());assert.equal(r.status,'bounded');
  assert.ok(r.referenceRange.max-r.referenceRange.min>990);
  assert.ok(r.errorUpperM<1,'Numerical error is not the kilometre-long height range');
  assert.equal(r.runtimeAdmitted,false);assert.equal(r.gpuCertified,false);
});
test('rounded source simulations fit paired error over entire supplied segments',()=>{
  let samples=0;
  for(const bodyCenter of [[0,-6371000,0],pointVector([0,-2489482,-5864852])])
  for(const direction of [[0,-1,0],[1,-.01,0],[.5,-.7,.2],[1,0,0]]){
    const args={...base(),bodyCenter,direction:pointVector(direction)};
    const r=bound(args);assert.equal(r.status,'bounded');
    for(let i=0;i<=100;i++){
      const t=Math.fround(args.t0+(args.t1-args.t0)*i/100),reference=evaluate(args,t);
      assert.ok(reference>=r.referenceRange.min&&reference<=r.referenceRange.max);
      for(const flush of [false,true])for(const fma of [false,true])for(const inverseRoot of [false,true]){
        const value=evaluate(args,t,true,flush,fma,inverseRoot);
        assert.ok(Math.abs(value-reference)<=r.errorUpperM);samples++;
      }
    }
  }
  assert.equal(samples,6464);
});
test('unsupported/singular packed fields return unknown instead of a false error certificate',()=>{
  for(const args of [{...base(),bodyRadius:0},{...base(),direction:[0,-1/3,0]},
    {...base(),cameraPosition:[0,-6371000,0]},{...base(),t1:1e9}])assert.equal(bound(args).status,'unknown');
});
