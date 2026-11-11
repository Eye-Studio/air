import test from 'node:test';
import assert from 'node:assert/strict';
import {heightPolynomialBoundsWgsl as source} from '../shaders/webgpu/height-polynomial-bounds.mjs';
import {f32IntervalCoreWgsl as core} from '../shaders/webgpu/f32-interval-core.mjs';
import {boundHeightPolynomial} from '../engine/world/height-polynomial-envelope.mjs';
import * as f from '../engine/world/f32-coordinate-interval.mjs';

const P=x=>f.interval(x,x),R=Math.fround;
const inside=(b,v)=>assert.ok(b.min<=v&&v<=b.max,`${v} not in ${JSON.stringify(b)}`);
const endpoints=b=>b.min===b.max?[b.min]:[b.min,b.max];
// CPU reasoning mirror with existing CPU interval operations, NOT execution
// of the WGSL or proof of its compilation/driver behavior.
function model(inputs){
  if(inputs.length!==6||inputs.some((b,i)=>!b||!Number.isFinite(b.min)||!Number.isFinite(b.max)||b.min>b.max
    ||b.min<(i<3?-12000:-.25)||b.max>(i<3?12000:1.25)))throw RangeError('domain');
  let reference=null,count=0;
  const visit=(i,v)=>{
    if(i<6){for(const x of endpoints(inputs[i]))visit(i+1,[...v,P(x)]);return;}
    count++;const [p,a,c,alpha,w,m]=v;
    const corner=f.sub(f.add(f.add(f.sub(p,f.mul(p,alpha)),f.mul(a,alpha)),f.mul(f.mul(c,w),m)),f.mul(f.mul(p,w),m));
    reference=reference?f.interval(Math.min(reference.min,corner.min),Math.max(reference.max,corner.max)):corner;
  };visit(0,[]);
  const [p,a,c,alpha,w,m]=inputs.map(b=>P(Math.max(Math.abs(b.min),Math.abs(b.max)))),one=P(1);
  const wm=f.mul(w,m),scale=f.add(f.add(f.mul(p,f.add(f.add(one,alpha),wm)),f.mul(a,alpha)),f.mul(f.mul(c,w),m));
  const unweighted=f.add(f.add(f.mul(P(2),p),a),c),base=P(Math.max(1,unweighted.max));
  const amplification=f.mul(f.mul(f.add(one,alpha),f.add(one,w)),f.add(one,m));
  const reserve=f.add(f.mul(scale,P(2**-16)),f.mul(f.mul(base,amplification),P(128*2**-126)));
  return {bound:f.add(reference,f.interval(-reserve.max,reserve.max)),count,reserve:reserve.max};
}
function scalar(v,mode,ftz=false){
  const r=x=>{const y=R(x);return ftz&&Math.abs(y)<2**-126?0:y;};
  const add=(a,b)=>r(a+b),sub=(a,b)=>r(a-b),mul=(a,b)=>r(a*b);
  const [p,a,c,alpha,w,m]=v;
  if(mode===0)return add(add(mul(p,sub(1,alpha)),mul(a,alpha)),mul(mul(sub(c,p),w),m));
  if(mode===1)return add(add(mul(p,sub(1,alpha)),mul(a,alpha)),mul(sub(c,p),mul(w,m)));
  if(mode===2)return sub(add(add(sub(p,mul(p,alpha)),mul(a,alpha)),mul(mul(c,w),m)),mul(mul(p,w),m));
  return r(r(p*(1-alpha)+a*alpha)+r((c-p)*w*m));
}

test('agreed six-interval API has only core dependencies and no output clamp/bindings',()=>{
  assert.match(source,/fn airHeightPolynomialBounds\(parent:vec2f,actor:vec2f,camera:vec2f,actorWeight:vec2f,cameraWeight:vec2f,mask:vec2f\)->vec2f/);
  assert.doesNotMatch(source,/@group|@binding|@compute|clamp\(/);
  assert.match(source,/inputs\[i\]\.x < -12000\.0\|\|inputs\[i\]\.y>12000\.0/);
  assert.match(source,/inputs\[i\]\.x < -0\.25\|\|inputs\[i\]\.y>1\.25/);
  const names=[...source.matchAll(/\bfn (\w+)\(/g)].map(m=>m[1]);
  for(const [name]of source.matchAll(/\bair\w+(?=\()/g))assert.ok(names.includes(name)||core.includes('fn '+name+'('),name);
});

test('dynamic enumeration skips equal endpoints only and retains all distinct real corners',()=>{
  assert.match(source,/counts\[i\]=select\(1u,2u,inputs\[i\]\.x!=inputs\[i\]\.y\);cornerCount\*=counts\[i\]/);
  assert.match(source,/cornerIndex<cornerCount/);assert.match(source,/remaining%counts\[i\]/);
  for(const [inputs,count]of [
    [[P(10),P(20),P(30),P(0),P(1),P(1)],1],
    [[f.interval(-10,10),f.interval(20,30),P(40),P(0),P(1),P(1)],4],
    [[f.interval(-10,10),f.interval(20,30),f.interval(40,50),f.interval(-.25,1.25),f.interval(0,1),f.interval(-.25,1.25)],64],
  ])assert.equal(model(inputs).count,count);
  const v=model([P(10),P(20),P(30),P(1),P(1),P(1)]).bound;inside(v,40);assert.ok(v.min>30);
});

test('uniform coefficients dominate gamma64 and unweighted camera FTZ amplification is retained',()=>{
  const u=2**-23;assert.ok(2**-16>64*u/(1-64*u));assert.ok(128>64/(1-64*u));
  assert.match(source,/airIvAdd\(airIvAdd\(airIvMul\(airIvPoint\(2\.0\),p\),a\),c\)/);
  assert.match(source,/airIvMul\(flushScale,airIvPoint\(1\.504632769052528e-36\)\)/);
  const input=[P(0),P(0),P(12000),P(0),P(2**-64),P(2**-64)];
  const b=model(input).bound;
  inside(b,scalar(input.map(v=>v.min),0,true));inside(b,scalar(input.map(v=>v.min),1,true));
  assert.notEqual(scalar(input.map(v=>v.min),0,true),scalar(input.map(v=>v.min),1,true));
  const cancellation=[2**-13,8192,-8192,1,1,1];
  const c=model(cancellation.map(P)).bound;inside(c,0);
  for(let mode=0;mode<4;mode++)inside(c,scalar(cancellation,mode));
});

test('seeded signed intervals enclose rounded, reassociated, fused-like and FTZ controls',()=>{
  let seed=81237;const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let n=0;n<90;n++){
    const intervals=Array.from({length:6},(_,i)=>{
      const a=R(i<3?(random()*2-1)*11900:random()*1.5-.25);
      const b=R(i<3?(random()*2-1)*11900:random()*1.5-.25);
      return f.interval(Math.min(a,b),Math.max(a,b));
    });
    const result=model(intervals).bound;
    for(const fraction of [0,.25,.5,1]){
      const v=intervals.map(b=>R(b.min+(b.max-b.min)*fraction));
      for(let mode=0;mode<4;mode++)for(const ftz of [false,true])inside(result,scalar(v,mode,ftz));
    }
    const cpu=boundHeightPolynomial({parent:intervals[0],actor:intervals[1],camera:intervals[2],
      actorWeight:[intervals[3].min,intervals[3].max],cameraWeight:[intervals[4].min,intervals[4].max],actorMask:[intervals[5].min,intervals[5].max]});
    inside(result,cpu.reference.min);inside(result,cpu.reference.max);
  }
});

test('negative/above-one weights stay unclipped; malformed domains reject',()=>{
  for(const alpha of [-(2**-20),1+2**-20]){
    const v=[0,100,0,alpha,0,0],b=model(v.map(P)).bound;inside(b,scalar(v,0));
    assert.ok(alpha<0?b.min<0:b.max>100);
  }
  const base=[P(0),P(1),P(2),P(0),P(0),P(0)];
  for(const [index,bad]of [[0,P(12001)],[2,P(-12001)],[3,P(-.25001)],[5,P(1.25001)],[4,{min:1,max:0}],[1,{min:NaN,max:0}]]){
    const changed=base.slice();changed[index]=bad;assert.throws(()=>model(changed),RangeError);
  }
});
