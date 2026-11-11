import test from 'node:test';
import assert from 'node:assert/strict';
import {f32IntervalCoreWgsl as source} from '../shaders/webgpu/f32-interval-core.mjs';

// CPU reasoning mirror only: these tests do not compile or execute WGSL.
const F=Math.fround,N=2**-126,MAX=F(3.4028234663852886e38),BAD=[1,-1];
const view=new DataView(new ArrayBuffer(4));
const bits=x=>{view.setFloat32(0,x);return view.getUint32(0);};
const value=x=>{view.setUint32(0,x>>>0);return view.getFloat32(0);};
const ordered=x=>(x&0x80000000)?(~x>>>0):(x^0x80000000)>>>0;
const fromOrdered=x=>value((x&0x80000000)?(x^0x80000000):~x);
const endpoint=x=>Number.isFinite(x)&&(x===0||Math.abs(x)>=N)&&F(x)===x;
const valid=a=>a.length===2&&a.every(endpoint)&&a[0]<=a[1];
function point(x){
  if(!Number.isFinite(x))return BAD;
  return x!==0&&Math.abs(x)<N?(x<0?[-N,0]:[0,N]):[x,x];
}
const hull=(a,b)=>valid(a)&&valid(b)?[Math.min(a[0],b[0]),Math.max(a[1],b[1])]:BAD;
function expand(a,n){
  if(!valid(a)||n>128)return BAD;
  const lo=ordered(bits(a[0])),hi=ordered(bits(a[1]));
  if(lo<0x00800000+n||hi>0xff7fffff-n)return BAD;
  return hull(point(fromOrdered(lo-n)),point(fromOrdered(hi+n)));
}
function enclose(lo,hi,n){
  if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo>hi)return BAD;
  const evaluated=x=>x===0?[-N,N]:point(x);
  return expand(hull(evaluated(lo),evaluated(hi)),n);
}
function adjacent(x,up){
  if(!Number.isFinite(x))return x;
  return fromOrdered(ordered(bits(x))+(up?1:-1));
}
function rounded(x,mode=0,ftz=false){
  let r=F(x);
  if(mode&&Number.isFinite(r))r=adjacent(r,mode>0);
  return ftz&&Math.abs(r)<N?0:r;
}
function op(name,a,b,mode=0,ftz=false){
  if(!valid(a)||!valid(b))return BAD;
  const R=x=>rounded(x,mode,ftz);
  if(name==='add')return enclose(R(a[0]+b[0]),R(a[1]+b[1]),4);
  if(name==='sub')return enclose(R(a[0]-b[1]),R(a[1]-b[0]),4);
  if(name==='div'&&(b[0]<=0&&b[1]>=0||b.some(x=>Math.abs(x)>2**126)))return BAD;
  const c=a.flatMap(x=>b.map(y=>R(name==='mul'?x*y:x/y)));
  if(c.some(x=>!Number.isFinite(x)))return BAD;
  return enclose(Math.min(...c),Math.max(...c),name==='div'?128:4);
}
function dot(a,b){
  const [x,y,z]=a.map((v,i)=>op('mul',point(v),point(b[i])));
  const add=(a,b)=>op('add',a,b);
  return hull(hull(add(add(x,y),z),add(add(x,z),y)),add(add(y,z),x));
}
const inside=(bound,x)=>assert.ok(valid(bound)&&bound[0]<=x&&x<=bound[1],`${x} not in ${bound}`);

test('portable source exposes the agreed scalar/interval APIs without bindings or transcendentals',()=>{
  for(const name of ['Invalid','Valid','Point','Hull','Add','Sub','Mul','Div','Sqrt','Dot3'])
    assert.equal((source.match(new RegExp(`\\bfn airIv${name}\\(`,'g'))||[]).length,1);
  assert.match(source,/fn airIvPoint\(value: f32\) -> vec2f/);
  assert.match(source,/fn airIvHull\(a: vec2f, b: vec2f\) -> vec2f/);
  assert.match(source,/fn airIvDot3\(ax: vec2f, ay: vec2f, az: vec2f, bx: vec2f, by: vec2f, bz: vec2f\)/);
  assert.match(source,/return vec2f\(1\.0, -1\.0\)/);
  assert.doesNotMatch(source,/@group|@binding|@compute|atan|sin\(|cos\(/);
  assert.match(source,/if \(!airIvValid\(a\) \|\| !airIvValid\(b\)\) \{ return airIvInvalid\(\); \}/);
  assert.match(source,/lo < 0x00800000u \+ steps \|\| hi > 0xff7fffffu - steps/);
  assert.equal((source.match(/128u\);/g)||[]).length,2);
});

test('bitwise point admission, FTZ widening, ordering and overflow fail closed',()=>{
  for(const x of [0,-0,N,-N,1,-1,MAX,-MAX])assert.ok(valid(point(x)));
  assert.deepEqual(point(2**-149),[0,N]);assert.deepEqual(point(-(2**-149)),[-N,0]);
  assert.equal(valid([2,-1]),false);assert.equal(valid([2**-149,1]),false);
  for(const x of [Infinity,-Infinity,NaN])assert.equal(valid(point(x)),false);
  for(const bad of [BAD,[NaN,1],[-Infinity,0]]) {
    assert.equal(valid(hull(bad,point(0))),false);assert.equal(valid(hull(point(0),bad)),false);
    for(const name of ['add','sub','mul','div'])assert.equal(valid(op(name,bad,point(1))),false);
  }
  assert.equal(valid(op('add',point(MAX),point(MAX))),false);
  assert.equal(valid(op('mul',point(MAX),point(2))),false);
  assert.equal(valid(expand(point(MAX),4)),false);
  // A flushed endpoint at the normal boundary needs MORE than +/-normal.
  const zero=enclose(0,0,4);assert.ok(zero[0]<-N&&zero[1]>N);
  assert.match(source,/return vec2f\(-normal, normal\)/);
});

test('seeded add/sub/mul endpoint evaluation and independent source rounding fit four-step envelopes',()=>{
  let seed=17731;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let i=0;i<250;i++){
    const make=()=>F((random()*2-1)*2**(Math.floor(random()*100)-50));
    const aa=[make(),make()].sort((a,b)=>a-b),bb=[make(),make()].sort((a,b)=>a-b);
    for(const name of ['add','sub','mul'])for(const computedMode of [-1,0,1]) {
      const bound=op(name,aa,bb,computedMode);
      for(const a of aa)for(const b of bb)for(const sourceMode of [-1,0,1]) {
        const exact=name==='add'?a+b:name==='sub'?a-b:a*b;
        inside(bound,rounded(exact,sourceMode));
      }
    }
  }
  for(const name of ['add','sub','mul'])for(const a of [0,N,-N,2*N])for(const b of [0,N,-N,.5]) {
    const exact=name==='add'?a+b:name==='sub'?a-b:a*b;
    const bound=op(name,point(a),point(b),0,true);
    inside(bound,F(exact));inside(bound,rounded(exact,0,true));
  }
});

test('division and sqrt endpoint/source error allowances cover admitted corner models and reject unsupported domains',()=>{
  for(const denominator of [[-1,1],[0,1],[0,0],point(2**127)])assert.equal(valid(op('div',point(1),denominator)),false);
  for(const a of [-100,-N,0,N,1,12345])for(const b of [-2,-N,N,2,2**126]) {
    const bound=op('div',point(a),point(b));
    if(!valid(bound)){assert.ok(!Number.isFinite(F(a/b)));continue;}
    for(const mode of [-1,0,1])inside(bound,rounded(a/b,mode));
    inside(bound,rounded(a/b,0,true));
  }
  for(const a of [N,1,2,12345,2**126]) {
    const endpoint=F(Math.sqrt(a));
    const bound=enclose(endpoint,endpoint,128);
    for(const drift of [-32,0,32])inside(bound,fromOrdered(ordered(bits(endpoint))+drift));
  }
  assert.match(source,/b\.x <= 0\.0 && b\.y >= 0\.0/);
  assert.match(source,/!\(a\.x > 0\.0\)/);
  assert.match(source,/0x7e800000u/);
});

test('dot cancellation, sum reassociations and fused-like variants use product enclosures, not final-result scale',()=>{
  const cases=[[[8192,-8192,2**-13],[1,1,1]],[[1e8,1,-1e8],[1,1,1]],
    [[N,-N,N],[.5,.5,.5]],[[0,0,0],[1,2,3]]];
  let seed=918;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let n=0;n<100;n++)cases.push([Array.from({length:3},()=>F((random()-.5)*1e4)),Array.from({length:3},()=>F(random()*2-1))]);
  for(const [a,b]of cases){
    const bound=dot(a,b),p=a.map((v,i)=>F(v*b[i]));
    for(const [i,j,k]of [[0,1,2],[0,2,1],[1,2,0]]) {
      inside(bound,F(F(p[i]+p[j])+p[k]));
      inside(bound,F(a[i]*b[i]+F(a[j]*b[j]+p[k])));
    }
  }
  assert.match(source,/airIvAdd\(airIvAdd\(x, y\), z\)/);
  assert.match(source,/airIvAdd\(airIvAdd\(x, z\), y\)/);
  assert.match(source,/airIvAdd\(airIvAdd\(y, z\), x\)/);
});
