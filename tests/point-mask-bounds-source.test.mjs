import test from 'node:test';
import assert from 'node:assert/strict';
import {pointMaskBoundsWgsl as source} from '../shaders/webgpu/point-mask-bounds.mjs';
import {f32IntervalCoreWgsl as core} from '../shaders/webgpu/f32-interval-core.mjs';
import * as f from '../engine/world/f32-coordinate-interval.mjs';

// CPU reasoning mirror of the component's graph, using existing CPU interval
// primitives. This is neither execution of the WGSL nor a GPU/compiler oracle.
const P=x=>f.interval(x,x),Z=P(0);
function outside(c,last,moat){
  if(c.min>=0&&c.max<=last)return Z;
  const beyond=f.sub(c,P(last)),negative=f.interval(-c.max,-c.min);
  return f.interval(Math.min(moat,Math.max(negative.min,beyond.min,0)),
    Math.min(moat,Math.max(negative.max,beyond.max,0)));
}
function model(x,y,width,height,moat){
  if(![width,height].every(n=>Number.isInteger(n)&&n>=3&&n<=1025)
    ||!Number.isInteger(moat)||moat<1||moat>64)throw RangeError('domain');
  if(x.min>=0&&x.max<=width-1&&y.min>=0&&y.max<=height-1)return Z;
  const ox=outside(x,width-1,moat),oy=outside(y,height-1,moat);
  const square=f.dot3([ox,oy,Z],[ox,oy,Z]);
  const q=f.interval(Math.max(0,square.min),Math.max(0,square.max));
  let length;
  if(q.max===0)length=Z;
  else if(q.min>0)length=f.sqrt(q);
  else length=f.interval(0,f.sqrt(P(q.max)).max);
  const quotient=f.div(length,P(moat));
  if(quotient.min>=1)return P(1);if(quotient.max<=0)return Z;
  const t=f.interval(Math.max(0,quotient.min),Math.min(1,quotient.max));
  return f.mul(f.mul(t,t),f.sub(P(3),f.mul(P(2),t)));
}
const R=Math.fround;
function sample(x,y,width,height,moat,ftz=false){
  const r=v=>{const q=R(v);return ftz&&Math.abs(q)<2**-126?0:q;};
  const ox=Math.min(moat,Math.max(-x,r(x-(width-1)),0));
  const oy=Math.min(moat,Math.max(-y,r(y-(height-1)),0));
  const length=r(Math.sqrt(r(r(ox*ox)+r(oy*oy))));
  const t=Math.min(1,Math.max(0,r(length/moat)));
  return r(r(t*t)*r(3-r(2*t)));
}
const encloses=(b,v)=>assert.ok(b.min<=v&&v<=b.max,`${v} outside ${JSON.stringify(b)}`);

test('agreed API depends only on interval core; dimensions/moat and invalid paths are guarded',()=>{
  assert.match(source,/fn airPointActorMaskBounds\(x:vec2f,y:vec2f,width:u32,height:u32,moat:f32\)->vec2f/);
  assert.match(source,/width<3u\|\|height<3u\|\|width>1025u\|\|height>1025u/);
  assert.match(source,/moat<1\.0\|\|moat>64\.0\|\|floor\(moat\)!=moat/);
  assert.match(source,/!airIvValid\(x\)\|\|!airIvValid\(y\)/);
  assert.doesNotMatch(source,/@binding|@group|@compute|globalRelief|pointHeightCoordinate\(/);
  const declared=new Set([...source.matchAll(/\bfn (\w+)\(/g)].map(m=>m[1]));
  for(const [name] of [...source.matchAll(/\bair\w+(?=\()/g)])
    assert.ok(declared.has(name)||core.includes('fn '+name+'('),name);
});

test('inside source identity stays exact zero and unsupported zero-root calls are avoided',()=>{
  assert.match(source,/if\(x\.x>=0\.0&&x\.y<=lastX&&y\.x>=0\.0&&y\.y<=lastY\)\{return vec2f\(0\.0\);\}/);
  assert.match(source,/if\(q\.y==0\.0\)\{return vec2f\(0\.0\);\}/);
  assert.match(source,/if\(q\.x>0\.0\)\{return airIvSqrt\(q\);\}/);
  assert.match(source,/airIvSqrt\(vec2f\(q\.y\)\)/);
  assert.match(source,/return vec2f\(0\.0,upper\.y\)/);
  for(const x of [P(0),P(8),f.interval(0,8)])for(const y of [P(0),P(6),f.interval(0,6)])
    assert.deepEqual(model(x,y,9,7,2),Z);
});

test('edge/corner/moat transitions and crossing rectangles enclose rounded scalar controls',()=>{
  const regions=[[-4,2,-1,4],[9,2,12,4],[2,-4,6,-1],[2,7,6,10],
    [-2,-2,1,1],[7,-2,10,1],[-2,5,1,8],[7,5,10,8],[-5,-5,13,11]];
  for(const moat of [1,2,64])for(const [x0,y0,x1,y1]of regions){
    const b=model(f.interval(x0,x1),f.interval(y0,y1),9,7,moat);
    for(let i=0;i<=8;i++)for(let j=0;j<=8;j++)for(const ftz of [false,true])
      encloses(b,sample(R(x0+(x1-x0)*i/8),R(y0+(y1-y0)*j/8),9,7,moat,ftz));
  }
  assert.deepEqual(model(P(-10),P(-10),9,7,2),P(1));
  const wide=model(f.interval(-3,1),f.interval(-3,1),9,7,2);
  assert.ok(wide.min<0||wide.max>1,'Polynomial overshoot allowance is not clipped');
  assert.match(source,/if\(quotient\.x>=1\.0\)\{return vec2f\(1\.0\);\}/);
  assert.match(source,/return airIvMul\(airIvMul\(t,t\),airIvSub/);
});

test('seeded F32 rectangles, tiny offsets and producer-domain boundaries remain conservative',()=>{
  let seed=1221;const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let n=0;n<180;n++){
    const width=n%2?9:1025,height=n%3?7:1025,moat=1+n%64;
    const x=R((rand()*1.4-.2)*(width-1)),y=R((rand()*1.4-.2)*(height-1));
    const x1=R(x+rand()*3),y1=R(y+rand()*3),b=model(f.interval(x,x1),f.interval(y,y1),width,height,moat);
    for(const xx of [x,R((x+x1)/2),x1])for(const yy of [y,R((y+y1)/2),y1])
      encloses(b,sample(xx,yy,width,height,moat));
  }
  for(const x of [-(2**-127),-(2**-149),-0,0]){
    const b=model(f.interval(x,0),P(2),9,7,1);
    encloses(b,sample(x,2,9,7,1,true));encloses(b,sample(x,2,9,7,1,false));
  }
  for(const args of [[2,7,2],[1026,7,2],[9,2,2],[9,7,0],[9,7,65],[9,7,1.5]])
    assert.throws(()=>model(P(0),P(0),...args),RangeError);
});
