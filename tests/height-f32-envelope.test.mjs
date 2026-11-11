import test from 'node:test';
import assert from 'node:assert/strict';
import {boundHeightF32Envelope} from '../engine/world/height-f32-envelope.mjs';

const envelope = (parent, actor, camera, options) => boundHeightF32Envelope({parent, actor, camera, ...options});

const point = value => ({min: value, max: value});
const normal = 2 ** -126;
const bits = new DataView(new ArrayBuffer(4));
function adjacent(value, up) {
  if (value === 0) return up ? 2 ** -149 : -(2 ** -149);
  bits.setFloat32(0,value);
  bits.setUint32(0,bits.getUint32(0)+((value>0)===up?1:-1));
  return bits.getFloat32(0);
}
let seed = 0x681291;
function random() { seed = (Math.imul(seed,1664525)+1013904223)>>>0; return seed/2**32; }
function arithmetic(mode, ftz) {
  let count = 0;
  const input = x => ftz && Math.abs(x)<normal ? (x<0?-0:0) : x;
  function round(value) {
    count++;
    let r=Math.fround(value);
    const up=mode==='up'||mode==='random'&&random()<.5;
    if(mode!=='nearest' && (up?r<value:r>value))r=adjacent(r,up);
    return input(r);
  }
  return {input,add:(a,b)=>round(input(a)+input(b)),sub:(a,b)=>round(input(a)-input(b)),
    mul:(a,b)=>round(input(a)*input(b)),fma:(a,b,c)=>round(input(a)*input(b)+input(c)),
    get count(){return count;}};
}
function permutations(a) {
  if(a.length===0)return [[]];
  return a.flatMap((x,i)=>permutations(a.filter((_,j)=>i!==j)).map(p=>[x,...p]));
}
const orders=permutations([0,1,2,3]);
function evaluate(values, ar, variant, order=orders[0]) {
  const [p,a,c,alpha,w,m]=values.map(ar.input);
  if(variant==='canonical')return ar.add(ar.add(ar.mul(p,ar.sub(1,alpha)),ar.mul(a,alpha)),ar.mul(ar.mul(ar.sub(c,p),w),m));
  if(variant==='fused-like')return ar.fma(ar.mul(ar.sub(c,p),w),m,ar.fma(p,ar.sub(1,alpha),ar.mul(a,alpha)));
  const terms=[ar.mul(p,ar.sub(1,alpha)),ar.mul(a,alpha),ar.mul(ar.mul(c,w),m),ar.mul(ar.mul(-p,w),m)];
  const t=order.map(i=>terms[i]);
  return variant==='balanced'?ar.add(ar.add(t[0],t[1]),ar.add(t[2],t[3])):ar.add(ar.add(ar.add(t[0],t[1]),t[2]),t[3]);
}
const contains = (bound,value) => assert.ok(Number.isFinite(value)&&bound.min<=value&&value<=bound.max,
  `${value} outside [${bound.min},${bound.max}]`);

test('previous F32 cancellation witness encloses zero, not just the real-valued result',()=>{
  const values=[2**-13,8192,-8192,1,1,1];
  const bound=envelope(...values.slice(0,3).map(point),{actorWeight:[1,1],cameraWeight:[1,1],actorMask:[1,1]});
  assert.deepEqual(bound.reference,point(-(2**-13)));
  const actual=evaluate(values,arithmetic('nearest',false),'canonical');
  assert.equal(actual,0);contains(bound,actual);
  assert.ok(bound.errorReserve>=64*2**-23*(2*2**-13+16384));
  assert.equal(bound.arithmeticModel,'linear-height-f32-64ops-v1');assert.equal(bound.gpuCertified,false);
  assert.ok(Object.isFrozen(bound));assert.ok(Object.isFrozen(bound.reference));
});

test('seeded directed F32/FTZ, all four-term permutations and fused-like evaluations stay enclosed',()=>{
  for(let i=0;i<180;i++) {
    const heights=Array.from({length:3},()=>Math.fround((random()*2-1)*12000));
    const weights=Array.from({length:3},()=>Math.fround(random()));
    const intervals=heights.map(h=>({min:Math.max(-12000,h-1),max:Math.min(12000,h+1)}));
    const wr=weights.map(w=>[Math.max(0,w-.001),Math.min(1,w+.001)]);
    const bound=envelope(...intervals,{actorWeight:wr[0],cameraWeight:wr[1],actorMask:wr[2]});
    for(const mode of ['nearest','up','down','random'])for(const ftz of [false,true]) {
      for(const variant of ['canonical','fused-like']) {
        const ar=arithmetic(mode,ftz);contains(bound,evaluate([...heights,...weights],ar,variant));assert.ok(ar.count<=64);
      }
      for(const order of orders)for(const variant of ['balanced','left']) {
        const ar=arithmetic(mode,ftz);contains(bound,evaluate([...heights,...weights],ar,variant,order));assert.ok(ar.count<=64);
      }
    }
  }
});

test('tight non-F32 interval endpoints and rounded camera factors retain their reference envelope',()=>{
  const bound=envelope(point(1.1),point(7.2),point(-3.3),{
    actorWeight:[.1,.3],cameraWeight:[.2,.4],actorMask:[.25,.75],
  });
  for(const a of [.1,.2,.3])for(const w of [.2,.3,.4])for(const m of [.25,.5,.75])
    contains(bound,1.1*(1-a)+7.2*a+(-3.3-1.1)*w*m);
  assert.ok(bound.min<bound.reference.min);assert.ok(bound.max>bound.reference.max);
});

test('zero and subnormal inputs include flush-to-zero and nonflushed variants',()=>{
  const zero=envelope(point(0),point(0),point(0));
  assert.deepEqual(zero.reference,point(0));assert.ok(zero.errorReserve>0);contains(zero,0);
  for(const heights of [[2**-149,-(2**-149),2**-126],[2**-126,2**-125,-(2**-126)],[12000,-12000,12000]]) {
    const weights=[2**-149,.5,2**-127];
    const bound=envelope(...heights.map(point),{actorWeight:[weights[0],weights[0]],cameraWeight:[weights[1],weights[1]],actorMask:[weights[2],weights[2]]});
    for(const ftz of [false,true])for(const mode of ['nearest','up','down'])for(const variant of ['canonical','fused-like','balanced','left'])
      contains(bound,evaluate([...heights,...weights],arithmetic(mode,ftz),variant));
  }
});

test('invalid heights and weight intervals reject; this contract cannot silently admit a broader domain',()=>{
  const good=point(0);
  assert.throws(()=>boundHeightF32Envelope(),RangeError);
  assert.deepEqual(boundHeightF32Envelope({parent:good,actor:good,camera:good}),envelope(good,good,good));
  for(const invalid of [null,{},point(NaN),point(Infinity),{min:1,max:0},point(12000.01),point(-12000.01)])
    for(const i of [0,1,2]){const bounds=[good,good,good];bounds[i]=invalid;assert.throws(()=>envelope(...bounds),RangeError);}
  for(const key of ['actorWeight','cameraWeight','actorMask'])for(const value of [null,0,[],[0],[0,1,1],[-.1,1],[0,1.1],[1,0],[NaN,1],[0,Infinity]])
    assert.throws(()=>envelope(good,good,good,{[key]:value}),RangeError);
});
