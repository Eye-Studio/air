import test from 'node:test';
import assert from 'node:assert/strict';
import {boundHeightPolynomial as bound} from '../engine/world/height-polynomial-envelope.mjs';

const point = x => ({min:x,max:x}), NORMAL = 2 ** -126;
const options = ([p,a,c,alpha,w,m]) => ({parent:point(p),actor:point(a),camera:point(c),actorWeight:[alpha,alpha],cameraWeight:[w,w],actorMask:[m,m]});
const bits = new DataView(new ArrayBuffer(4));
function next(value, up) {
  if(value===0)return up?2**-149:-(2**-149);
  bits.setFloat32(0,value);bits.setUint32(0,bits.getUint32(0)+((value>0)===up?1:-1));return bits.getFloat32(0);
}
let seed=0x729185;
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;}
function arithmetic(mode,ftz) {
  let events=0;
  const input=x=>{events++;return ftz&&Math.abs(x)<NORMAL?0:x;};
  const round=x=>{
    events++;let r=Math.fround(x),up=mode==='up'||mode==='random'&&random()<.5;
    if(mode!=='nearest'&&(up?r<x:r>x))r=next(r,up);
    return input(r);
  };
  return {input,add:(a,b)=>round(input(a)+input(b)),sub:(a,b)=>round(input(a)-input(b)),
    mul:(a,b)=>round(input(a)*input(b)),fma:(a,b,c)=>round(input(a)*input(b)+input(c)),get events(){return events;}};
}
function permutations(a){return a.length?a.flatMap((v,i)=>permutations(a.filter((_,j)=>i!==j)).map(p=>[v,...p])):[[]];}
const orders=permutations([0,1,2,3,4]);
function evaluate(values,ar,variant,order=orders[0]) {
  const [p,a,c,alpha,w,m]=values.map(ar.input);
  const mixed=()=>ar.add(ar.mul(p,ar.sub(1,alpha)),ar.mul(a,alpha));
  if(variant==='canonical')return ar.add(mixed(),ar.mul(ar.mul(ar.sub(c,p),w),m));
  if(variant==='product-first')return ar.add(mixed(),ar.mul(ar.sub(c,p),ar.mul(w,m)));
  if(variant==='fused-like'){
    const wm=ar.mul(w,m),base=ar.fma(a,alpha,ar.mul(p,ar.sub(1,alpha)));
    return ar.add(base,ar.fma(c,wm,ar.mul(-p,wm)));
  }
  const t=[p,-ar.mul(p,alpha),ar.mul(a,alpha),ar.mul(ar.mul(c,w),m),-ar.mul(ar.mul(p,w),m)];
  const [x0,x1,x2,x3,x4]=order.map(i=>t[i]);
  return variant==='balanced'?ar.add(ar.add(x0,x1),ar.add(x2,ar.add(x3,x4)))
    :ar.add(ar.add(ar.add(ar.add(x0,x1),x2),x3),x4);
}
function contains(result,value){assert.ok(Number.isFinite(value)&&result.min<=value&&value<=result.max,`${value} outside [${result.min},${result.max}]`);}

test('previous cancellation witness and compensated reference preserve tiny residuals',()=>{
  const values=[2**-13,8192,-8192,1,1,1],result=bound(options(values));
  assert.deepEqual(result.reference,point(-(2**-13)));
  const actual=evaluate(values,arithmetic('nearest',false),'canonical');assert.equal(actual,0);contains(result,actual);
  const residual=bound(options([1,10000,-10000,1,1,1]));assert.deepEqual(residual.reference,point(-1));
});

test('normal weights with a reassociated subnormal product require unweighted FTZ amplification',()=>{
  const values=[0,0,12000,0,2**-64,2**-64],result=bound(options(values));
  assert.ok(values[4]>=NORMAL&&values[5]>=NORMAL);
  const wm=Math.fround(values[4]*values[5]);assert.ok(wm>0&&wm<NORMAL);
  const canonical=evaluate(values,arithmetic('nearest',true),'canonical');
  const reassociated=evaluate(values,arithmetic('nearest',true),'product-first');
  assert.equal(canonical,3.5264830524668625e-35);assert.equal(reassociated,0);
  contains(result,canonical);contains(result,reassociated);
  const s=values[2]*values[4]*values[5],u=2**-23,oldReserve=64*u/(1-64*u)*s+64*NORMAL*Math.max(1,s);
  assert.ok(result.reference.min-oldReserve>0,'Weighted-only flush reserve must discriminate the regression');
});

test('all64 corners and sampled interiors are enclosed for signed overshooting weight intervals',()=>{
  for(let i=0;i<80;i++) {
    const h=Array.from({length:3},()=>{const x=Math.fround((random()*2-1)*10000),y=Math.fround((random()*2-1)*10000);return{min:Math.min(x,y),max:Math.max(x,y)};});
    const weights=Array.from({length:3},()=>{const x=Math.fround(random()*1.5-.25),y=Math.fround(random()*1.5-.25);return[Math.min(x,y),Math.max(x,y)];});
    const result=bound({parent:h[0],actor:h[1],camera:h[2],actorWeight:weights[0],cameraWeight:weights[1],actorMask:weights[2]});
    for(const p of Object.values(h[0]))for(const a of Object.values(h[1]))for(const c of Object.values(h[2]))
      for(const alpha of weights[0])for(const w of weights[1])for(const m of weights[2])contains(result,p*(1-alpha)+a*alpha+(c-p)*w*m);
    for(let j=0;j<5;j++) {
      const sample=b=>b[0]+random()*(b[1]-b[0]);
      const [p,a,c]=h.map(b=>sample([b.min,b.max])),[alpha,w,m]=weights.map(sample);
      contains(result,p*(1-alpha)+a*alpha+(c-p)*w*m);
    }
  }
});

test('seeded nearest/adjacent/FMA-like/permuted and FTZ models fit the64-event contract',()=>{
  for(let i=0;i<70;i++) {
    const heights=Array.from({length:3},()=>Math.fround((random()*2-1)*12000));
    const weights=Array.from({length:3},()=>Math.fround(random()*1.5-.25)),values=[...heights,...weights],result=bound(options(values));
    for(const mode of ['nearest','up','down','random'])for(const ftz of [false,true]) {
      for(const variant of ['canonical','product-first','fused-like']) {
        const ar=arithmetic(mode,ftz);contains(result,evaluate(values,ar,variant));assert.ok(ar.events<=64);
      }
      for(const order of orders)for(const variant of ['left','balanced']) {
        const ar=arithmetic(mode,ftz);contains(result,evaluate(values,ar,variant,order));assert.ok(ar.events<=64);
      }
    }
  }
});

test('negative and greater-than-one weights are retained, including just outside the unit range',()=>{
  for(const [values,expected]of [[[0,8,0,-.25,0,0],-2],[[0,8,0,1.25,0,0],10],
    [[0,0,8,0,-.25,1.25],-2.5],[[0,0,8,0,1.25,1.25],12.5]]) {
    const result=bound(options(values));assert.deepEqual(result.reference,point(expected));contains(result,expected);
  }
  for(const values of [[0,8,0,-(2**-149),0,0],[0,8,0,1+2**-23,0,0],[2**-149,-(2**-149),2**-126,1,.5,1]]) {
    const result=bound(options(values));
    for(const mode of ['nearest','up','down'])for(const ftz of [false,true])
      for(const variant of ['canonical','product-first','fused-like'])contains(result,evaluate(values,arithmetic(mode,ftz),variant));
  }
});

test('zero, malformed intervals, sparse weights and out-of-contract domains fail safely',()=>{
  const good=options([0,0,0,0,0,0]),result=bound(good);contains(result,0);assert.ok(result.errorReserve>0);
  assert.equal(result.gpuCertified,false);assert.equal(result.arithmeticModel,'height-polynomial-f32-64events-v1');
  for(const key of ['parent','actor','camera'])for(const value of [null,{},point(NaN),point(Infinity),{min:2,max:1},point(-12001),point(12001)])
    assert.throws(()=>bound({...good,[key]:value}),RangeError);
  for(const key of ['actorWeight','cameraWeight','actorMask'])for(const value of [null,undefined,0,[],[0],[0,1,1],new Array(2),[-.251,0],[0,1.251],[1,0],[0,NaN]])
    assert.throws(()=>bound({...good,[key]:value}),RangeError);
  assert.throws(()=>bound(),RangeError);
});

test('result/reference are immutable snapshots and private rounding state never leaks',()=>{
  const args=options([12,40,-20,-.01,1.01,.75]),result=bound(args),snapshot=JSON.stringify(result);
  assert.ok(Object.isFrozen(result));assert.ok(Object.isFrozen(result.reference));
  assert.throws(()=>{result.reference.min=-1e20;},TypeError);
  args.parent.min=-100;args.actorWeight[0]=-.25;bound(options([-12000,12000,-12000,1.25,-.25,1.25]));
  assert.equal(JSON.stringify(result),snapshot);
});
