import test from 'node:test';
import assert from 'node:assert/strict';
import {interval, add, sub, mul, div, sqrt, dot3, atan2PositiveX} from '../engine/world/f32-coordinate-interval.mjs';

const NORMAL = 2 ** -126, TINY = 2 ** -149;
const bits = new DataView(new ArrayBuffer(4));
function next(value, up) {
  if (value === 0) return up ? TINY : -TINY;
  bits.setFloat32(0, value);
  bits.setUint32(0, bits.getUint32(0) + ((value > 0) === up ? 1 : -1));
  return bits.getFloat32(0);
}
let seed = 0x913671;
function random() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; }
function model(up, ftz) {
  const input = x => ftz && Math.abs(x) < NORMAL ? 0 : x;
  const round = value => {
    let r = Math.fround(value);
    if (up ? r < value : r > value) r = next(r, up);
    return input(r);
  };
  return {input, round, add: (a,b) => round(input(a)+input(b)), sub: (a,b) => round(input(a)-input(b)),
    mul: (a,b) => round(input(a)*input(b)), div: (a,b) => round(input(a)/input(b)),
    fma: (a,b,c) => round(input(a)*input(b)+input(c))};
}
function contains(bound, value) {
  assert.ok(Number.isFinite(value) && bound.min <= value && value <= bound.max,
    `${value} outside [${bound.min},${bound.max}]`);
}
const point = x => interval(x, x);

test('constructor copies finite bounds, unions FTZ zero, and returns frozen independent objects', () => {
  assert.deepEqual(point(1), {min:1,max:1});
  assert.deepEqual(point(TINY), {min:0,max:TINY});
  assert.deepEqual(point(-TINY), {min:-TINY,max:0});
  assert.deepEqual(point(NORMAL), {min:NORMAL,max:NORMAL});
  const a=point(1),b=add(a,point(2));
  assert.ok(Object.isFrozen(a));assert.ok(Object.isFrozen(b));
  assert.throws(()=>{a.min=10;},TypeError);
  const snapshot={...b};for(let i=0;i<100;i++)mul(point(i),point(-i));assert.deepEqual(b,snapshot);
});

test('seeded basic operations enclose corner/interior directed F32 evaluations and FTZ', () => {
  for(let i=0;i<300;i++) {
    const x=Math.fround((random()*2-1)*1e6),y=Math.fround((random()*2-1)*1e6);
    const a=interval(x-2,x+2),b=interval(y-2,y+2);
    const operations=[[add,'add'],[sub,'sub'],[mul,'mul']];
    for(const [op,name] of operations) {
      const bound=op(a,b);
      for(const ax of [a.min,x,a.max])for(const by of [b.min,y,b.max])
        for(const up of [false,true])for(const ftz of [false,true])contains(bound,model(up,ftz)[name](ax,by));
    }
  }
  for(const op of [add,sub,mul])for(const up of [false,true])for(const ftz of [false,true])
    contains(op(point(TINY),point(-2*TINY)),model(up,ftz)[op===add?'add':op===sub?'sub':'mul'](TINY,-2*TINY));
});

test('division supports either denominator sign, spec ULP allowances and subnormal quotient floor', () => {
  for(let i=0;i<300;i++) {
    const x=Math.fround((random()*2-1)*10000),y=Math.fround((random()+.01)*(i%2?-100:100));
    const a=point(x),b=point(y),bound=div(a,b);
    for(const up of [false,true])for(const ftz of [false,true])contains(bound,model(up,ftz).div(x,y));
    const q=Math.fround(x/y);let lo=q,hi=q;
    for(let j=0;j<3;j++){lo=next(lo,false);hi=next(hi,true);}
    contains(bound,lo);contains(bound,hi);
  }
  for(const sign of [-1,1]) {
    const a=point(sign*NORMAL),b=point(2**23),bound=div(a,b);
    contains(bound,0);contains(bound,sign*TINY);contains(bound,sign*3*TINY);
  }
  contains(div(point(1),point(2**126)),2**-126);
});

test('sqrt encloses inherited inverseSqrt/division variants for normal positive inputs', () => {
  for(let i=0;i<300;i++) {
    const x=Math.fround(2**(-120+random()*240)),bound=sqrt(point(x));
    for(const up of [false,true])for(const ftz of [false,true]) {
      const m=model(up,ftz),inv=Math.fround(1/Math.sqrt(x));
      for(const perturbed of [next(next(inv,false),false),inv,next(next(inv,true),true)])
        contains(bound,m.div(1,perturbed));
      contains(bound,m.round(Math.sqrt(x)));
    }
  }
  const bound=sqrt(interval(NORMAL,4));contains(bound,Math.sqrt(NORMAL));contains(bound,2);
});

test('dot uses absolute product scale through cancellation, reassociation, FMA and FTZ', () => {
  const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
  const fixtures=[[[8192,2**-13,-8192],[1,1,1]],[[TINY,-TINY,NORMAL],[1,2,-1]]];
  for(let i=0;i<200;i++)fixtures.push([Array.from({length:3},()=>Math.fround((random()*2-1)*1e5)),
    Array.from({length:3},()=>Math.fround((random()*2-1)*1e5))]);
  for(const [a,b] of fixtures) {
    const bound=dot3(a.map(point),b.map(point));
    for(const up of [false,true])for(const ftz of [false,true])for(const order of orders) {
      const m=model(up,ftz),t=order.map(i=>m.mul(a[i],b[i]));
      contains(bound,m.add(m.add(t[0],t[1]),t[2]));
      contains(bound,m.add(t[0],m.add(t[1],t[2])));
      const [i,j,k]=order;contains(bound,m.fma(a[i],b[i],m.fma(a[j],b[j],m.mul(a[k],b[k]))));
    }
  }
  contains(dot3(fixtures[0][0].map(point),fixtures[0][1].map(point)),0);
});

test('dot interval vectors enclose all64 independent endpoint combinations', () => {
  const a=[interval(-3,2),interval(4,8),interval(-12,-5)];
  const b=[interval(5,6),interval(-7,1),interval(-4,-2)],bound=dot3(a,b);
  for(let mask=0;mask<64;mask++) {
    const values=[...a,...b].map((r,i)=>mask&(1<<i)?r.max:r.min);
    contains(bound,values.slice(0,3).reduce((sum,v,i)=>sum+v*values[i+3],0));
    for(const up of [false,true]) {
      const m=model(up,false),terms=values.slice(0,3).map((v,i)=>m.mul(v,values[i+3]));
      contains(bound,m.add(terms[0],m.add(terms[1],terms[2])));
    }
  }
});

test('atan2 positive X covers rectangle corners/interiors and conservative 4096ULP errors', () => {
  for(let i=0;i<200;i++) {
    const sign=i%2?-1:1,x=interval(.01+random()*3,4+random()*100);
    const ys=[.01+random()*2,4+random()*100].map(v=>v*sign).sort((a,b)=>a-b),y=interval(...ys);
    const bound=atan2PositiveX(y,x);
    for(const xx of [x.min,(x.min+x.max)/2,x.max])for(const yy of [y.min,(y.min+y.max)/2,y.max]) {
      const angle=Math.atan2(yy,xx);contains(bound,angle);
      // ULP at the angle's exponent; 4096*u*abs(angle) bounds 4096ULP.
      const allowance=Math.abs(angle)*2**-11;
      contains(bound,angle-allowance);contains(bound,angle+allowance);
    }
  }
  const nearLimit=atan2PositiveX(point(2**126),point(NORMAL));
  assert.ok(nearLimit.max>Math.PI/2);contains(nearLimit,Math.PI/2);
  const tiny=atan2PositiveX(point(NORMAL),point(2**126));contains(tiny,0);
});

test('unsupported zero/FTZ domains, malformed vectors and nonfinite/overflow bounds reject', () => {
  for(const args of [[NaN,1],[0,Infinity],[1,0],[-Infinity,0]])assert.throws(()=>interval(...args),RangeError);
  for(const denominator of [interval(-1,1),point(0),point(TINY),point(-TINY),point(2**127)])
    assert.throws(()=>div(point(1),denominator),RangeError);
  for(const value of [point(0),point(-1),point(TINY),interval(-1,4)])assert.throws(()=>sqrt(value),RangeError);
  for(const y of [point(0),point(TINY),interval(-1,1),interval(-1,0)])
    assert.throws(()=>atan2PositiveX(y,point(1)),RangeError);
  for(const x of [point(-1),point(0),point(TINY),point(2**127)])
    assert.throws(()=>atan2PositiveX(point(1),x),RangeError);
  assert.throws(()=>dot3([point(1)],[point(1)]),RangeError);
  assert.throws(()=>dot3(new Array(3),[point(1),point(1),point(1)]),RangeError);
  assert.throws(()=>dot3([point(1),point(1),point(1)],new Array(3)),RangeError);
  assert.throws(()=>dot3([point(1),null,point(1)],[point(1),point(1),point(1)]),RangeError);
  assert.throws(()=>add(null,point(1)),RangeError);
  assert.throws(()=>mul(point(2**120),point(2**120)),RangeError);
});

test('near-vertical atan2 error extends beyond both mathematical range endpoints', () => {
  const positive=atan2PositiveX(point(1),point(NORMAL));
  const negative=atan2PositiveX(point(-1),point(NORMAL));
  assert.ok(positive.max>Math.PI/2);
  assert.ok(negative.min<-Math.PI/2);
  assert.ok(Number.isFinite(positive.max)&&Number.isFinite(negative.min));
});
